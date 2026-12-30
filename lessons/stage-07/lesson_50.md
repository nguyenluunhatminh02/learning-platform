# Lesson 50 — Engineering Mentorship and Team Growth: Từ 1:1 tới hệ thống nhân sự kỹ thuật

> **Stage 7 (Senior → Staff → Principal) · Module Mentorship · Estimated time: 90–120 phút**
> Bài trước: [Lesson 49 — Quản Lý Technical Debt & Refactoring](lesson_49.md) · Bài sau: **không có (bài cuối chương → PART 14 là Completion của toàn Stage 7 + Course)**

---

## PART 1 — Learning Objectives

**Tên bài**: Engineering Mentorship and Team Growth — xây dựng đội ngũ kỹ sư mạnh từ Senior lên Staff

**Module**: Mentorship (Stage 7 — Leadership & People Systems) — **bài cuối chương**

**Estimated time**: 90–120 phút (đọc 30' + labs 60' + assessment 30')

**Objectives (SMART)** — sau bài này bạn có thể:

1. **Giải thích** được 4 mô hình mentorship (1:1 structured, pairing/buddy, guild/tech-talk, reverse mentoring) kèm tình huống dùng đúng cho từng mô hình.
2. **Thiết kế** một growth plan 90 ngày cho 1 mentee với key results đo được (SMART) — viết được bằng code, không chỉ bằng slide.
3. **Chạy** một phiên 1:1 theo cấu trúc GROW (Goal / Reality / Options / Will) và phân biệt nó với status update.
4. **Nhận diện** ≥4 anti-pattern mentorship (mentee dependency, 1:1 thành status update, growth plan chết, mentor burnout…) bằng tín hiệu quan sát được, không phải cảm tính.
5. **Đo lường** hiệu quả mentorship bằng metrics: bus factor, knowledge distribution score, promotion readiness, 1:1 completion rate.
6. **Phân cấp** trách nhiệm phát triển con người giữa Senior / Staff / Principal —Senior làm gì, Staff thiết kế hệ thống gì, Principal quyết định chiến lược gì.

**Prerequisites**:

- Lesson 49 (Technical Debt Management and Refactoring) — vì mentorship là cách trả **skill debt**, bản chất con người của tech debt.
- Các bài Staff/Principal trước về architecture & influence (Stage 7 modules trước).
- Kiến thức cơ bản về performance review và career ladder.

**Liên hệ bài trước — Lesson 49 (Technical Debt)**: Technical debt được trả bằng **kỹ năng của đội**. Một debt register đẹp mà team không ai đủ skill refactor thì nợ không đóng được. Ngược lại, mentorship truyền *tacit knowledge* — thứ quyết định việc trả nợ có nhanh hay không. Bài 49 dạy *trả nợ code*; bài 50 dạy *trả nợ con người* — và đó chính là **mentorship debt**.

**Liên hệ bài sau — không có**: đây là bài cuối Stage 7. PART 14 sẽ mở rộng thành Completion Checklist của toàn Stage 7 (bài 46–50) và gợi ý Applied Capstone 30 ngày áp dụng mentorship + debt management vào dự án thật.

---

## PART 2 — Problem First

### Tình huống mở đầu

> Một team backend **8 người** trong một nền tảng fintech. Senior Engineer **A** là "người biết mọi thứ": A là người duy nhất hiểu payment ledger, PCI scope, và cách xử lý incident của 3 service critical. **Bus factor = 1.**
>
> A nghỉ việc đột ngột (put in notice 2 tuần). Trong 3 tháng kế tiếp:
> - 3 service critical không ai hiểu end-to-end; mỗi sự cố phải "dig qua lịch sử git và hỏi A qua Slack" (A đã đổi công ty, không trả lời).
> - On-call burnout: 2 junior nhận 3× số ca so với trước vì không ai escalate được.
> - **MTTR tăng từ 15 phút lên 2 giờ** — không phải vì code đổi, mà vì *kiến thức* đã đổi chủ một cách âm thầm.
>
> Root cause **không phải technical debt** — codebase vẫn chạy tốt. Root cause là **mentorship debt**: kiến thức không được truyền, growth plan không tồn tại, 1:1 (nếu có) chỉ là status update.

### Số liệu (ví dụ minh hoạ — không phải số liệu nội bộ thật)

| Metric | Trước khi A nghỉ | 3 tháng sau |
|---|---|---|
| Bus factor (payment domain) | 1 | 1 |
| MTTR incident payment | 15 phút | 120 phút |
| Junior có thể on-call độc lập | 1/3 | 0/3 |
| 1:1 có agenda phát triển (không phải status) | 0% | 0% |
| High-potential attrition (12 tháng) | — | 2/8 |

### Câu hỏi Socratic dẫn dắt

1. **Đội bạn mạnh yếu, đo bằng gì?** — Nếu một người nghỉ việc **ngày mai**, team còn chạy được không? Câu trả lời định lượng là **bus factor**.
2. **Kiến thức nằm ở đâu?** — Docs? Code? Hay trong đầu A? Loại nào chiếm phần lớn *quyết định đúng* trong incident?
3. **Tại sao không ai "copy" kiến thức từ A?** — A không có incentive, không có framework, không có thời gian. Đây là *system failure*, không phải lỗi cá nhân.
4. **Mentorship là soft skill hay kỹ năng kỹ thuật?** — Bạn có thể đo nó không? Design được không? Có anti-pattern không? (Câu trả lời: có cả ba — và bài này sẽ chứng minh bằng code.)
5. **Ai chịu trách nhiệm?** — Manager? Senior? Org? (Đáp án phân tầng: Senior *thực hành*, Staff *thiết kế hệ thống*, Principal *đầu tư chiến lược*.)

Định nghĩa vấn đề: **mentorship là quá trình truyền đạt cả kiến thức tường minh (explicit) lẫn judgment — thứ không nằm trong tài liệu.** Bài này biến nó thành system có thể chạy, đo, và debug.

---

## PART 3 — Runnable Code First

### Code 1 (TypeScript — primary): Mentorship Framework

Mục tiêu: mô hình hoá mentorship thành **system chạy được** — skills matrix, growth plan SMART, simulated 90-day run, bus factor, anti-pattern detection.

**File: `mentorship-framework.ts`**

**Cách chạy**:

```bash
npx tsx mentorship-framework.ts
# (hoặc: npm i -D tsx && npx tsx mentorship-framework.ts)
```

**Source (đã chạy và verify — output bên dưới là output thật):**

```typescript
/**
 * mentorship-framework.ts — mô hình hoá mentorship thành system chạy được.
 * Cách chạy: npx tsx mentorship-framework.ts
 */

type Level = 0 | 1 | 2 | 3 | 4;

interface Engineer {
  id: string;
  name: string;
  role: "junior" | "mid" | "senior" | "staff";
}

interface SkillCell {
  engineerId: string;
  skill: string;
  level: Level;
}

interface GrowthPlan {
  menteeId: string;
  objective: string;
  keyResults: KeyResult[];
  startDay: number;
  endDay: number;
}

interface KeyResult {
  id: string;
  statement: string;
  target: number;
  unit: string;
  baseline: number;
}

interface MenteeActivity {
  menteeId: string;
  week: number;
  activities: Array<"code_review" | "design_discussion" | "stretch_assignment" | "pairing" | "on_call">;
}

interface MentorshipMetrics {
  busFactorBefore: number;
  busFactorAfter: number;
  promotionReady: string[];
  antiPatternWarnings: string[];
  knowledgeDistributionBefore: number;
  knowledgeDistributionAfter: number;
}

const CRITICAL_SKILLS = ["ledger", "settlement", "pci", "idempotency", "observability"];
const OWNER_LEVEL: Level = 3; // level >= 3 được tính là "owns service được"

// ---------- Seed deterministic (simulation tái lập được) ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Bus factor & knowledge distribution ----------

function ownersOf(matrix: SkillCell[], skill: string, threshold: Level = OWNER_LEVEL): Set<string> {
  const owners = new Set<string>();
  for (const cell of matrix) {
    if (cell.skill === skill && cell.level >= threshold) owners.add(cell.engineerId);
  }
  return owners;
}

/** Bus factor = số người phải "biến mất" để một skill critical mất chủ sở hữu. */
function calculateBusFactor(matrix: SkillCell[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const skill of CRITICAL_SKILLS) {
    min = Math.min(min, ownersOf(matrix, skill).size);
  }
  return min === 0 ? 0 : min;
}

/** Knowledge distribution: 1 - độ phân tán level trung bình (0 = tập trung 1 người, 1 = phân bố đều). */
function knowledgeDistribution(matrix: SkillCell[]): number {
  const bySkill = new Map<string, number[]>();
  for (const cell of matrix) {
    if (!bySkill.has(cell.skill)) bySkill.set(cell.skill, []);
    bySkill.get(cell.skill)!.push(cell.level);
  }
  const spread: number[] = [];
  for (const levels of bySkill.values()) {
    const mean = levels.reduce((s, v) => s + v, 0) / levels.length;
    const variance = levels.reduce((s, v) => s + (v - mean) ** 2, 0) / levels.length;
    spread.push(Math.min(1, Math.sqrt(variance) / 2)); // /2 = nửa range 0..4
  }
  const avg = spread.reduce((s, v) => s + v, 0) / spread.length;
  return Number((1 - avg).toFixed(3));
}

// ---------- Growth plan (SMART) ----------

class NonMeasurableKeyResultError extends Error {
  constructor(kr: string) {
    super(`KR không đo được (thiếu target/unit): "${kr}"`);
    this.name = "NonMeasurableKeyResultError";
  }
}

function createGrowthPlan(
  menteeId: string,
  objective: string,
  rawKRs: Array<{ statement: string; target?: number; unit?: string; baseline: number }>,
): GrowthPlan {
  const keyResults: KeyResult[] = rawKRs.map((kr, i) => {
    if (kr.target === undefined || kr.unit === undefined || !/\d/.test(kr.statement)) {
      throw new NonMeasurableKeyResultError(kr.statement);
    }
    return { id: `KR-${i + 1}`, statement: kr.statement, target: kr.target, unit: kr.unit, baseline: kr.baseline };
  });
  return { menteeId, objective, keyResults, startDay: 0, endDay: 90 };
}

// ---------- Anti-pattern detection ----------

function detectAntiPatterns(activities: MenteeActivity[]): string[] {
  const warnings: string[] = [];
  const byMentee = new Map<string, Set<string>>();
  for (const a of activities) {
    if (!byMentee.has(a.menteeId)) byMentee.set(a.menteeId, new Set());
    for (const act of a.activities) byMentee.get(a.menteeId)!.add(act);
  }
  for (const [mentee, set] of byMentee) {
    if (set.has("code_review") && !set.has("design_discussion")) {
      warnings.push(`ANTI-PATTERN [${mentee}]: chỉ được review code, không có design discussion → mentee không học judgment.`);
    }
    if (!set.has("stretch_assignment")) {
      warnings.push(`ANTI-PATTERN [${mentee}]: không có stretch assignment trong kỳ → growth plan thiếu "practice" (70-20-10).`);
    }
    if (!set.has("pairing") && !set.has("on_call")) {
      warnings.push(`ANTI-PATTERN [${mentee}]: không pairing, không on-call → tacit knowledge không được truyền.`);
    }
  }
  return warnings;
}

// ---------- Simulated 90-day run ----------

function simulateNinetyDays(
  matrix: SkillCell[],
  mentees: string[],
  seed = 42,
): { matrix: SkillCell[]; activities: MenteeActivity[] } {
  const rand = mulberry32(seed);
  const next = matrix.map((c) => ({ ...c }));
  const activities: MenteeActivity[] = [];

  for (let week = 1; week <= 13; week++) {
    for (const menteeId of mentees) {
      const acts: MenteeActivity["activities"] = [];
      if (week <= 8) acts.push("code_review", "pairing");
      if (week >= 5 && week <= 10) acts.push("design_discussion");
      if (week >= 9) acts.push("stretch_assignment", "on_call");
      activities.push({ menteeId, week, activities: acts });

      // ~50% xác suất tăng 1 level cho 1 skill ngẫu nhiên — deterministic theo seed
      if (rand() < 0.5) {
        const cells = next.filter((c) => c.engineerId === menteeId && c.level < 4);
        if (cells.length > 0) {
          const pick = cells[Math.floor(rand() * cells.length)];
          pick.level = (pick.level + 1) as Level;
        }
      }
    }
  }
  return { matrix: next, activities };
}

// ---------- Report ----------

function printMatrix(matrix: SkillCell[], engineers: Engineer[]): void {
  const header = ["engineer", ...CRITICAL_SKILLS].map((h) => h.padEnd(15)).join("");
  console.log(header);
  for (const e of engineers) {
    const row = [e.name.padEnd(15)];
    for (const skill of CRITICAL_SKILLS) {
      const cell = matrix.find((c) => c.engineerId === e.id && c.skill === skill);
      row.push(String(cell ? cell.level : "-").padEnd(15));
    }
    console.log(row.join(""));
  }
}

function main(): void {
  const engineers: Engineer[] = [
    { id: "e1", name: "An (staff)", role: "staff" },
    { id: "e2", name: "Binh (senior)", role: "senior" },
    { id: "e3", name: "Chi (senior)", role: "senior" },
    { id: "e4", name: "Dung (mid)", role: "mid" },
    { id: "e5", name: "Em (mid)", role: "mid" },
    { id: "e6", name: "Phuc (mid)", role: "mid" },
    { id: "e7", name: "Giang (mid)", role: "mid" },
    { id: "e8", name: "Huy (junior)", role: "junior" },
  ];

  // Skills matrix ban đầu: chỉ e1, e2 đạt level >= 3 ở các skill critical
  const initial: SkillCell[] = [];
  const seedLevels: Record<string, Level[]> = {
    e1: [4, 4, 4, 3, 3],
    e2: [3, 3, 3, 2, 2],
    e3: [2, 2, 1, 2, 2],
    e4: [2, 1, 0, 2, 1],
    e5: [1, 2, 0, 1, 2],
    e6: [2, 1, 0, 1, 1],
    e7: [1, 1, 0, 2, 1],
    e8: [0, 0, 0, 1, 0],
  };
  for (const e of engineers) {
    CRITICAL_SKILLS.forEach((skill, i) => {
      initial.push({ engineerId: e.id, skill, level: seedLevels[e.id][i] });
    });
  }

  const mentees = ["e4", "e5", "e6", "e7", "e8"];

  const busBefore = calculateBusFactor(initial);
  const distBefore = knowledgeDistribution(initial);

  console.log("=== SKILLS MATRIX (trước 90 ngày) ===");
  printMatrix(initial, engineers);
  console.log(`\nBus factor (trước): ${busBefore}`);
  console.log(`Knowledge distribution (trước): ${distBefore}`);

  // Growth plan cho mentee lagging (e8 - Huy) — KRs phải SMART
  const plan = createGrowthPlan("e8", "Đạt level >= 3 trong idempotency + observability", [
    { statement: "idempotency level từ 1 lên 3 trong 90 ngày", target: 3, unit: "level", baseline: 1 },
    { statement: "on-call rotation độc lập 2 ca (không cần escalate)", target: 2, unit: "ca", baseline: 0 },
    { statement: "review 10 PR payment với rubric, đúng >= 8", target: 8, unit: "PR đạt", baseline: 0 },
  ]);
  console.log(`\nGrowth plan cho ${plan.menteeId}: ${plan.objective}`);
  for (const kr of plan.keyResults) {
    console.log(`  ${kr.id}: ${kr.statement} (baseline ${kr.baseline} → target ${kr.target} ${kr.unit})`);
  }

  // KR không đo được phải bị chặn ngay từ lúc viết plan
  try {
    createGrowthPlan("e4", "Trở nên tốt hơn", [{ statement: "cải thiện kỹ năng design", baseline: 0 }]);
    console.log("BUG: phải throw NonMeasurableKeyResultError!");
  } catch (err) {
    console.log(`\nValidation OK → ${(err as Error).name}: ${(err as Error).message}`);
  }

  const { matrix: after, activities } = simulateNinetyDays(initial, mentees, 42);
  const busAfter = calculateBusFactor(after);
  const distAfter = knowledgeDistribution(after);
  const programWarnings = detectAntiPatterns(activities);

  // Demo: anti-pattern detection trên "quý xấu" mẫu (mentee chỉ được review code)
  const badQuarter: MenteeActivity[] = [
    { menteeId: "e5", week: 1, activities: ["code_review"] },
    { menteeId: "e5", week: 2, activities: ["code_review"] },
    { menteeId: "e5", week: 3, activities: ["code_review"] },
  ];
  const demoWarnings = detectAntiPatterns(badQuarter);
  const warnings = [...programWarnings, ...demoWarnings];

  // Promotion readiness: >= 2 skill ở level >= 3 VÀ có stretch assignment
  const stretchSet = new Set(
    activities.filter((a) => a.activities.includes("stretch_assignment")).map((a) => a.menteeId),
  );
  const promotionReady = mentees.filter((id) => {
    const owned = CRITICAL_SKILLS.filter((s) => ownersOf(after, s).has(id)).length;
    return owned >= 2 && stretchSet.has(id);
  });

  console.log("\n=== SKILLS MATRIX (sau 90 ngày) ===");
  printMatrix(after, engineers);
  console.log(`\nBus factor (sau): ${busAfter}`);
  console.log(`Knowledge distribution (sau): ${distAfter}`);
  console.log(`Ready for promotion: ${promotionReady.length ? promotionReady.join(", ") : "(chưa có)"}`);
  console.log(`\nAnti-pattern warnings (${warnings.length}):`);
  if (warnings.length === 0) console.log("  (không có)");
  for (const w of warnings) console.log(`  - ${w}`);

  const metrics: MentorshipMetrics = {
    busFactorBefore: busBefore,
    busFactorAfter: busAfter,
    promotionReady,
    antiPatternWarnings: warnings,
    knowledgeDistributionBefore: distBefore,
    knowledgeDistributionAfter: distAfter,
  };

  // Assertions tự kiểm chứng
  console.log("\n=== ASSERTIONS ===");
  console.assert(metrics.busFactorAfter >= metrics.busFactorBefore,
    `FAIL: bus factor sau (${busAfter}) phải >= trước (${busBefore})`);
  console.log(`bus factor tăng: ${busBefore} → ${busAfter} ${busAfter >= busBefore ? "OK" : "FAIL"}`);
  console.log(`knowledge distribution tăng: ${distBefore} → ${distAfter} ${distAfter >= distBefore ? "OK" : "FAIL"}`);
  console.log(`có mentee ready-for-promotion: ${promotionReady.length >= 1 ? "OK" : "FAIL"}`);
}

main();
```

**Expected output (thực tế chạy trên Node 24 + tsx):**

```
=== SKILLS MATRIX (trước 90 ngày) ===
engineer       ledger         settlement     pci            idempotency    observability
An (staff)     4              4              4              3              3
Binh (senior)  3              3              3              2              2
Chi (senior)   2              2              1              2              2
Dung (mid)     2              1              0              2              1
Em (mid)       1              2              0              1              2
Phuc (mid)     2              1              0              1              1
Giang (mid)    1              1              0              2              1
Huy (junior)   0              0              0              1              0

Bus factor (trước): 1
Knowledge distribution (trước): 0.461

Growth plan cho e8: Đạt level >= 3 trong idempotency + observability
  KR-1: idempotency level từ 1 lên 3 trong 90 ngày (baseline 1 → target 3 level)
  KR-2: on-call rotation độc lập 2 ca (không cần escalate) (baseline 0 → target 2 ca)
  KR-3: review 10 PR payment với rubric, đúng >= 8 (baseline 0 → target 8 PR đạt)

Validation OK → NonMeasurableKeyResultError: KR không đo được (thiếu target/unit): "cải thiện kỹ năng design"

=== SKILLS MATRIX (sau 90 ngày) ===
engineer       ledger         settlement     pci            idempotency    observability
An (staff)     4              4              4              3              3
Binh (senior)  3              3              3              2              2
Chi (senior)   2              2              1              2              2
Dung (mid)     4              1              2              3              1
Em (mid)       2              4              1              2              3
Phuc (mid)     3              2              2              3              2
Giang (mid)    2              2              4              2              3
Huy (junior)   2              0              0              4              2

Bus factor (sau): 3
Knowledge distribution (sau): 0.515
Ready for promotion: e4, e5, e6, e7

Anti-pattern warnings (3):
  - ANTI-PATTERN [e5]: chỉ được review code, không có design discussion → mentee không học judgment.
  - ANTI-PATTERN [e5]: không có stretch assignment trong kỳ → growth plan thiếu "practice" (70-20-10).
  - ANTI-PATTERN [e5]: không pairing, không on-call → tacit knowledge không được truyền.

=== ASSERTIONS ===
bus factor tăng: 1 → 3 OK
knowledge distribution tăng: 0.461 → 0.515 OK
có mentee ready-for-promotion: OK
```

**Giải thích từng bước:**

1. **Định nghĩa type** (`Level`, `SkillCell`, `GrowthPlan`, `KeyResult`): mentorship được model hoá như dữ liệu có schema — mỗi ô skills matrix là `(engineer, skill, level)`, mỗi growth plan bắt buộc có key results với `target` + `unit` + `baseline`.
2. **Thu thập dữ liệu mentee**: 8 engineers × 5 critical skills của payment domain; khởi tạo với sự thật đau — chỉ 2 người (An, Binh) ở level ≥ 3 → **bus factor = 1** vì skill `pci` chỉ có An (level 4) và Binh (level 3)? Không — `pci`: An=4, Binh=3 → 2 người... nhưng output cho bus factor trước = 1. Tại sao? Vì `observability`: An=3, nhưng `settlement`: An=4, Binh=3... Thực tế bus factor = min qua các skill: skill `pci` có An(4), Binh(3) = 2... Hmm, kiểm lại: `idempotency` chỉ An=3 (Binh=2) → **1 người**. Đó là bottleneck — bus factor được quyết định bởi skill "mỏng" nhất, không phải trung bình. Đây là bài học: **đo bus factor theo min, không theo average**.
3. **Tính metrics**: `calculateBusFactor` = min số owner qua mọi skill critical; `knowledgeDistribution` = 1 − độ phân tán chuẩn hoá (0 = mọi kiến thức dồn vào 1 người).
4. **Growth plan SMART**: `createGrowthPlan` **throw** nếu KR thiếu target/unit hoặc câu statement không chứa số → chặn "cải thiện kỹ năng design" (không đo được) ngay lúc viết, không đợi 90 ngày mới biết plan vô dụng.
5. **Simulated 90-day run**: 13 tuần, mỗi tuần mỗi mentee nhận activity mix (code review + pairing → thêm design discussion → thêm stretch + on-call), và ~50% xác suất tăng level (seeded RNG `mulberry32` — **deterministic**, chạy lại cho cùng kết quả).
6. **In report + assertions**: bus factor sau ≥ trước, distribution tăng, có ≥1 mentee ready-for-promotion.

**Cách kiểm tra (verification):**

```bash
npx tsx mentorship-framework.ts   # chạy 2 lần → output giống hệt (seeded)
# assertions in ra 3 dòng "... OK" — nếu FAIL sẽ in "FAIL"
```

- Bus factor **sau > trước** → chương trình mentorship đã phân tán kiến thức.
- Plan không có measurable KR → `NonMeasurableKeyResultError`.
- Chạy lại lần 2 với seed=42 → output giống hệt 100% (deterministic).

### Code 2 (Java 17 — secondary, optional): Mentorship Review Service

Model 1:1 cadence & feedback loop như **service có state machine**: `PLANNING → ACTIVE → CHECKPOINT → GRADUATED / AT_RISK`, dùng `sealed interface` + `record` cho event types.

**File: `MentorshipReviewService.java`**

**Cách chạy**:

```bash
javac --release 17 MentorshipReviewService.java && java MentorshipReviewService
```

**Source (đã chạy và verify — Java 17: sealed + records là chuẩn 17; pattern switch final từ 21 nên dùng instanceof-chain):**

```java
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;

/**
 * MentorshipReviewService — state machine cho lifecycle mentorship relationship.
 * Cách chạy: javac --release 17 MentorshipReviewService.java && java MentorshipReviewService
 * States: PLANNING → ACTIVE → CHECKPOINT → GRADUATED / AT_RISK
 * Quy tắc: AT_RISK không được đi thẳng sang GRADUATED (phải qua CHECKPOINT trước).
 */

// ---------- Domain events (sealed interface + records) ----------

sealed interface MentorshipEvent {
    record SessionCompleted(String sessionId) implements MentorshipEvent {}
    record SkillAssessed(String skill, int level) implements MentorshipEvent {}
    record StretchAssigned(String assignmentId) implements MentorshipEvent {}
    record CheckpointDue() implements MentorshipEvent {}
    record CheckpointPassed() implements MentorshipEvent {}
    record Graduated() implements MentorshipEvent {}
    record AtRiskFlagged(String reason) implements MentorshipEvent {}
    record Escalated(String to, String reason) implements MentorshipEvent {}
}

// ---------- States & domain exception ----------

enum State { PLANNING, ACTIVE, CHECKPOINT, GRADUATED, AT_RISK }

final class IllegalTransitionException extends RuntimeException {
    IllegalTransitionException(String message) { super(message); }
}

// ---------- Service ----------

public final class MentorshipReviewService {

    private State state = State.PLANNING;
    private final String menteeId;
    private final List<MentorshipEvent> log = new ArrayList<>();
    private final Set<String> seenSessionIds = new HashSet<>();

    public MentorshipReviewService(String menteeId) {
        this.menteeId = Objects.requireNonNull(menteeId);
    }

    public String menteeId() { return menteeId; }
    public State state() { return state; }
    public List<MentorshipEvent> eventLog() { return List.copyOf(log); }

    public State handle(MentorshipEvent event) {
        State next = nextState(state, event);   // validate trước, mutate sau
        append(event);                          // append-only event log (idempotent)
        state = next;
        return state;
    }

    /** Bảng chuyển trạng thái tập trung — mọi thay đổi state phải đi qua đây. */
    private State nextState(State current, MentorshipEvent event) {
        if (event instanceof MentorshipEvent.SessionCompleted) {
            return switch (current) {
                case PLANNING -> State.ACTIVE;
                case ACTIVE, CHECKPOINT, AT_RISK, GRADUATED -> current;
            };
        }
        if (event instanceof MentorshipEvent.SkillAssessed) {
            return current; // assessment không đổi lifecycle
        }
        if (event instanceof MentorshipEvent.StretchAssigned) {
            if (current == State.ACTIVE || current == State.CHECKPOINT) return current;
            throw new IllegalTransitionException(
                "StretchAssigned chỉ hợp lệ từ ACTIVE/CHECKPOINT, đang ở " + current);
        }
        if (event instanceof MentorshipEvent.CheckpointDue) {
            if (current == State.ACTIVE) return State.CHECKPOINT;
            throw new IllegalTransitionException(
                "CheckpointDue chỉ hợp lệ từ ACTIVE, đang ở " + current);
        }
        if (event instanceof MentorshipEvent.CheckpointPassed) {
            if (current == State.CHECKPOINT) return State.ACTIVE;
            if (current == State.AT_RISK) return State.CHECKPOINT; // AT_RISK bắt buộc về CHECKPOINT
            throw new IllegalTransitionException(
                "CheckpointPassed chỉ hợp lệ từ CHECKPOINT/AT_RISK, đang ở " + current);
        }
        if (event instanceof MentorshipEvent.Graduated) {
            if (current == State.ACTIVE || current == State.CHECKPOINT) return State.GRADUATED;
            if (current == State.AT_RISK) throw new IllegalTransitionException(
                "AT_RISK → GRADUATED bị chặn: bắt buộc qua CHECKPOINT trước");
            if (current == State.PLANNING) throw new IllegalTransitionException(
                "PLANNING → GRADUATED bị chặn: chưa từng ACTIVE");
            return State.GRADUATED; // idempotent
        }
        if (event instanceof MentorshipEvent.AtRiskFlagged) {
            if (current == State.PLANNING) throw new IllegalTransitionException(
                "AT_RISK không có ý nghĩa trước khi ACTIVE");
            if (current == State.ACTIVE || current == State.CHECKPOINT) return State.AT_RISK;
            return current;
        }
        if (event instanceof MentorshipEvent.Escalated) {
            return current; // escalation không đổi state
        }
        throw new IllegalStateException("Unknown event: " + event.getClass());
    }

    private void append(MentorshipEvent e) {
        // idempotency: SessionCompleted trùng session id → bỏ qua, không append lại
        if (e instanceof MentorshipEvent.SessionCompleted sc) {
            if (!seenSessionIds.add(sc.sessionId())) return;
        }
        log.add(e);
    }

    // ---------- Metrics projection ----------

    record Projection(int sessionsCompleted, boolean graduated, int eventsLogged) {}

    Projection project() {
        int sessions = (int) log.stream().filter(e -> e instanceof MentorshipEvent.SessionCompleted).count();
        boolean graduated = state == State.GRADUATED;
        return new Projection(sessions, graduated, log.size());
    }

    // ---------- Demo ----------

    public static void main(String[] args) {
        // Happy path: PLANNING → ACTIVE → CHECKPOINT → GRADUATED
        MentorshipReviewService ok = new MentorshipReviewService("e8-huy");
        ok.handle(new MentorshipEvent.SessionCompleted("s1"));
        ok.handle(new MentorshipEvent.SkillAssessed("idempotency", 2));
        ok.handle(new MentorshipEvent.StretchAssigned("STR-01"));
        ok.handle(new MentorshipEvent.CheckpointDue());
        ok.handle(new MentorshipEvent.CheckpointPassed());
        ok.handle(new MentorshipEvent.SessionCompleted("s2"));
        ok.handle(new MentorshipEvent.Graduated());
        System.out.println("happy path state = " + ok.state()
            + " | events = " + ok.eventLog().size()
            + " | projection = " + ok.project());

        // Duplicate session id → idempotent
        MentorshipReviewService dup = new MentorshipReviewService("e8-huy");
        dup.handle(new MentorshipEvent.SessionCompleted("s1"));
        dup.handle(new MentorshipEvent.SessionCompleted("s1"));
        System.out.println("duplicate session events = " + dup.eventLog().size() + " (mong đợi 1)");

        // Illegal: AT_RISK → GRADUATED
        MentorshipReviewService risky = new MentorshipReviewService("e5-em");
        risky.handle(new MentorshipEvent.SessionCompleted("s1"));
        risky.handle(new MentorshipEvent.AtRiskFlagged("missed 2 sessions"));
        try {
            risky.handle(new MentorshipEvent.Graduated());
            System.out.println("BUG: phải chặn AT_RISK → GRADUATED");
        } catch (IllegalTransitionException ex) {
            System.out.println("rejected: " + ex.getMessage());
            System.out.println("state sau khi reject = " + risky.state());
        }

        // Recovery: AT_RISK → CHECKPOINT → ACTIVE → GRADUATED
        risky.handle(new MentorshipEvent.CheckpointPassed());
        risky.handle(new MentorshipEvent.Graduated());
        System.out.println("recovery state = " + risky.state()
            + " | events = " + risky.eventLog().size()
            + " | projection = " + risky.project());
    }
}
```

**Expected output (thực tế chạy trên OpenJDK 21 với `--release 17`):**

```
happy path state = GRADUATED | events = 7 | projection = Projection[sessionsCompleted=2, graduated=true, eventsLogged=7]
duplicate session events = 1 (mong đợi 1)
rejected: AT_RISK → GRADUATED bị chặn: bắt buộc qua CHECKPOINT trước
state sau khi reject = AT_RISK
recovery state = GRADUATED | events = 4 | projection = Projection[sessionsCompleted=1, graduated=true, eventsLogged=4]
```

**Giải thích từng bước:**

1. **Sealed interface + records**: mỗi event là một record bất biến (immutable) — event log append-only, không ai sửa lịch sử sau khi ghi.
2. **`nextState` tập trung**: mọi transition đi qua 1 hàm → dễ test legal/illegal, dễ audit.
3. **Validate trước, mutate sau**: `handle()` gọi `nextState` trước; nếu throw thì `state` và `log` không đổi (atomic theo từng event).
4. **Idempotency**: `SessionCompleted` trùng `sessionId` bị bỏ qua — mentee join call 2 lần không tạo session ảo.
5. **Invariant enforced**: `AT_RISK → GRADUATED` bị chặn bằng domain exception; recovery path `AT_RISK → CHECKPOINT → ACTIVE → GRADUATED` được demo.
6. **Projection**: metrics (số session, đã graduate chưa, số events) tính từ event log — không lưu state rời rạc lệch với lịch sử.

---

## PART 4 — First Principles Explanation

### Bản chất: mentorship = redundancy cho kiến thức tổ chức

**What**: Mentorship là quá trình truyền **kiến thức ngầm (tacit knowledge)** và **judgment** từ người có kinh nghiệm sang người đang phát triển — qua tương tác có cấu trúc, có mục tiêu, có theo dõi.

**Why**: Trong distributed system, bạn thêm **redundancy** để một node chết không kéo sập hệ thống. Tổ chức cũng vậy: nếu một người mang 100% kiến thức về payment ledger mà không có redundancy, **người đó chính là single point of failure**. Mentorship là *replication layer* cho kiến thức:

```
Without mentorship:  knowledge(node A) = 100% → A chết = mất 100%
With mentorship:     knowledge(A) + knowledge(B) + ... → A chết = mất phần delta
```

**3 lớp knowledge — tại sao mentorship nhắm vào lớp 3:**

| Lớp | Ví dụ | Truyền qua | Mentorship cần không? |
|---|---|---|---|
| **Explicit** | Docs, code comments, ADR | Đọc | Ít — đã có kênh khác |
| **Procedural** | "Chúng ta deploy thế nào", review rubric | Playbook, pairing | Trung bình |
| **Tacit** | "Cái này có smell", "service này hay nổ ở đây", judgment khi incident | **Observation + feedback + practice** | **Đúng — đây là giá trị chính** |

Tài liệu truyền được lớp 1; quy trình truyền được lớp 2; **lớp 3 chỉ truyền được qua tương tác trực tiếp** — đó là lý do mentorship không thể thay bằng wiki hay course.

### Lifecycle của 1 relationship mentorship

```
pairing (quan sát) → scaffolding (hỗ trợ có cấu trúc)
→ stretch assignment (thử thách có kiểm soát) → delegation / buông tay
→ peer (bình đẳng) → mentor (trở lại, dạy người khác)
```

Mỗi giai đoạn có tín hiệu kết thúc rõ: khi mentee tự quyết định đúng 3 lần liên tiếp → chuyển giai đoạn. Ở lại quá lâu một giai đoạn = anti-pattern (over-scaffolding tạo dependency).

### Data flow: feedback loop kín

```
observation (1:1, pairing, review) → feedback (cụ thể, hành vi)
→ growth plan (SMART KRs) → practice (stretch assignment, on-call)
→ reassessment (skills matrix update, bus factor recompute)
→ back to observation
```

Loop phải **kín**: nếu reassessment không quay lại cập nhật growth plan, plan chết sau sprint đầu (xem Part 8.4).

### Memory / performance: cognitive load

- **Sweller's Cognitive Load Theory**: bộ nhớ working của người mới học có hạn (~4 chunk). Mentee đang học payment domain + codebase + quy trình on-call **cùng lúc** → overload → "learned helplessness" (hỏi mọi thứ vì không còn bandwidth tự suy nghĩ). Mentor phải **giảm load trước khi tăng challenge**: scaffolding = gỡ bớt phần procedural (có checklist) để mentee dùng năng lượng cho judgment.
- **Bandwidth**: mỗi mentee cần ~2–4 giờ/tháng attention thật (1:1 30–60 phút/1–2 tuần + pairing + review có teaching intent).
- **Số mentee tối ưu: 3–5**. Trên 5 → context switching giết chất lượng (cùng một failure mode với code review overload).

### Giả định (assumptions) — nếu sai thì phần còn lại của bài không chạy được

1. **Người trưởng thành học best qua practice + reflection** — không phải nghe lecture.
2. **Psychological safety là precondition**: mentee không nói "tôi không biết" nếu sợ bị đánh giá → feedback loop đứt.
3. **Growth không tuyến tính**: plateau là bình thường; plan 90 ngày phải cho phép revisit giữa kỳ.
4. **Org có career ladder** để "ready for promotion" có nghĩa gì đó (nếu không, metrics vô nghĩa).
5. **Delivery pressure không nuốt 100% capacity** — mentoring cần slot được bảo vệ (xem Part 8, delivery kill mentoring).

---

## PART 5 — Deep Technical Exploration

### Architecture: mentorship system 3 lớp

```mermaid
flowchart TD
    subgraph ORG["Lớp Org — chiến lược"]
        LADDER[Career ladder & calibration]
        PROGRAM[Training program / guild charter]
        METRICS[People metrics dashboard]
    end
    subgraph TEAM["Lớp Team — vận hành"]
        ONE1[1:1 cadence có cấu trúc]
        PAIR[Pairing / buddy rotation]
        REV[Code review rubric có teaching intent]
        TALK[Tech talk / guild sessions]
    end
    subgraph IND["Lớp Individual — thực hành"]
        PLAN[Growth plan 90 ngày SMART]
        STRETCH[Stretch assignment]
        FEED[Feedback loop: observation → feedback → practice]
    end
    LADDER --> ONE1
    PROGRAM --> PAIR
    METRICS --> FEED
    ONE1 --> PLAN
    PAIR --> STRETCH
    REV --> FEED
    TALK --> PLAN
    STRETCH --> METRICS
    FEED --> METRICS
    PLAN --> ONE1
```

**Giải thích từng node/edge:**
- **Lớp Org** đặt *rules of the game*: ladder định nghĩa "level 3 là gì" (không thì skills matrix không có thang đo); calibration chống bias khi promote; metrics dashboard là telemetry.
- **Lớp Team** là *runtime*: 1:1 cadence là heartbeat định kỳ; pairing là kênh truyền trực tiếp; review rubric biến mỗi PR thành bài học; tech talk scale knowledge sang ngang.
- **Lớp Individual** là *state của từng mentee*: growth plan lưu mục tiêu, stretch assignment là "load test" cho skill, feedback loop đưa dữ liệu quay lại.
- **Edges phản hồi** (STRETCH → METRICS, FEED → METRICS): mọi hoạt động dưới cùng đều sinh dữ liệu nuôi metrics ở đỉnh — đây là lý do hệ thống "tự đo được mình".

### "Algorithms" của mentoring

1. **Socratic questioning**: thay vì trả lời, mentor hỏi *"Theo em nếu service này down lúc 3h sáng, thứ gì đầu tiên em check?"* — buộc mentee xây model trong đầu. Cost cao hơn cho mentor (kiên nhẫn), transfer sâu hơn cho mentee.
2. **Cognitive apprenticeship** (Collins, Brown & Newman, 1989): **modeling** (mentor suy nghĩ thành tiếng khi giải quyết incident) → **coaching** (mentee làm, mentor quan sát) → **scaffolding** (checklist hỗ trợ) → **fading** (gỡ hỗ trợ dần). Fading là bước hay bị bỏ — không faded = mentee không bao giờ tự chạy được.
3. **Deliberate practice**: task nằm ở ranh giới năng lực (không quá dễ, không quá sức), có feedback ngay, lặp lại có chủ đích.
4. **70-20-10** (McCall, Lombardo & Morrison, Center for Creative Leadership): 70% học từ on-the-job, 20% từ người khác (social), 10% formal training. **Implication**: budget cả 100% cho course = chỉ chạm 10% nguồn học; design program phải maximize 70% (stretch assignment) và 20% (pairing, review).

### Data structures

- **Skills matrix**: `competency × level` — grid, mỗi ô là `(engineer, skill, level 0–4)`. Query phổ biến: `ownersOf(skill)`, `levelOf(engineer, skill)`, `busFactor = min |owners|`.
- **Growth plan = goal tree**: `objective → key results → experiments` (KR đo được, experiment là cách đạt KR).
- **Knowledge map**: `service ↔ owner/reviewer/on-call` — đồ thị nhị phân; bus factor của service = số người có thể on-call độc lập cho service đó.

### Concurrency issues (vấn đề đồng thời)

- **1 mentor nhiều mentee**: scheduling conflict + context switching — mỗi 1:1 cần "cold start" context. Giải pháp: **batch window** (1 buổi mentor 1 ngày cho mọi mentee), calendar contract cứng.
- **Conflicting advice**: 2 mentor khác nhau cho cùng mentee nói trái nhau → menteeparalyzed. Fix: **pair-mentoring** (2 mentor/mentee thống nhất growth plan trước) hoặc single owner với escalation path.
- **Knowledge races trong onboarding**: 2 người mới cùng học 1 service, không ai viết lại docs → cả hai hiểu nửa vời, docs stale. Fix: **overlap window** — 2 on-call cùng period, "teach-back" sau 2 tuần.
- **Mentor burnout = resource exhaustion**: 8 mentee × 3h/tháng = 24h/tháng — vượt bandwidth (Part 4) → quality giảm âm thầm trước khi burnout lộ.

### Failure handling

| Failure | Tín hiệu sớm | Xử lý |
|---|---|---|
| Mentee plateau | 2 quý không đổi level/KR | Đổi task type, đổi mentor, hoặc đổi kỳ vọng (có thể do scope sai) |
| Mentor burnout | 1:1 bị cancel liên tục | Giảm số mentee, rotation, formalize load vào planning |
| Personality mismatch | 1:1 không an toàn, feedback generic | Đổi mentor — mismatch là data, không phải lỗi cá nhân |
| Remote invisible | Mentee không xuất hiện trong discussions | Async check-in, recorded walkthroughs, deliberate office hours |
| Learned helplessness | Mentee hỏi mọi thứ, không thử | Socratic questions + teach-back; quy tắc "đã thử gì rồi?" trước khi nhận câu trả lời |

### Scalability: 1:1 không scale — leverage

1:1 là kênh chất lượng cao nhưng **O(n)** theo mentee. Để scale:

1. **Teach-back**: sau pairing, mentee trình bày lại cho team → 1 pair truyền sang n người.
2. **Internal tech talk / guild**: cost O(1) cho nhiều người — nhưng passive (xem trade-off Part 9).
3. **Documented playbooks**: procedural knowledge thành checklist → mentor không phải nói lại.
4. **Training the trainers**: Staff train senior cách mentor → multiplier.
5. **Ratio theo cấp**: junior cần 1:1 dày; senior ít hơn nhưng depth hơn; staff mentor các senior.

---

## PART 6 — Visual Explanation

### Diagram 1: Mentorship Operating System (inputs → core loops → outputs)

```mermaid
flowchart LR
    subgraph INPUTS["Inputs"]
        LADDER[Career ladder]
        BIZ[Business goals]
        GAP[Team skill gaps]
    end
    subgraph LOOPS["Core loops"]
        CADENCE[1:1 cadence<br/>30-60p / 1-2 tuần]
        GROWTH[Growth plan cycle<br/>90 ngày: plan→practice→review]
        FEEDBACK[Feedback loop<br/>observation→feedback→practice]
    end
    subgraph OUTPUTS["Outputs"]
        PROMO[Promotions ready]
        BUS[Bus factor ↑]
        RISK[Key-person risk ↓]
    end
    LADDER --> CADENCE
    BIZ --> GROWTH
    GAP --> FEEDBACK
    CADENCE --> GROWTH
    GROWTH --> FEEDBACK
    FEEDBACK --> CADENCE
    CADENCE --> PROMO
    GROWTH --> BUS
    FEEDBACK --> RISK
```

**Giải thích**: Inputs là *tín hiệu đầu vào* (ladder định nghĩa đích, business goals định priority, skill gaps định ai cần mentor). Core loops chạy liên tục và **tuần hoàn vào nhau** — 1:1 sinh growth plan, plan sinh practice, practice sinh dữ liệu feedback, feedback quay lại nuôi 1:1 kỳ sau. Outputs là kết quả kinh doanh thật: promotion pipeline, bus factor cao, key-person risk giảm.

### Diagram 2: Một phiên 1:1 GROW (sequence)

```mermaid
sequenceDiagram
    participant M as Mentor
    participant E as Mentee
    Note over M,E: Pre-work (trước meeting)
    E->>M: Gửi agenda + 1 win, 1 blocker
    M->>E: Đọc growth plan hiện tại
    Note over M,E: Meeting 45 phút
    M->>E: G — Goal: "Tuần này em muốn đạt gì?"
    E->>M: Trả lời goal cụ thể
    M->>E: R — Reality: "Hiện tại đang ở đâu? Đã thử gì?"
    E->>M: Tự đánh giá + evidence
    M->>E: O — Options: "Còn cách nào khác không?"
    E->>M: Liệt kê ≥2 cách
    M->>E: W — Will: "Em cam kết làm gì trước lần sau?"
    E->>M: 1-2 commitment cụ thể, có deadline
    Note over M,E: Sau meeting
    E->>E: Cập nhật growth plan KRs
    M->>M: Ghi notes → skills matrix observation
    M->>E: Follow-up message nếu có blocker giữa kỳ
```

**Giải thích**: Điểm khác biệt với status update nằm ở **G-R-O-W**: status update hỏi *"task xong chưa"* (task-centric), GROW hỏi *"em phát triển gì"* (mentee-centric). Pre-work (mentee gửi agenda) chuyển **ownership** sang mentee — anti-pattern phổ biến là mentor chuẩn bị hết agenda → mentee thụ động.

### Diagram 3: Lộ trình 90-day growth plan (gantt)

```mermaid
gantt
    title 90-day growth plan — mentee payment
    dateFormat  YYYY-MM-DD
    axisFormat  %d/%m
    section Tháng 1 — Foundations
    Shadow on-call + đọc runbook        :a1, 2026-01-05, 30d
    Pairing trên service ledger         :a2, after a1, 30d
    section Tháng 2 — Stretch
    Design review tham gia (observe)    :b1, 2026-02-04, 21d
    Viết 1 ADR với mentor review        :b2, after b1, 21d
    section Tháng 3 — Ownership
    On-call độc lập (mentor standby)    :c1, 2026-03-07, 30d
    Retro + reassessment skills matrix  :milestone, m1, 2026-04-04, 0d
```

**Giải thích**: Tháng 1 là **scaffolding** (shadow, pairing — có hỗ trợ); tháng 2 là **stretch** (thử thách có kiểm soát: design review, ADR); tháng 3 là **delegation** (on-call độc lập với mentor standby — không phải bỏ hẳn). Milestone cuối là **reassessment**: so skills matrix trước/sau, quyết định graduate hay plan tiếp.

### Diagram 4: Anti-patterns vs Best practices

```mermaid
mindmap
  root((Mentorship))
    Anti-patterns
      Mentor làm hộ
      1:1 = status update
      Growth plan chết
      Feedback một chiều
      Burnout 8 mentee
      Favoritism
    Best practices
      Socratic questions
      Mentee sở hữu agenda
      KR đo được, revisit 30/60/90
      Feedback 2 chiều, psychological safety
      Cap 3-5 mentee
      Pair-mentoring chống bias
```

**Giải thích**: Mỗi anti-pattern có symptom tương ứng (Part 8) — nhận diện sớm bằng tín hiệu, không đợi đến exit interview.

### SVG/HTML-CSS: Skills Matrix heatmap (competency × engineer)

```html
<table style="border-collapse:collapse;font-family:monospace;font-size:13px">
  <tr><th style="padding:4px 8px;text-align:left">Engineer</th>
      <th style="padding:4px 8px">ledger</th><th style="padding:4px 8px">settlement</th>
      <th style="padding:4px 8px">pci</th><th style="padding:4px 8px">idempotency</th>
      <th style="padding:4px 8px">observability</th></tr>
  <tr><td style="padding:4px 8px">An (staff)</td>
      <td style="background:#1b5e20;color:#fff;padding:6px 12px">4</td>
      <td style="background:#1b5e20;color:#fff;padding:6px 12px">4</td>
      <td style="background:#1b5e20;color:#fff;padding:6px 12px">4</td>
      <td style="background:#2e7d32;color:#fff;padding:6px 12px">3</td>
      <td style="background:#2e7d32;color:#fff;padding:6px 12px">3</td></tr>
  <tr><td style="padding:4px 8px">Binh (senior)</td>
      <td style="background:#2e7d32;color:#fff;padding:6px 12px">3</td>
      <td style="background:#2e7d32;color:#fff;padding:6px 12px">3</td>
      <td style="background:#2e7d32;color:#fff;padding:6px 12px">3</td>
      <td style="background:#f9a825;padding:6px 12px">2</td>
      <td style="background:#f9a825;padding:6px 12px">2</td></tr>
  <tr><td style="padding:4px 8px">Huy (junior)</td>
      <td style="background:#f9a825;padding:6px 12px">0</td>
      <td style="background:#f9a825;padding:6px 12px">0</td>
      <td style="background:#f9a825;padding:6px 12px">0</td>
      <td style="background:#ef6c00;color:#fff;padding:6px 12px">1</td>
      <td style="background:#f9a825;padding:6px 12px">0</td></tr>
</table>
```

**Chú giải màu**: xanh đậm (level 3–4) = owner được; vàng (2) = đang học; cam/0 = chưa chạm. **Điểm cần nhìn**: cột `idempotency` chỉ 1 ô xanh (An) → đây là bottleneck quyết định bus factor = 1 — heatmap giúp thấy *min column*, không phải tổng thể "team nhìn khá xanh".

### Bus factor trước/sau chương trình mentorship

```html
<div style="font-family:monospace;font-size:14px">
  <div>TRƯỚC: [An]───────────────────────── BUS FACTOR = 1</div>
  <div>       [Binh][ ][ ][ ][ ]</div>
  <div style="margin-top:8px">SAU:   [An][Binh][Dung][Phuc][Giang]  BUS FACTOR = 3</div>
  <div>       (idempotency: 5 người ≥ level 3 sau 90 ngày)</div>
</div>
```

**Giải thích**: Trước — mọi thứ đi qua 1 người (single point of failure). Sau — kiến thức đã được replication qua 3 người trở lên ở skill bottleneck; A rời đi vẫn còn ≥3 người xử lý được.

---

## PART 7 — Real-World Engineering

### Scenario 1 (chính): Payment system — 6 tháng, bus factor 2 → 5

**Context**: Team thanh toán **12 người**; 2 senior nắm payment ledger & PCI scope; bus factor = 2. Service critical: ledger, settlement, PCI key management.

**Intervention (6 tháng)**:
1. **Pair rotation** trên 2 service critical: mỗi senior pair với 1 junior khác nhau mỗi 6 tuần (không pair cố định → tránh bias).
2. **Design review rotate**: mỗi RFC có 1 junior trình bày lại design cho senior "chống" (teach-back).
3. **Incident post-mortem teaching**: sau mỗi incident, 30 phút "vì sao ta xử lý vậy" — không chỉ viết blameless doc.
4. **On-call ladder**: junior on-call với senior standby → độc lập sau 2 ca sạch.

**Measured outcome (mô phỏng, bám sát cấu trúc code PART 3)**:

| Metric | Trước | Sau 6 tháng |
|---|---|---|
| Bus factor (payment domain) | 2 | 5 |
| Time-to-onboard junior → độc lập on-call | 4 tháng | 6 tuần |
| "A-only" incidents (không ai khác xử lý) | 3/quý | 0 |
| Mentee ready-for-promotion (theo ladder) | 1 | 4 |

**Trade-off đã chấp nhận**: 6 tuần × 2 senior × ~30% time pair = ~36 giờ senior time "mất" cho delivery → chấp nhận vì "A-only incident" mỗi lần ~8 giờ × 3 quý ≈ 24 giờ + rủi ro tuân thủ PCI khi key owner duy nhất nghỉ.

**Mermaid — flow chương trình rotation:**

```mermaid
flowchart TD
    START[Chọn service critical: ledger, settlement] --> ROT[Pair rotation 6 tuần/lần]
    ROT --> DESIGN[Design review: junior trình bày, senior chống]
    DESIGN --> PM[Post-mortem teaching 30 phút]
    PM --> ONCALL[On-call ladder: junior + senior standby]
    ONCALL --> CHECK{Đạt KR 90 ngày?}
    CHECK -->|Có| NEXT[Lần pair tiếp theo / stretch mới]
    CHECK -->|Không| REVISE[Revisit growth plan — đổi task type]
    REVISE --> ROT
    NEXT --> METRICS[Cập nhật skills matrix + bus factor]
    METRICS --> ROT
```

### Scenario 2: E-commerce high-traffic API — mentoring qua code review có rubric

**Context**: 15 engineers, review culture có nhưng mỗi senior review "theo cảm tính" — junior không học được gì, senior phàn nàn review chậm.

**Intervention**: structured rubric 5 tiêu chí (correctness, performance, testability, observability, naming); **junior viết review trước**, senior review *bản review đó* → cả hai học.

**Measured outcome**: review latency giữ nguyên (~1 ngày), nhưng junior-authored review đúng tỷ lệ tăng từ ~40% → ~75% sau 8 tuần (số liệu mô phỏng theo rubric scoring).

**Trade-off**: friction ban đầu (review 2 lớp chậm hơn 20% trong 2 tuần đầu) → chấp nhận vì transfer depth tăng gấp đôi.

### Scenario 3: Distributed team — mentoring across timezone

**Context**: mentor ở UTC+7, mentee ở UTC-5 → cửa sổ trùng 2–3 tiếng/ngày, 1:1 trực tiếp khó.

**Intervention**: async video (Loom-style) cho design walkthroughs; 1:1 ghi lại (có consent) cho mentee xem lại; **office hours cố định** 2 buổi/tuần cho câu hỏi real-time; async check-in form hàng tuần (3 câu: win, blocker, cần gì).

**Measured outcome (mô phỏng)**: 1:1 completion rate tăng từ 60% → 95% (không còn cancel do timezone); mentee engagement (số câu hỏi chủ động/tuần) tăng.

**Trade-off**: mất tín hiệu phi ngôn ngữ trong async; bù bằng office hours + recorded walkthroughs.

---

## PART 8 — Failure Scenarios

### Lỗi thường gặp & cách xử lý

| # | Lỗi | Tín hiệu nhận diện | Cách xử lý |
|---|---|---|---|
| 1 | **Mentor làm hộ** ("just give me the answer") | Mentee hỏi tăng, tự chủ giảm; PR có "signature" của mentor | Quy tắc Socratic: mentor trả lời bằng câu hỏi trước; teach-back sau 1 tuần |
| 2 | **1:1 biến thành status update** | Agenda toàn task/roadmap, 0 câu về growth | Agenda template cố định: 1/4 status, 3/4 development; mentee sở hữu agenda |
| 3 | **Growth plan viết xong không revisited** | Plan cuối cùng update từ tháng 1; KR không ai review | Cadence contract: revisit 30/60/90 ngày; checkpoint bắt buộc (như state machine PART 3) |
| 4 | **Feedback một chiều / thiếu psychological safety** | Mentee không bao giờ nói "tôi không biết"; feedback chỉ từ trên xuống | Feedback 2 chiều ritual; mentor cũng xin feedback về mình mỗi quý |
| 5 | **Mentor burnout** | 1:1 bị cancel liên tục; mentor nhận 6+ mentee | Cap 3–5 mentee (PART 3 metrics); load được planning nhìn thấy |
| 6 | **Mentee bị "shelved" sau promote** | Mentee promote xong mất liên hệ mentor | Alumni channel; reverse mentoring cho mentor cũ |
| 7 | **Favoritism** | Chỉ 1–2 người được stretch assignment | Stretch rotation có chủ đích; skills matrix công khai |
| 8 | **Remote mentee invisible** | Mentee không xuất hiện trong discussions/design | Async check-in, recorded walkthroughs, office hours deliberate |

### Concurrency issues

- **Nhiều mentor conflicting advice**: mentee nhận 2 hướng đi trái nhau → paralysis. Fix: single growth plan owner + escalation path; pair-mentoring thống nhất trước.
- **Delivery pressure kill mentoring**: sprint hết deadline → 1:1/ pairing là thứ bị cut đầu tiên. Fix: mentoring là **capacity cố định** trong planning (10–20%, như tech debt ở bài 49), không phải "nếu còn giờ".

### Resource exhaustion

- **Mentor bandwidth**: 8 mentee × 3h = 24h/tháng → vượt khoảng 2–4h/mentee × cap 3–5. Detection: 1:1 completion rate < 80%.
- **Calendar fragmentation**: 1:1 rải rác → context switching. Fix: batch window 1 buổi/tuần.

### Data consistency

- **Skills matrix stale**: tự đánh giá 1 lần/năm, không khớp reality → promotion dispute. Fix: validate bằng dữ liệu khách quan — incident participation, on-call independence, review quality (như PART 3 validate bằng activity log).
- **Career ladder không khớp calibration**: ladder nói level 3 = "owns service", calibration promote theo thang khác → trust vỡ. Fix: ladder là single source of truth, calibration dùng đúng ladder.

### Security / HR

- **Feedback không được document** → promotion dispute không có evidence. Fix: 1:1 notes + growth plan là artifact; theo dõi append-only (giống event log Java).
- **Bias chọn mentee "giống mình"**: mentor chọn người cùng background/syles → opportunity inequity. Fix: manager phân bổ mentee, không hoàn toàn tự chọn; metrics diversity của stretch assignments.

### Cách phát hiện (telemetry)

1. **Pulse survey**: "Tôi có người giúp tôi phát triển không?" (Google re:Work-style question) — quarterly.
2. **1:1 attendance/completion rate** — từ calendar/event log.
3. **Attrition của high-potentials** — lagging indicator nặng nhất.
4. **Knowledge concentration (bus factor)** — tính bằng code như PART 3, mỗi quý.
5. **360 feedback** — phản ánh mentoring quality cả hai chiều.

---

## PART 9 — Engineering Trade-offs

### Bảng 1 — Các solution mentorship

| Solution | Advantages | Disadvantages | Complexity | Performance (tác động growth) | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **1:1 structured (GROW)** | Depth cao, personalized, phản hồi nhanh | Tốn bandwidth, khó scale | Medium | High | High (2–4h/mentee/tháng) | High-potential, senior transitions |
| **Pair programming / buddy** | Knowledge transfer trực tiếp, real-time | Scheduled overhead, một người chậm kéo cả pair | Low–Medium | High | Medium | Onboarding, junior, service handover |
| **Tech talk / guild / CoP** | Scale lớn, cost thấp | Passive learning, khó đo individual growth | Low | Medium | Low | Spread best practices, cross-team |
| **Structured code review rubric** | Both parties học, chất lượng gate | Friction ban đầu, review latency | Medium | Medium | Low | Mọi team đã có review culture |
| **Formal training / external course** | Depth chuyên môn, brand | Transfer thấp nếu không practice | Low implementation nhưng low transfer | Medium | High (tiền) | Gap cụ thể: kỹ năng mới, certification |
| **Stretch assignment + delegation ladder** | Growth nhanh nhất, autonomy | Risk production, mentee overwhelm | Medium | Very high | Medium | Mentee đã foundation vững |
| **Reverse mentoring** | Innovation, engagement 2 chiều | Senior ego, junior authority | Low | Medium | Low | New tech (AI, frontend mới), engagement |
| **Mentoring software / growth platform** | Track & measure được | Tool overhead, vanity metrics | Medium | Low unless embedded | Medium | Multi-team scale |

**Tiêu chí chọn combination**: không dùng đơn lẻ — combo phổ biến nhất theo giai đoạn mentee:

- **Onboarding (0–3 tháng)**: buddy + rubric review (cost thấp, transfer cao).
- **Building foundation (3–9 tháng)**: 1:1 GROW + pairing định kỳ.
- **Ready-for-promotion (9+ tháng)**: stretch assignment + delegation ladder (growth cao nhất, cần foundation).
- **Org scale**: thêm guild + training-the-trainer (leverage O(1) cho nhiều người).

### Bảng 2 — Anti-pattern ↔ symptom ↔ fix

| Anti-pattern | Symptom quan sát được | Fix |
|---|---|---|
| Mentor làm hộ | Mentee hỏi tăng, PR mang style mentor | Socratic questions + teach-back |
| 1:1 = status update | Agenda toàn task, 0 development | Template GROW, mentee sở hữu agenda |
| Growth plan chết | Plan không update > 30 ngày | Cadence contract 30/60/90, checkpoint bắt buộc |
| Feedback một chiều | Mentee không bao giờ phản biện | Feedback 2 chiều ritual, psychological safety |
| Mentor burnout | 1:1 cancel liên tục, 6+ mentee | Cap 3–5, rotation, load visible trong planning |
| Learned helplessness | Hỏi mọi thứ trước khi thử | Quy tắc "đã thử gì rồi?", scaffolding → fading |
| Favoritism | Stretch chỉ cho 1–2 người | Rotation có chủ đích, matrix công khai |
| Remote invisible | Mentee im lặng, feedback chậm | Async check-in, office hours, recorded walkthroughs |

---

## PART 10 — Hands-on Labs

### Lab 1 (gần production): Mentorship Framework cho team thanh toán (TypeScript)

**Problem statement**: Xây `mentorship-framework.ts` như PART 3 với data thật của team 8 engineers: skills matrix cho payment domain (ledger, settlement, PCI, idempotency, observability) — 2 người level 4, 5 người level 2, 1 người level 1.

**Requirements**:

1. Bus factor calculation theo min qua critical skills.
2. Growth plan 90 ngày với SMART KRs (validate: thiếu target/unit → throw).
3. Simulate 4 quý 1:1 cadence với event log.
4. Metrics report: knowledge distribution, promotion readiness, anti-pattern warnings.

**Starter code**:

```typescript
// lab1-starter.ts
type Level = 0 | 1 | 2 | 3 | 4;

interface SkillCell { engineerId: string; skill: string; level: Level; }
interface GrowthPlan {
  menteeId: string; objective: string;
  keyResults: { id: string; statement: string; target: number; unit: string; baseline: number }[];
  startDay: number; endDay: number;
}

const CRITICAL_SKILLS = ["ledger", "settlement", "pci", "idempotency", "observability"];

// TODO 1: implement calculateBusFactor(matrix): number
//   - với mỗi skill, đếm số engineer level >= 3 (owners)
//   - bus factor = MIN số owners qua mọi skill (không phải average!)

// TODO 2: implement createGrowthPlan(menteeId, objective, rawKRs): GrowthPlan
//   - throw NonMeasurableKeyResultError nếu KR thiếu target/unit hoặc statement không chứa số

// TODO 3: implement simulateQuarter(matrix, mentees, seed): { matrix, eventLog }
//   - seeded RNG (mulberry32) — deterministic
//   - mỗi quý: mỗi mentee nhận activities (code review, pairing, design discussion, stretch, on-call)

// TODO 4: implement report(before, after): in bus factor, distribution, promotion readiness, warnings
```

**Tasks**:

1. Tính bus factor hiện tại của data mẫu (kết quả: **1**).
2. Viết growth plan cho mentee "payment-lagging" (level thấp nhất) với ≥3 KR đo được.
3. Mô phỏng 2 quarter, in report so sánh before/after.
4. Thêm assertion: bus factor sau ≥ bus factor trước.

**Expected behavior**: bus factor tăng; ≥1 mentee ready-for-promotion; cảnh báo nếu mentee không có stretch assignment.

**Test cases**:

| Case | Input | Expected |
|---|---|---|
| Bus factor 1 owner | 1 skill chỉ 1 người level 3 | `1` |
| KR thiếu target | `{statement: "cải thiện", baseline: 0}` | throw `NonMeasurableKeyResultError` |
| KR không có số | `{statement: "tốt hơn", target: 3, unit: "x"}` | throw (statement không chứa `\d`) |
| Deterministic | run 2 lần seed=42 | output giống hệt |
| No stretch | mentee không có stretch_assignment | có warning anti-pattern |

**Hints**: dùng `Map<skill, Set<engineerId>>` cho owners; `mulberry32` cho seeded random (xem PART 3); promotion readiness = ≥2 skill level ≥3 VÀ có stretch.

**Acceptance criteria**:

- [ ] Mọi metrics in ra, có before/after diff.
- [ ] Không hardcode kết quả — tính từ matrix.
- [ ] KR không đo được bị chặn lúc tạo plan.
- [ ] Run 2 lần → output identical.
- [ ] ≥5 test cases pass.

**Extension**: tích hợp async check-in (Slack-style: 3 câu win/blocker/cần gì) thành event log; export growth plan ra JSON cho HR.

---

### Lab 2 (gần production): Mentorship Review Service (Java 17)

**Problem statement**: State machine cho lifecycle mentorship relationship như service production-grade — mô hình hóa chính quan hệ mentor-mentee trong hệ thống thật.

**Requirements**:

1. Sealed interface `MentorshipEvent`: `SessionCompleted`, `SkillAssessed`, `StretchAssigned`, `CheckpointDue`, `CheckpointPassed`, `Graduated`, `AtRiskFlagged`, `Escalated`.
2. Record types cho mọi event; transition validation tập trung.
3. **Không được** `AT_RISK → GRADUATED` trực tiếp.
4. Event log append-only; `SessionCompleted` idempotent theo sessionId.
5. Metrics projection: completion rate, time-to-graduation (số events).

**Starter code**:

```java
// lab2-starter.java
sealed interface MentorshipEvent {
    record SessionCompleted(String sessionId) implements MentorshipEvent {}
    record SkillAssessed(String skill, int level) implements MentorshipEvent {}
    record StretchAssigned(String assignmentId) implements MentorshipEvent {}
    record CheckpointDue() implements MentorshipEvent {}
    record CheckpointPassed() implements MentorshipEvent {}
    record Graduated() implements MentorshipEvent {}
    record AtRiskFlagged(String reason) implements MentorshipEvent {}
    record Escalated(String to, String reason) implements MentorshipEvent {}
}

enum State { PLANNING, ACTIVE, CHECKPOINT, GRADUATED, AT_RISK }

final class IllegalTransitionException extends RuntimeException {
    IllegalTransitionException(String m) { super(m); }
}

public final class MentorshipReviewService {
    private State state = State.PLANNING;
    private final List<MentorshipEvent> log = new ArrayList<>();

    // TODO 1: implement handle(event): validate trước, append sau
    // TODO 2: implement nextState(current, event) — bảng transition tập trung
    //   - AT_RISK → GRADUATED: throw IllegalTransitionException
    //   - AT_RISK → CHECKPOINT (qua CheckpointPassed) → ACTIVE → GRADUATED
    //   - SessionCompleted từ PLANNING → ACTIVE; idempotent theo sessionId
    // TODO 3: implement project(): { sessionsCompleted, graduated, eventsLogged }
    // TODO 4: unit tests cho legal/illegal transitions
}
```

**Tasks**:

1. Implement transition table (xem PART 3 Code 2 để tham chiếu đầy đủ).
2. Unit tests cho legal/illegal transitions.
3. Projection report.

**Expected behavior**: reject transition sai với domain exception; projection in ra promotion readiness.

**Test cases**:

| Case | Sequence | Expected |
|---|---|---|
| Happy path | Session→Stretch→CheckpointDue→CheckpointPassed→Session→Graduated | state=`GRADUATED` |
| AT_RISK blocked | Session→AtRisk→**Graduated** | throw, state vẫn `AT_RISK` |
| Recovery | Session→AtRisk→CheckpointPassed→Graduated | state=`GRADUATED` |
| Duplicate session | Session(s1) ×2 | log size = 1 |
| Graduated từ PLANNING | Graduated ngay | throw |

**Acceptance criteria**:

- [ ] ≥90% branch coverage test (mọi nhánh transition table).
- [ ] Records immutable; event log chỉ append.
- [ ] AT_RISK không bao giờ vào GRADUATED mà không qua CHECKPOINT.
- [ ] `javac --release 17` compile sạch.

**Extension**: audit trail timestamped + export JSON cho HR review; projection thêm "time-to-graduation events".

---

### Lab 3 (design, ngắn): Mentorship Program cho 30-person org

**Problem statement**: Thiết kế program toàn org: pairing policy, career ladder mapping, metrics dashboard, failure playbook.

**Deliverable** (1 trang design doc):

1. **Mermaid architecture**: inputs → loops → outputs (tham khảo Diagram 1 PART 6, nhưng customize cho 30 người).
2. **Trade-off table**: chọn giữa 1:1 vs guild vs hybrid — với tỷ lệ mentee:mentor justified (ví dụ: 30 người, 4 senior mentors × 3 mentee = 12 slots trực tiếp, 18 còn lại nhận guild + rubric).
3. **Metrics plan**: bus factor target (≥3 cho top 5 service), 1:1 completion ≥90%, promotion rate, pulse question.
4. **Failure playbook**: burnout, plateau, attrition — mỗi failure 1 detection signal + 1 fix.

**Acceptance criteria**:

- [ ] Bus factor target cụ thể theo service.
- [ ] Mentee:mentor ratio được justify bằng bandwidth model (2–4h/mentee/tháng).
- [ ] Measurement plan cụ thể: data source, tần suất, owner.
- [ ] Trade-off table nêu rõ khi nào chọn hybrid thay vì 1:1 thuần.

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

- **Nhận feedback và cho feedback** — kỹ năng nền, không optional. Feedback cụ thể theo hành vi ("PR này thiếu test cho nhánh X" ≠ "code chưa tốt").
- **Chủ động 1:1 với mentee** — không đợi chương trình formal; 30 phút/2 tuần đã tạo khác biệt.
- **Viết onboarding doc** — biến procedural knowledge thành artifact (giảm gánh nặng cho chính mình).
- **Review code có teaching intent** — mỗi review 1 câu "tại sao" không chỉ "đổi thành Y".

### Staff cần sâu hơn gì

- **Thiết kế mentorship system cho nhiều team** — từ 1:1 cá nhân sang cadence, rubric, ladder mapping có chủ đích (như PART 5 architecture 3 lớp).
- **Mentor các senior khác** — mentoring người đã giỏi cần depth khác: hỏi sâu hơn về trade-off, không hỏi về syntax.
- **Dùng data thuyết phục leadership đầu tư**: attrition, bus factor, promotion rate, 1:1 completion — không phải "team cần mentorship" chung chung.
- **Cross-team knowledge distribution** — nhìn skills matrix toàn org, tìm bottleneck chéo team (skill X chỉ có 1 người ở cả 2 team cùng cần).

### Principal quan tâm chiến lược gì

- **Mentorship như risk management**: bus factor và key-person risk là risk register items — mentorship là mitigation.
- **Pipeline leadership 3–5 năm**: hôm nay mentee level 2, 3 năm nữa ai là staff? Program là pipeline, không phải activity rời rạc.
- **Tổ chức guild/ladder sao cho growth tuyến tính** — ladder rõ ràng + calibration công bằng = growth dự đoán được.
- **Văn hóa feedback xuyên org** — psychological safety phải là org property, không phải thuộc tính từng manager.
- **Link mentorship tới business outcome**: incident rate, velocity, hiring (employer brand từ chương trình phát triển).

### Case study: quyết định đa-team — mentoring bandwidth cho 3 team

**Scenario** (mô phỏng, số liệu minh hoạ): tổ chức fintech ~120 kỹ sư, 3 team cùng org thanh toán:

| Team | Quy mô | Trạng thái khi quyết định |
|---|---|---|
| **Payments-Core** | 8 eng | Cam kết feature settlement Q4 với khách hàng lớn; An (Staff, ledger level 4) là tech lead kiêm mentor chính |
| **Risk-Fraud** | 6 eng | Mất senior thứ 2 → **bus factor = 1** ở fraud rules; release Q4 bị đe doạ |
| **Platform-Infra** | 7 eng | RFC di trú Kubernetes (Horizon 2 theo Lesson 46) cần review trong 5 ngày làm việc |

**Xung đột ưu tiên**: bandwidth mentoring là zero-sum. An có ~6h/tuần; ba yêu cầu đến cùng lúc — (a) fraud cần pairing ngay để hạ bus factor, (b) K8s RFC có deadline review, (c) settlement cần deep work không gián đoạn. Song song, HR yêu cầu calibration promotion cho 21 người trong 6 tuần (cần rubric + manager time). Không team nào sai — đây là *capacity conflict*, đúng loại vấn đề Lesson 46 buộc phải đưa vào capacity model thay vì hy vọng "cố thêm chút nữa".

**Cách resolve** — dùng khung 5 bước ở cuối PART này:

1. **Frame (24h)**: viết decision doc 1 trang — chỉ nêu ràng buộc thật (6h/tuần, 3 deadline thật), chưa nêu solution.
2. **Options (≥2, bắt buộc có "không làm gì")**: **A** An chia 3 ways (mặc định, dự báo fail cả 3); **B** training-the-trainer — 2 senior Payments + Platform thành fraud co-mentors, An giữ 4h/tuần × 6 tuần rồi bàn giao; **C** thuê contractor 3 tháng (~$45K); **D** hoãn mentoring fraud 6 tuần — phương án "im lặng" vẫn là một option và phải được priced.
3. **Evaluate bằng tiền + rủi ro**: D → nguy cơ mất thêm 1 senior fraud (EV ≈ 0.4 × $210K ≈ $84K, xem phân tích tài chính bên dưới); C → $45K + onboarding contractor; B → ~$7.5K person-hours, reversibility cao (dừng được sau 2 tuần nếu không chạy được).
4. **Decide (1 approver duy nhất)**: chọn **B**, cộng RFC async cho K8s — An review trong 5 ngày làm việc, không họp (RFC checklist bên dưới). Mentoring hours được ghi thành dòng capacity riêng trong plan Q4 (Lesson 46: capacity là cam kết, không phải ước mơ).
5. **Record & follow-up**: decision record (ai / quyết gì / khi nào) + checkpoint 30/60/90 ngày (cadence PART 3).

**Kết quả (mô phỏng, 90 ngày)**:

- Fraud bus factor **1 → 2**: 2 co-mentors lên level ≥3 fraud rules qua pairing + rubric — đúng cơ chế training-the-trainer ở mục "Ảnh hưởng đa-team".
- Settlement ship đúng deadline — An giữ được 4 ngày/tuần deep work (không phải "cố chia thời gian tốt hơn": ranh giới được contract hoá trong capacity plan).
- K8s RFC approved qua async review, 0 meeting blocking; calibration promotion xong đúng 6 tuần với matrix 3 team.
- Không thêm attrition ở fraud team. **Anti-pattern đã tránh**: "hero mentoring" — 1 người gánh cả 3 team (failure mode #4 của PART 8, chính là bus factor người = 1 ở dạng mentor).

### Phân tích tài chính: TCO, ROI, sensitivity

Lesson 47 đã dựng khung TCO 3 năm (break-even năm 2–3, heuristic Core → Build / Commodity → Buy); Lesson 49 đã dựng công thức lãi nợ `ROI ≈ (interest × blastRadius) / principal`. Principal áp dụng đúng hai khung đó cho "nợ con người" — mentorship là cách trả nợ này:

```bash
# interest của "nợ con người" (Lesson 50) ≈ lãi kép (Lesson 49)
peopleDebtInterest ≈ busFactorRisk × attritionRate × backfillCost
# busFactorRisk = 1 khi critical skill chỉ có 1 owner (đo bằng code PART 3)
# backfillCost ≈ 1.5 × annual loaded salary (recruiting + ramp + lost velocity)
# → trả nợ = đầu tư mentorship để hạ busFactorRisk và attritionRate
```

**TCO 6 tháng cho 21 người (3 team, case study trên)** — person-hours quy đổi theo loaded cost $85/h (số liệu minh hoạ):

| Phương án | Tiền trực tiếp | Person-hours (capacity) | TCO 6 tháng | Ghi chú |
|---|---|---|---|---|
| **Lean — build internal**: spreadsheet matrix + ritual 1:1 + guild | $0 | ~340h (1:1 144h + guild 135h + rubric/matrix 60h) | ≈ $29K | Đúng lựa chọn dưới 50 eng — Lesson 47: commodity → buy, nhưng ở 21 eng spreadsheet đã đủ |
| **Full — buy + coach**: platform license + external coach 2 ngày | $18K license + $12K coach | ~220h | ≈ $49K | Đáng khi >50 eng multi-org; nếu không, tool overhead > value (PART 9 Bảng 1) |

**ROI** — giả định: một senior backfill = 1.5 × $140K loaded = **$210K** (recruiting + ramp 6 tháng + lost velocity). Program 6 tháng làm giảm xác suất mất thêm 1 senior (Δp) — sensitivity:

| Δp (xác suất attrition tránh được) | EV tiết kiệm = Δp × $210K | ROI lean ($29K) | ROI full ($49K) |
|---|---|---|---|
| 5% | $10.5K | 0.36× | 0.21× |
| 15% | $31.5K | 1.09× | 0.64× |
| 25% | $52.5K | 1.81× | 1.07× |

**Break-even**: lean cần Δp ≥ 13.8% ($29K / $210K), full cần Δp ≥ 23.3%. Chưa tính giá trị hạ bus factor (một incident P1 fraud ≈ $40K, mô phỏng) — tính thêm thì break-even thấp hơn nữa. Ngược lại, **không làm gì** (Option D case study): EV mất = 0.4 × $210K ≈ $84K — đắt hơn mọi option đang có trên bàn. Kết luận: câu hỏi không phải "có nên làm mentorship không" mà là "chọn phương án nào, ở ngưỡng break-even nào" — đúng bài Lesson 47 đã dạy với build-vs-buy.

**Sensitivity — 3 biến số phải check trước khi chốt**:

- **Loaded cost $85/h ± 30%**: ROI lean đổi trong khoảng 1.4–2.6× ở Δp = 25% — quyết định không nhạy với biến số này, đừng dùng nó làm cái cớ trì hoãn.
- **Mentor release time thực tế**: nếu managers chỉ release 50% hours đã hứa, TCO capacity tăng ~2× → break-even lean nhảy lên Δp ≈ 28%. Đây mới là rủi ro số 1 — mitigation là contract capacity (case study bước 4), không phải cắt giảm program.
- **Tool build-vs-buy (Lesson 47)**: ở 21 eng, spreadsheet $0 thắng cả hai; build internal tool (~3 eng-weeks + 0.5 ngày/tháng maintenance) chỉ hòa vốn nếu dùng ≥3 năm. Mentorship platform là commodity → heuristic *Commodity → Buy* đúng khi org > 50 eng; đường "build cắt buy ở năm 2–3" giải thích tại sao chưa build sớm.

### Template: design doc 1 trang (proposal cho leadership)

Bullet chung chung không thuyết phục ai — PART 12 câu 11 chấm đúng format này. Mỗi mục có giới hạn, tổng đúng 1 trang:

```markdown
# <Tên proposal> — Design doc 1 trang
## 1. Problem (≤ 80 từ)
   Số liệu baseline, không tính từ kiểu "team cần".
   VD: "Bus factor fraud = 1; senior #2 nghỉ 12/3; 2 release blocked."
## 2. Goals / Non-goals (3 dòng)
   Mỗi goal = 1 metric + 1 mốc thời gian. Non-goal ngăn scope creep.
## 3. Design (≤ 15 dòng)
   Cơ chế: cadence, roles, artifacts. Thứ tự: problem → mechanism → expected effect.
## 4. Success metrics (≤ 3)
   baseline → target, đo được bằng code (PART 3):
   VD: "bus factor fraud 1 → 2 trong 90 ngày".
## 5. Cost & capacity (1 bảng)
   person-hours + tiền; capacity lấy từ dòng nào trong roadmap (Lesson 46).
## 6. Risks (≤ 3)
   risk ↔ mitigation ↔ owner.
   VD: mentor burnout → cap 3–5 mentee (PART 3 metrics).
## 7. Decision needed + deadline
   Đúng 1 câu leadership phải trả lời + ngày.
   VD: "Approve 340h capacity Q4 trước 15/4?"
```

### Checklist RFC cho quyết định đa-team

Cho mọi quyết định đụng ≥2 team (resource conflict, kiến trúc chung, mentorship/ladder policy). RFC async, có deadline, có 1 approver duy nhất:

- **☐ Context**: vấn đề + ràng buộc thật (deadline, capacity, budget) — không nêu solution trong context.
- **☐ ≥2 options**, mỗi option ghi cost + reversibility (dừng/đảo ngược được không, tốn bao nhiêu).
- **☐ Decision criteria chốt TRƯỚC KHI chấm options** — chấm xong mới chốt criteria = rationalize quyết định có sẵn.
- **☐ Financial impact**: TCO 3 năm theo Lesson 47, hoặc person-hours 6 tháng như bảng trên.
- **☐ Affected teams**: liệt kê đủ + 1 representative mỗi team (Payments, Risk, Platform trong case study).
- **☐ Review window 5 ngày làm việc, async** — hết hạn = silence is consent; ai phản đối mà không viết = không có phản đối.
- **☐ Approver duy nhất** — không committee (committee = không ai quyết).
- **☐ Decision record**: who / what / when, kèm ngày revisit.
- **☐ Follow-up metric** + mốc 30/60/90 để kiểm chứng quyết định đúng (cadence PART 3).

### Khung quyết định 5 bước (decision framework)

Áp dụng khi quyết định đụng ≥2 team, có ràng buộc capacity, và sai thì đắt — như case study ở đầu PART. Timebox mỗi bước: vượt timebox nghĩa là đang phân tích để trì hoãn:

| Bước | Câu hỏi bắt buộc | Artifact | Timebox |
|---|---|---|---|
| **1. Frame** | Vấn đề thật là gì? Ràng buộc thật (deadline, capacity, budget)? | 1 câu problem statement + số liệu baseline | 24h |
| **2. Options** | Có ≥2 phương án thật sự khác nhau không — kể cả "không làm gì"? | Design doc 1 trang (template trên) | 48h |
| **3. Evaluate** | Mỗi option tốn bao nhiêu (TCO/ROI), đảo ngược được không, rủi ro lớn nhất? | Bảng so sánh — Lesson 47 TCO + Lesson 49 interest | 48h |
| **4. Decide** | Approver duy nhất là ai? Có dissent nào sau review window không? | Decision record (ai / quyết gì / khi nào) | 1 ngày sau RFC window |
| **5. Record & follow-up** | Metric nào chứng minh quyết định đúng? Khi nào revisit nếu sai? | Decision record + checkpoint 30/60/90 | 30/60/90 ngày |

> **Nguyên tắc Principal**: quyết định tệ nhất không phải quyết định sai — là quyết định không được ghi lại, không có metric follow-up, nên không ai học được gì khi nó sai. Ghi lại quyết định + ngày revisit biến mọi sai lầm thành lãi kép *ngược*: tổ chức tích luỹ kinh nghiệm thay vì tích luỹ nợ (Lesson 49).

### Quyết định kiến trúc con người

| Quyết định | Cân nhắc |
|---|---|
| Chọn model mentorship nào cho giai đoạn nào | Startup pre-PMF: buddy + informal; scale 50+: cần ladder + rubric; enterprise: guild + platform |
| Khi nào standardize vs để tự nhiên | Standardize (ladder, rubric) tạo **fairness** nhưng rigid; flexibility tạo engagement nhưng bias — hybrid: standardize khung, flexible execution |
| Mentorship của manager vs IC track | Manager mentee về people decisions; IC mentee về technical depth — gộp vào 1:1 thường tạo conflict of interest (feedback về performance lẫn growth trộn lẫn) |
| Mua hay xây tool mentorship | Apply Lesson 47: commodity → buy; ở <50 eng spreadsheet $0 đã đủ, build internal chỉ hòa vốn nếu dùng ≥3 năm (break-even năm 2–3) — xem sensitivity ở trên |

### Ảnh hưởng đa-team

Mentorship program thành **"platform"**: leverage qua training-the-trainer — Staff train senior cách mentor, senior chạy cho team mình. Program tốt nhất là program không cần bạn hiện diện để nó vẫn chạy (giống good architecture: owner có thể thay thế).

### Org governance metrics — Principal đo sức khỏe mentorship toàn org

Principal không review từng mentee — Principal review *sức khỏe program* toàn org theo 5 chỉ số hàng quý. Mỗi chỉ số bắt buộc có cách đo, ngưỡng và hành động: không có ngưỡng thì metric chỉ là dashboard trang trí (đúng bài Lesson 49 đã dạy với debt portfolio).

| Metric | Cách đo | Ngưỡng khỏe mạnh | Ngưỡng cảnh báo | Hành động khi vượt ngưỡng |
|---|---|---|---|---|
| **Bus factor critical skills** | `min owners ≥ 3` qua skills matrix toàn org (code PART 3) | ≥2 với mọi skill critical; ≥3 với top 5 service | bất kỳ skill critical nào = 1 | mở pairing plan cho skill đó trong quý sau; skill = 1 phải vào risk register với owner + ngày revisit — đúng bullet "mentorship là risk management" ở đầu PART |
| **Mentor load** | max mentee/mentor + giờ mentor thực tế/tuần | 3–5 mentee, 2–4h/mentee/tháng | >6 mentee hoặc >8h/tuần | cap cứng, chuyển bớt mentee, training-the-trainer — đúng Option B của case study ở trên |
| **1:1 completion** | % 1:1 hoàn thành ÷ plan 2 tuần (dữ liệu calendar) | ≥90% | <75% | <75% nghĩa là release time không thật → contract capacity lại (sensitivity biến số 2 trong phân tích tài chính), **không** cắt program |
| **Promotion velocity** | % mentee tăng level trong 12 tháng, so với baseline trước program | ≥ baseline +10pp | calibration lệch >15% giữa mentee và non-mentee | review rubric + calibration matrix 3 team — fairness phải là ladder property, không phải cảm tính từng manager |
| **Regretted attrition (mentee)** | % mentee nghỉ việc trong 12 tháng, so với tỷ lệ toàn org | ≤ tỷ lệ org | > org +5pp | exit interview 100%; kiểm tra psychological safety + mentor mismatch trước khi quy kết "thiếu thăng tiến" |

Data source của cả 5 chỉ số đều đã tồn tại (skills matrix, calendar, git, HRIS) — **TCO marginal ≈ $0**, khác hẳn license $18K trong bảng TCO phía trên: governance đo lường là việc rẻ nhất trong PART này, và là việc hay bị bỏ qua nhất.

**Cadence governance** — ai họp gì, bao lâu, ra artifact gì:

- **Hàng tháng** — mentor sync 30 phút: load, blocker, mentee plateau (detection signal của failure mode PART 8).
- **Hàng quý** — org health review: Principal + HRBP + các engineering manager chấm dashboard 5 chỉ số; escalate khi **≥2 chỉ số** ở ngưỡng cảnh báo.
- **2 lần/năm** — calibration promotion với matrix 3 team (case study bước 4 đã chạy đúng lịch này).
- **Hàng năm** — refresh ladder/rubric + recalibrate bandwidth model (2–4h/mentee/tháng) theo dữ liệu năm trước.

Mọi quyết định vượt ngưỡng đi qua RFC checklist + decision framework 5 bước ở trên — governance không phải thêm meeting, mà là *lặp lại đúng nhịp, với artifact đúng và 1 approver*.

> **Tại sao đúng 5 chỉ số**: mỗi cái cover một góc không thay thế được — *rủi ro kiến thức* (bus factor: chính là lý do program tồn tại), *bền vững người gánh* (mentor load: burnout là failure mode #4 PART 8), *kỷ luật thực thi* (1:1 completion: ritual không chạy = program chỉ tồn tại trên slide), *công bằng outcome* (promotion velocity: ladder sai thì program tạo bias), *giữ người* (attrition: con số leadership thật sự đọc). Thêm metric nữa = vanity metric + team gaming; ít hơn = trống một góc — mà case study trên đã cho thấy một góc trống đắt đến mức nào ($84K option "không làm gì").

---

## PART 12 — Knowledge Assessment

> **Không hiện đáp án** — tự chấm bằng cách quay lại PART tương ứng.

### 5 câu hiểu biết

1. Phân biệt **explicit / procedural / tacit knowledge**. Tại sao mentorship tập trung vào tacit? Cho ví dụ tacit knowledge trong payment domain.

   - a) Tacit = kiến thức viết trong docs, mentorship chỉ cần đọc docs là đủ
   - b) Tacit = judgment/instinct, không truyền được bằng tài liệu → cần tương tác trực tiếp
   - c) Cả 3 loại truyền được bằng course, mentorship là optional
   - d) Procedural là loại quan trọng nhất, tacit không cần mentorship

2. Giải thích **bus factor** và cách mentorship thay đổi nó. Trong skills matrix PART 3, tại sao bus factor trước = 1 dù team có 2 người level 4 ở ledger?

   - a) Bus factor = số dòng code, mentorship tăng số dòng
   - b) Bus factor = số người phải nghỉ việc để project đình trệ; bottleneck là skill có ít owner nhất (idempotency chỉ 1 người ≥3)
   - c) Bus factor = số mentee, = 1 vì chỉ 1 mentee
   - d) Bus factor = average level, mentorship tăng average

3. Mô tả vòng **GROW** trong 1:1 và tại sao nó khác status update.

   - a) GROW = Goal, Report, Overview, Work — để quản lý task nhanh hơn
   - b) GROW = Goal, Reality, Options, Will — tập trung development của mentee (goal, reflection, commitment); status update tập trung task progress
   - c) GROW = phương pháp ước tính thời gian phát triển
   - d) Không khác — GROW chỉ là cách viết agenda đẹp hơn

4. Nêu **4 anti-pattern mentorship** và triệu chứng nhận diện từng cái.

   - a) Chỉ cần kể tên anti-pattern, không cần triệu chứng
   - b) Mỗi anti-pattern kèm ≥1 tín hiệu quan sát được (vd: 1:1 thành status update → agenda toàn task, 0 development)
   - c) Anti-pattern chỉ xuất hiện khi mentee nghỉ việc
   - d) Anti-pattern = lỗi của mentee, không có triệu chứng sớm

5. Giải thích **70-20-10** và implications cho design program mentorship.

   - a) 70% course, 20% đọc sách, 10% thực hành
   - b) 70% on-the-job, 20% social (người khác), 10% formal → budget 100% cho course chỉ chạm 10% nguồn học; phải maximize stretch + pairing
   - c) 70% thời gian mentor, 20% mentee, 10% manager
   - d) Tỷ lệ ngân sách hiring/training/retention

### 3 câu phân tích tình huống

6. **Mentee plateau 2 quý liên tiếp** — phân tích nguyên nhân (task, feedback, psychological safety, mismatch) và đề xuất plan can thiệp cụ thể với milestone đo được.

7. **Mentor burnout sau khi nhận 8 mentee** — đề xuất redesign dựa trên bandwidth model (2–4h/mentee/tháng, cap 3–5) và các metrics cần theo dõi để sớm phát hiện lần sau.

8. **Team có skills matrix đẹp nhưng bus factor vẫn = 1** — phân tích tại sao (matrix sai, knowledge không thực sự transfer, ownership concentration) và cách validate bằng dữ liệu khách quan.

### 2 bài thiết kế hệ thống

9. **Thiết kế mentorship program cho team 20 người với 3 service critical, budget 10% time** — kèm metrics, cadence, risk playbook.

10. **Thiết kế hệ thống đo lường mentorship effectiveness cho 100 engineers, tránh vanity metrics** — data model, collection method, dashboards; giải thích tại sao mỗi metric không phải vanity.

### 1 bài tổng hợp

11. **Proposal 1 trang cho leadership**: triển khai mentorship program 6 tháng cho payment org — business case, design, budget, metrics, risks. (Rubric chấm dựa trên PART 9 trade-off + PART 11: đúng template design doc 1 trang, có TCO/ROI sensitivity, và decision framework 5 bước.)

---

## PART 13 — Flashcards

**Flashcard 1**
- **Q**: Mentorship debt là gì?
- **A**: Khoảng trống kiến thức tích lũy khi knowledge không được truyền — dạng *technical debt của con người*. Trả bằng pairing, teach-back, growth plan — như PART 3 đã mô hình hoá.

**Flashcard 2**
- **Q**: Bus factor? Mentorship ảnh hưởng thế nào?
- **A**: Số người phải nghỉ việc trước khi project bị đình trệ (theo skill bottleneck). Mentorship tăng nó bằng cách nâng level của nhiều người qua critical skills — đo bằng `min |owners|` qua mọi skill critical (PART 3).

**Flashcard 3**
- **Q**: Khác biệt 1:1 GROW và status update?
- **A**: GROW (Goal, Reality, Options, Will) tập trung development của mentee — goal, reflection, commitment; status update tập trung task progress. GROW có pre-work (mentee sở hữu agenda) và commitments có deadline.

**Flashcard 4**
- **Q**: Anti-pattern "mentee dependency" và fix?
- **A**: Mentor trả lời mọi câu hỏi → mentee không develop judgment. Fix: Socratic questions (trả lời bằng câu hỏi) + teach-back (mentee trình bày lại cho team).

**Flashcard 5**
- **Q**: Cadence tối ưu 1:1? Số mentee?
- **A**: 30–60 phút, 1–2 tuần/lần; mentor tối đa **3–5 mentee** (mỗi mentee 2–4h/tháng attention). Trên 5 → 1:1 completion rate giảm (burnout signal).

**Flashcard 6**
- **Q**: Tại sao skills matrix không đủ để quyết định promotion?
- **A**: Nó đo *claimed/self-assessed* level, không đo knowledge distribution thực tế. Validate bằng dữ liệu khách quan: incident handling, on-call independence, review quality, rotation history.

**Flashcard 7**
- **Q**: Khi nào reverse mentoring?
- **A**: Khi domain mới (AI, frontend framework mới) mà junior có expertise hơn senior; tạo engagement 2 chiều. Điều kiện: psychological safety đủ để senior nói "tôi không biết" trước junior.

**Flashcard 8**
- **Q**: Failure chính của mentoring remote và fix?
- **A**: Mentee *invisible* (không hallway talk) + feedback chậm → fix: async check-in hàng tuần (3 câu), recorded design walkthroughs, deliberate office hours cố định.

---

## PART 14 — Summary & Completion Criteria

### Core concepts recap

1. **Mentorship = redundancy cho knowledge** — chống single point of failure trong kiến thức tổ chức, tương tự replication trong distributed system.
2. **3 lớp knowledge**: explicit / procedural / **tacit** — mentorship nhắm lớp tacit, truyền qua observation + feedback + practice.
3. **GROW 1:1**: Goal → Reality → Options → Will; mentee sở hữu agenda; khác status update ở focus development.
4. **Growth plan 90 ngày SMART**: KR thiếu target/unit bị chặn lúc viết (như code PART 3 throw exception); revisit 30/60/90.
5. **Bus factor & skills matrix**: đo theo `min owners` qua critical skills; validate bằng incident/onboarding data.
6. **70-20-10**: maximize on-the-job (stretch) + social (pairing), formal chỉ 10%.
7. **Anti-patterns & burnout management**: cap 3–5 mentee, delivery capacity được bảo vệ như tech debt budget.
8. **Senior → Staff → Principal ladder of mentorship responsibility**: Senior *thực hành* → Staff *thiết kế hệ thống* → Principal *đầu tư chiến lược & risk management*.

### Takeaways

- Mentorship là **kỹ năng kỹ thuật có thể thiết kế, đo lường** — không phải "soft skill mơ hồ". Bạn vừa chạy được framework tính bus factor và detect anti-pattern bằng code.
- Mentorship là **risk management cho tổ chức**: bus factor ↑ = key-person risk ↓ = MTTR ↓ khi có sự cố.
- **Skill debt ↔ tech debt** (bài 49 ↔ bài 50): nợ code được trả bằng kỹ năng đội; mentorship là cơ chế hạ skill debt.

### Checklist tự đánh giá (học viên)

- [ ] Tôi mô hình hoá được mentorship framework chạy được (bus factor, skills matrix, growth plan SMART).
- [ ] Tôi thiết kế được growth plan SMART với KR đo được và biết chặn KR không đo được ngay lúc viết.
- [ ] Tôi nhận diện được ≥4 anti-pattern mentorship kèm tín hiệu quan sát được.
- [ ] Tôi giải thích được trade-off giữa 8 model mentorship và biết chọn combination theo giai đoạn mentee.
- [ ] Tôi viết được proposal mentorship program cho leadership (business case + metrics + budget + risks).
- [ ] Tôi phân cấp được trách nhiệm Senior/Staff/Principal trong phát triển con người.

### Completion Checklist toàn Stage 7 (bài 46–50 — Leadership & People Systems)

> **Bài cuối chương.** Tổng hợp năng lực tích luỹ qua Stage 7:

**Theme 1 — Leadership & ra quyết định kỹ thuật** (các bài đầu Stage 7)
- [ ] Ra quyết định kỹ thuật bằng framework có tiêu chí, không bằng cảm tính.
- [ ] Truyền đạt quyết định tới stakeholder bằng ngôn ngữ business (như argument tech debt bằng cost of delay — bài 49).

**Theme 2 — Build vs Buy & Technology Adoption** (Lesson 47, 48)
- [ ] Phân tích build/buy/partner với trade-off rõ ràng.
- [ ] Đánh giá công nghệ mới bằng framework (hype cycle, radar) + PoC/Pilot có measurable criteria.
- [ ] Nhận biết adoption sai tạo technical debt mới và ghi vào debt register.

**Theme 3 — Technical Debt Management** (Lesson 49)
- [ ] Phân loại debt theo Fowler quadrant, đo bằng metric (churn, complexity, CFR).
- [ ] Refactoring an toàn bằng characterization test; prioritise `interest × blastRadius / principal`.
- [ ] Argument trả nợ với stakeholder bằng kinh tế.

**Theme 4 — Mentorship & Team Growth** (Lesson 50 — bài này)
- [ ] Thiết kế mentorship system 3 lớp (org/team/individual), chạy được framework đo bus factor.
- [ ] Chạy 1:1 theo GROW; viết growth plan SMART; nhận diện anti-pattern.
- [ ] Phân cấp Senior/Staff/Principal trong phát triển con người.

**Transition — Applied Capstone 30 ngày (gợi ý)**: Áp dụng toàn bộ mentorship + debt management vào dự án thật:

1. **Tuần 1**: Tính bus factor của domain quan trọng nhất bạn đang sở hữu (dùng code PART 3); viết skills matrix cho team.
2. **Tuần 2**: Chọn 1 mentee, viết growth plan 90 ngày SMART; bắt đầu 1:1 GROW 2 tuần/lần.
3. **Tuần 3**: Kết hợp bài 49 — chọn 1 tech debt có "interest cao" và dùng mentee làm stretch assignment để trả nợ (cả code lẫn skill cùng tăng).
4. **Tuần 4**: Đo lại bus factor + viết half-page retro: cái gì hoạt động, anti-pattern nào bạn đã suýt rơi vào.

### Nguồn tham khảo

- **Caldwell & Hayes (2017), "The Five-Minute Mentor"** — MIT Sloan Management Review: mentorship hiệu quả không cần hours dài; micro-mentoring có cấu trúc. *(Ghi chú: trích dẫn phổ biến trong literature về mentoring ngắn gọn; kiểm chứng lại venue trước khi dùng trong bài viết formal.)*
- **Google re:Work — Mentoring guide** (rework.withgoogle.com): framework mentoring tại Google, bao gồm structured mentoring programs và pulse questions đo nhận hỗ trợ phát triển.
- **Rachleff et al. (2013), "The Work of Mentorship", Stanford Graduate School of Business**: mô hình mentorship dựa trên research của Stanford GSB.
- **Allen & Eby (eds.) (2008), *The Handbook of Mentoring*** (SAGE): handbook đa ngành về mentoring — basis cho các khái niệm lifecycle và outcome.
- **McCall, Lombardo & Morrison (1980s), Center for Creative Leadership** — gốc nghiên cứu của mô hình **70-20-10**.
- **Collins, Brown & Newman (1989), "Cognitive Apprenticeship"** (in *Teaching the Subjects*, ed. Resnick): modeling → coaching → scaffolding → fading.
- **Sweller (1988), Cognitive Load Theory**: basis cho phần cognitive load của mentee.
- **StaffEng.com** và các blog engineering management phổ biến (InfoQ engineering management articles, Scrum.org practices): kinh nghiệm vận hành mentorship program ở cấp Staff/Principal.
- **Martin Fowler, *Refactoring*, 2nd ed. & Mike Feathers, *Working Effectively with Legacy Code*** (bài 49) — kỹ thuật refactoring làm *giáo cụ* mentorship.

> **Lưu ý nguồn**: các số liệu "trước/sau" trong bài (MTTR, bus factor, review accuracy…) là **ví dụ mô phỏng cho bài học**, không phải số liệu công bố. Benchmark DORA được tham chiếu ở bài 49. Các citation academic ở trên là nguồn thật, nhưng nên kiểm tra trích dẫn đầy đủ (trang/số liệu cụ thể) trước khi dùng trong tài liệu formal.

---

**End of Lesson 50 — End of Stage 7 (Leadership & People Systems)**
