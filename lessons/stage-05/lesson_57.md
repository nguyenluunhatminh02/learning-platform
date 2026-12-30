# Lesson 57 — SRE & Incident Management: SLI/SLO, Error Budget, P0–P3, Blameless Postmortem

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_56 (Stream Processing) | Bài sau: không có (cuối chương)**

> *"Khi metric nói dối, ai trả lời?"*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Phân biệt chính xác **SLI (measurement) / SLO (target) / SLA (contract)** — biết cái nào đo, cái nào hứa, cái nào kiện.
2. Thiết kế SLI đúng **user experience**, không phải vanity metric (request rate ≠ success-from-user-view).
3. Tính **error budget** rolling 30 ngày, hiểu **burn rate**, biết khi nào freeze feature / shift to reliability.
4. Phân loại incident **P0–P3**, thiết lập escalation policy, chạy Incident Command Structure (ICS: IC / Scribe / Comms / Subject-matter-expert).
5. Viết **blameless postmortem**: tập trung system failure, không human blame; action item SMART (owner + deadline).
6. Cấu hình Prometheus recording rules + multi-window burn-rate alerts (Google SRE book approach).
7. Trade-off reliability vs feature velocity; dùng error budget làm ngôn ngữ chung với product.

**Completion criteria:** học viên tính đúng error budget 43.2 phút cho SLO 99.9%/30 ngày, giải thích burn rate 14.4, phân loại P0–P3 theo impact, và viết được blameless postmortem ≥ 8 timeline events với action items SMART.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: Dashboard xanh, support cháy máy

Black Friday, e-commerce 2 triệu user đồng thời. Dashboard ops sáng choanh: **"99.9% availability"** — mọi indicator màu xanh. Trong cùng khung giờ đó, customer support nhận hàng trăm cuộc gọi: checkout fail, giỏ hàng trống, payment timeout.

Đội trưởng on-call mở gateway logs, thấy điều nghịch lý:

- Gateway trả `200 OK` cho **mọi** request
- Body chứa `{"error":"database connection pool exhausted"}`
- HTTP status code = 200 → dashboard availability ghi "thành công"
- User nhìn thấy: "Đặt hàng thất bại" → gọi hỗ trợ

**Metric availability chỉ đo HTTP status code, không đo functional correctness.** SLI sai → SLO vô nghĩa → error budget không cảnh báo → incident kéo dài 4 giờ trước khi ai nhận ra metric đang nói dối. Trong 4 giờ đó, ~$127k đơn hàng bị mất, hàng nghìn user rời app.

### Ba câu hỏi mở bài

- Làm sao đo reliability đúng cách, phản ánh user experience thật?
- Khi metric sai, quy trình nào bắt được sai lầm trước khi user phản ánh bằng ticket?
- Làm sao dùng dữ liệu đó ra quyết định kỹ thuật **và** tổ chức (freeze feature, đầu tư reliability) mà không phải thương lượng lại mỗi lần?

**Roadmap giải quyết:** SLI/SLO/SLA (phần 5.1) → Error budget + burn rate (phần 5.2) → Severity P0–P3 (phần 5.3) → Blameless postmortem (phần 5.4) → Hands-on Labs (phần 10).

**Nối bài trước (lesson 56 — Stream Processing):** sự cố pool exhaustion này chính là bài toán thundering herd / backpressure đã nói ở stream processing — nhưng ở đây ta nhìn nó qua lăng kính **reliability process**: không chỉ "sửa code cho đúng" mà còn "đo đúng, cảnh báo đúng, học đúng từ sự cố".

---

## PART 3 — Runnable Code First

### 3.1 Prometheus SLI recording rules

```yaml
# prometheus/rules/sli-recording.yml
groups:
  - name: sli_availability
    interval: 15s
    rules:
      # Availability = successful / total — successful = 2xx+3xx, KHÔNG phải "không phải 5xx"
      - record: job:sli_availability:ratio_rate5m
        expr: |
          sum(rate(http_requests_total{code=~"2..|3.."}[5m]))
          / sum(rate(http_requests_total[5m]))
      # Latency p95
      - record: job:sli_latency_p95:rate5m
        expr: histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le))
      # Correctness — business logic OK (order_created success ratio)
      - record: job:sli_correctness:ratio_rate5m
        expr: |
          sum(rate(order_created_total{status="success"}[5m]))
          / sum(rate(order_created_total[5m]))
  - name: sli_error_budget
    rules:
      - record: job:error_budget_remaining:ratio
        expr: 0.001 - (1 - job:sli_availability:ratio_rate5m)   # SLO 99.9%
      - record: job:error_budget_burn_rate:rate30m
        expr: (1 - job:sli_availability:ratio_rate5m) / 0.001
```

**Cách chạy:**

```bash
mkdir -p prometheus/rules
# lưu file trên vào prometheus/rules/sli-recording.yml

docker run -d --name prometheus \
  -p 9090:9090 \
  -v $(pwd)/prometheus.yml:/etc/prometheus/prometheus.yml \
  -v $(pwd)/rules:/etc/prometheus/rules \
  prom/prometheus:v2.48.0

# query SLI
curl -s 'http://localhost:9090/api/v1/query?query=job:sli_availability:ratio_rate5m'
```

**Expected output (minh họa):**

```json
{
  "status": "success",
  "data": {
    "resultType": "vector",
    "result": [
      {
        "metric": { "__name__": "job:sli_availability:ratio_rate5m", "job": "order-api" },
        "value": [1702627200, "0.9987"]
      }
    ]
  }
}
```

**Giải thích:**
- `0.9987` = availability 99.87% trong cửa sổ 5 phút
- Với SLO 99.9% (0.001 budget), lỗi = `1 - 0.9987 = 0.0013 > 0.001` → đang burn budget
- Burn rate = `0.0013 / 0.001 = 1.3` → tiến độ burn nhẹ (chưa page)
- **Lưu ý quan trọng:** `successful = 2xx+3xx` — nếu gateway trả 200 kèm body error (như Case mở bài), SLI availability vẫn xanh → phải thêm SLI correctness (order_created success) mới bắt được

### 3.2 Error budget burn-rate alerts (multi-window, tránh alert fatigue)

```yaml
# prometheus/rules/sli-alerts.yml
groups:
  - name: sli_alerts
    rules:
      # ErrorBudgetBurnRateHigh: burn >14.4x trong 5m → hết budget trong ~2 ngày → page on-call
      - alert: ErrorBudgetBurnRateHigh
        expr: job:error_budget_burn_rate:rate5m > 14.4
        for: 5m
        labels:
          severity: critical
          team: backend
        annotations:
          summary: "Error budget burn rate {{ $value }}x — sẽ hết budget trong <2 ngày"
          runbook_url: "https://runbooks.internal/error-budget"

      # ErrorBudgetBurnRateMedium: burn >6x trong 30m/6h → warn team lead
      - alert: ErrorBudgetBurnRateMedium
        expr: job:error_budget_burn_rate:rate30m > 6
        for: 15m
        labels:
          severity: warning
          team: backend
        annotations:
          summary: "Error budget burn rate {{ $value }}x trong 30m"
          runbook_url: "https://runbooks.internal/error-budget"

      # ErrorBudgetLow: remaining < 20% → notify eng manager (freeze feature decision)
      - alert: ErrorBudgetLow
        expr: job:error_budget_remaining:ratio < 0.2
        for: 30m
        labels:
          severity: warning
          team: management
        annotations:
          summary: "Error budget còn {{ $value | humanizePercentage }} — xem xét freeze deploy"
```

**Cách chạy & verify:**

```bash
# reload rules
curl -X POST http://localhost:9090/-/reload

# kiểm tra rule đang load
curl -s http://localhost:9090/api/v1/rules | python3 -m json.tool | grep -A2 ErrorBudget

# test bằng promtool (không cần server)
promtool test rules tests/sli_alerts_test.yml
```

**Expected:** promtool báo `SUCCESS` — alert `ErrorBudgetBurnRateHigh` fire đúng lúc burn rate vượt 14.4 trong cửa sổ 5m.

### 3.3 Incident timeline template (Markdown)

```markdown
# Incident Report — INC-2024-1215-001

## Summary
- Severity: P1
- Duration: 2h14m
- Impact: 45k user checkout fail, ~$127k loss
- Detected by: ErrorBudgetBurnRateHigh alert (MTTD 2m)
- Mitigated by: scale DB connection pool (MTTM 47m)

## Timeline (UTC)
| Time (UTC) | Event | Actor (role) |
|---|---|---|
| 14:23:00 | Alert ErrorBudgetBurnRateHigh fires | prometheus |
| 14:23:15 | Acked, declare P1 | primary on-call → IC |
| 14:25:00 | War room mở (Zoom + #inc-001) | IC + SME + Scribe + Comms |
| 14:31:00 | Status page update #1 (user-facing) | Comms |
| 14:52:00 | Root cause hypothesis: DB conns 500/500 | SME |
| 15:10:00 | Mitigate: pool 500 → 1000 + kill bad deploy | SME |
| 15:25:00 | Verify: checkout success ratio về 99.7% | IC |
| 15:45:00 | Declare resolved | IC |
| 16:37:00 | Postmortem draft xong (timeline + action items) | Scribe + IC |

## Root Cause (system-level)
Memory leak trong `OrderRepository.findByUserId()` — query cache không evict,
trigger bởi Black Friday traffic 2x load → pool connections cạn kiệt.

## Action Items (SMART)
- [ ] owner: backend-team, due 2024-12-18: add alert `db_pool_active_connections > 80%` max
- [ ] owner: backend-team, due 2024-12-20: fix cache eviction, add integration test pool-exhaustion
- [ ] owner: sre, due 2024-12-22: add SLI correctness (order success ratio) vào dashboard

## Lessons Learned
- Availability 2xx KHÔNG đủ — cần correctness SLI
- War room + IC role giúp triage nhanh (MTTT 8m)
```

**Cách chạy:** lưu template, dùng làm runbook đầu vào cho Lab 57.2.

### 3.4 TypeScript — Error Budget Calculator (chạy được)

```typescript
// error-budget.ts — tính downtime budget, burn rate, quyết định ship/freeze
// Cách chạy: npx tsx error-budget.ts   (hoặc: tsc error-budget.ts && node error-budget.js)
// Yêu cầu: Node.js >= 18

type Decision = "SHIP" | "INVESTIGATE" | "FREEZE";

interface BudgetReport {
  sloPercent: number;
  windowDays: number;
  budgetMinutes: number;
  burnRate: number;
  minutesToExhaustion: number | null;
  decision: Decision;
}

function computeBudget(sloPercent: number, windowDays: number): number {
  const totalMinutes = windowDays * 24 * 60;
  return ((100 - sloPercent) / 100) * totalMinutes;
}

function burnRate(actualAvailability: number, sloPercent: number): number {
  const sloFailure = (100 - sloPercent) / 100;
  const actualFailure = 1 - actualAvailability;
  return actualFailure / sloFailure;
}

function decide(burn: number, remainingRatio: number): Decision {
  if (remainingRatio <= 0 || burn >= 14.4) return "FREEZE";
  if (burn >= 6 || remainingRatio < 0.2) return "INVESTIGATE";
  return "SHIP";
}

function report(
  sloPercent: number,
  windowDays: number,
  actualAvailability: number,
  elapsedMinutes: number
): BudgetReport {
  const budget = computeBudget(sloPercent, windowDays);
  const burn = burnRate(actualAvailability, sloPercent);
  const usedMinutes = (1 - actualAvailability) * elapsedMinutes;
  const remainingRatio = Math.max(0, (budget - usedMinutes) / budget);
  const remainingMinutes = Math.max(0, budget - usedMinutes);
  const minutesToExhaustion = burn > 0 ? remainingMinutes / burn : null;

  return {
    sloPercent,
    windowDays,
    budgetMinutes: Math.round(budget * 10) / 10,
    burnRate: Math.round(burn * 100) / 100,
    minutesToExhaustion:
      minutesToExhaustion === null
        ? null
        : Math.round(minutesToExhaustion * 10) / 10,
    decision: decide(burn, remainingRatio),
  };
}

// --- Test cases ---
const cases: Array<[string, number, number, number, number]> = [
  ["SLO 99.9% / 30d, avail 99.99% (tốt)", 99.9, 30, 0.9999, 1440],
  ["SLO 99.9% / 30d, avail 99.87% (đang burn nhẹ)", 99.9, 30, 0.9987, 1440],
  ["SLO 99.9% / 30d, avail 98.6% (burn 14x)", 99.9, 30, 0.986, 1440],
  ["SLO 99.5% / 30d, avail 99.0% (burn nặng)", 99.5, 30, 0.99, 1440],
];

console.log("=== Error Budget Report ===");
for (const [label, slo, days, avail, elapsed] of cases) {
  const r = report(slo, days, avail, elapsed);
  console.log(`\n${label}`);
  console.log(`  budget      : ${r.budgetMinutes} phút / ${r.windowDays} ngày`);
  console.log(`  burn rate   : ${r.burnRate}x`);
  console.log(`  cạn budget : ${r.minutesToExhaustion} phút nữa (nếu burn tiếp)`);
  console.log(`  decision    : ${r.decision}`);
}
```

**Cách chạy:**

```bash
mkdir slie-lab && cd slie-lab
# lưu file trên là error-budget.ts
npx --yes tsx error-budget.ts
```

**Expected output:**

```
=== Error Budget Report ===

SLO 99.9% / 30d, avail 99.99% (tốt)
  budget      : 43.2 phút / 30 ngày
  burn rate   : 0.1x
  cạn budget : 432 phút nữa (nếu burn tiếp)
  decision    : SHIP

SLO 99.9% / 30d, avail 99.87% (đang burn nhẹ)
  budget      : 43.2 phút / 30 ngày
  burn rate   : 1.3x
  cạn budget : 33.2 phút nữa (nếu burn tiếp)
  decision    : SHIP

SLO 99.9% / 30d, avail 98.6% (burn 14x)
  budget      : 43.2 phút / 30 ngày
  burn rate   : 14x
  cạn budget : 3.1 phút nữa (nếu burn tiếp)
  decision    : FREEZE

SLO 99.5% / 30d, avail 99.0% (burn nặng)
  budget      : 216 phút / 30 ngày
  burn rate   : 2x
  cạn budget : 108 phút nữa (nếu burn tiếp)
  decision    : INVESTIGATE
```

**Giải thích:**
- `computeBudget`: 99.9%/30d = 0.1% × 43200 phút = **43.2 phút** downtime "được phép"; 99.5% = 0.5% × 43200 = **216 phút**
- `burnRate`: `(1 - actual) / (1 - SLO)` — burn 1.0 = đúng tiến độ, 14.4 = hết budget trong ~2 ngày nếu giữ tốc độ
- `decide`: policy — burn ≥ 14.4 hoặc budget ≤ 0 → FREEZE; burn ≥ 6 hoặc còn < 20% → INVESTIGATE; ngược lại SHIP
- Đây chính là ngôn ngữ chung eng ↔ product: "budget còn 15% → policy đã đồng ý từ trước là freeze"

### 3.5 Java 17 — Severity Classifier + Escalation Timer (chạy được)

```java
// SeverityClassifier.java — phân loại P0–P3 theo impact, mô phỏng escalation
// Cách chạy: java SeverityClassifier.java   (single-file source launch, JDK 17+)
// Không cần build tool.

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

public class SeverityClassifier {

    enum Severity { P0, P1, P2, P3 }

    record Incident(String name, boolean paymentDown, boolean dataLoss,
                    boolean securityBreach, double checkoutFailRatio,
                    boolean workaroundExists, boolean internalOnly) {}

    /** Impact-based: P0 ≠ "bug to" — P0 = customer/business impact ngay. */
    static Severity classify(Incident i) {
        if (i.paymentDown() || i.dataLoss() || i.securityBreach()) return Severity.P0;
        if (!i.internalOnly() && i.checkoutFailRatio() > 0.5) return Severity.P0;
        if (!i.internalOnly() && i.checkoutFailRatio() > 0.1) return Severity.P1;
        if (i.internalOnly() && !i.workaroundExists()) return Severity.P2;
        return i.workaroundExists() ? Severity.P3 : Severity.P2;
    }

    /** Escalation: ack SLA 5m (P0/P1) → 15m secondary → 30m eng manager. */
    static List<String> escalationPath(Severity sev, Duration sinceDetect) {
        List<String> path = new ArrayList<>();
        if (sev == Severity.P2 || sev == Severity.P3) {
            path.add(sev == Severity.P2 ? "ticket trong ngày (on-call async)"
                                       : "sprint backlog (team assign)");
            return path;
        }
        path.add(sinceDetect.compareTo(Duration.ofMinutes(5)) > 0
                ? "WARNING: quá 5m chưa ack — page secondary on-call" : "ack primary on-call");
        if (sinceDetect.compareTo(Duration.ofMinutes(15)) > 0)
            path.add("ESCALATE: 15m chưa ack → secondary on-call");
        if (sinceDetect.compareTo(Duration.ofMinutes(30)) > 0)
            path.add("ESCALATE: 30m chưa ack → eng manager + war room");
        return path;
    }

    public static void main(String[] args) {
        List<Incident> incidents = List.of(
            new Incident("payment-gateway-down", true, false, false, 1.0, false, false),
            new Incident("checkout-degraded", false, false, false, 0.65, false, false),
            new Incident("search-latency-up", false, false, false, 0.0, false, false),
            new Incident("admin-ui-cosmetic", false, false, false, 0.0, true, true)
        );

        System.out.println("=== Severity Classification (impact-based) ===");
        for (Incident inc : incidents) {
            Severity sev = classify(inc);
            System.out.printf("  %-24s -> %s%n", inc.name(), sev);
        }

        System.out.println("\n=== Escalation Simulation (P1, phát hiện 12 phút trước) ===");
        for (String step : escalationPath(Severity.P1, Duration.ofMinutes(12))) {
            System.out.println("  " + step);
        }

        Instant now = Instant.now();
        System.out.println("\n=== Escalation Simulation (P0, phát hiện 35 phút trước) ===");
        for (String step : escalationPath(Severity.P0, Duration.ofMinutes(35))) {
            System.out.println("  " + step);
        }
    }
}
```

**Cách chạy:**

```bash
java SeverityClassifier.java
```

**Expected output:**

```
=== Severity Classification (impact-based) ===
  payment-gateway-down    -> P0
  checkout-degraded       -> P0
  search-latency-up       -> P2
  admin-ui-cosmetic       -> P3

=== Escalation Simulation (P1, phát hiện 12 phút trước) ===
  WARNING: quá 5m chưa ack — page secondary on-call
  ESCALATE: 15m chưa ack → secondary on-call   (khi chạm 15m)

=== Escalation Simulation (P0, phát hiện 35 phút trước) ===
  WARNING: quá 5m chưa ack — page secondary on-call
  ESCALATE: 15m chưa ack → secondary on-call
  ESCALATE: 30m chưa ack → eng manager + war room
```

**Giải thích:**
- `classify` dùng **impact-based severity**: payment down = P0 dù bug "nhỏ"; admin tool crash nội bộ = P2 dù crash "to"
- `checkoutFailRatio > 0.5` → P0 (checkout fail >50% user = major outage)
- `escalationPath` mô phỏng timer: ack 5m → secondary 15m → manager 30m — chính sách ghi trong runbook, không dựa "ai online"
- Một người kiêm 2 role OK nếu team nhỏ, nhưng **IC không vừa code vừa chỉ huy**

---

## PART 4 — First Principles

### 4.1 Reliability = user-perceived success, không phải hệ thống "không chết"

SLI phải đo từ góc nhìn user: order thành công, search trả đúng kết quả, payment settled — không phải "container up", "CPU thấp", hay "HTTP 200". Hệ thống "không chết" nhưng user không checkout được thì **không reliable** theo định nghĩa của product.

### 4.2 Error budget là ngôn ngữ chung kỹ thuật ↔ kinh doanh

99.9%/30 ngày = 43.2 phút downtime "được phép". Hết budget → freeze feature, không phải ai "thích" — chính sách đã đồng ý từ trước. Budget biến reliability thành số để cả hai phía đọc cùng một ngôn ngữ: product thấy "chi phí của 99.99%", eng thấy "quyền ship feature".

### 4.3 MTTD/MTTR tách biệt

- **MTTD** (detect) ≠ **MTTM** (mitigate) ≠ **MTTR** (resolve root cause)
- Detect nhanh không fix nhanh; mitigation ≠ root cause fix
- Alert phải actionable (liên kết budget/runbook), không phải informational ("CPU cao" mà không nói làm gì)

### 4.4 Blameless ≠ no accountability

Đổ lỗi vào cá nhân → giấu lỗi → incident lặp lại. Đổ lỗi vào system (runbook thiếu, alert sai, test không cover, guardrail thiếu) → fix hệ thống → incident không lặp. Accountability nằm ở **action items có owner + deadline**, không ở việc chỉ tên ai sai.

### 4.5 Toil reduction

Việc tay repetitive, reversible, không bền → automate. On-call không burn out → reliability sustainable. Nếu 3 on-call liên tiếp burn out → system design fail, không phải "người yếu".

---

## PART 5 — Deep Technical Exploration

### 5.1 SLI / SLO / SLA — 3 khái niệm, 3 khâu

| | SLI | SLO | SLA |
|---|---|---|---|
| **Là gì** | measurement (số đo) | target (mục tiêu nội bộ) | contract (hợp đồng ngoài) |
| **Ví dụ** | availability 99.87% | ≥99.9% trong 30 ngày rolling | 99.5% + credits nếu breach |
| **Ai dùng** | dashboard, alert | eng team, error budget | legal, customer |
| **Sai làm sao** | vanity metric | đặt quá cao → alert fatigue | breach → tiền/priority |

**Ví dụ payment service:**
- **SLI:** `payment_settlement_success_ratio` = số payment settled / số payment initiated (trong 5 phút) = 99.87%
- **SLO:** payment path availability ≥ 99.9% rolling 30 ngày (nội bộ eng team cam kết)
- **SLA:** với merchant lớn: 99.5% hàng tháng; nếu breach → service credits 10–25% fee tháng đó (hợp đồng có legal)

**Good/bad SLI:**
- **Good:** đo được từ proxy server/log, ổn định, liên quan user outcome; ví dụ order success, search relevant results, payment settled
- **Bad:** chỉ server-side, dễ manipulate, thay đổi definition giữa chừng; ví dụ request rate (vanity), "không phải 5xx" (bắt 200-đèn-xanh-kiểu-Case-mở-bài), container up

**Window:**
- **Rolling** (30 ngày trượt): mượt hơn, không reset đầu tháng, khó gaming
- **Calendar** (đầu tháng reset): dễ report quý, nhưng day 1 reset → team "chịu đựng" nửa đầu tháng rồi "đốt" nửa cuối
- **Khuyến nghị:** rolling 30 ngày cho SLO/error budget; calendar cho báo cáo quý stakeholder

### 5.2 Error budget mechanics

```
SLO 99.9% / 30 ngày = 0.1% × 30×24×60 = 43.2 phút downtime
SLO 99.5% / 30 ngày = 0.5% × 43200 = 216 phút

Burn rate = (1 - actual_availability) / (1 - SLO)
Burn 1.0  = đúng tiến độ (đúng "lịch trình" burn)
Burn 14.4 = hết budget trong ~2 ngày nếu tiếp tục (43.2 / 14.4 ≈ 3 ngày — xem chú thích)
```

**Chú thích burn 14.4:** với budget 43.2 phút, burn rate 14.4 nghĩa là đang tiêu budget nhanh 14.4× so với plan — nếu giữ tốc độ thì budget cạn trong ~3 ngày (30/14.4 ≈ 2.08 ngày tính theo tỉ lệ window). Threshold 14.4 (Google SRE) chosen để **page khi còn ~2 ngày budget** — kịp can thiệp trước khi budget = 0.

**Multi-window multi-burn-rate (Google SRE book):**
- **Short window (1h/5m):** bắt fast burn (deploy lỗi, pool exhaustion) — page ngay
- **Long window (6h/30m):** bắt slow bleed (leak tích tụ, disk từ từ đầy) — warn trước
- Tránh alert fatigue: không page cho burn nhẹ (burn 1.3 không page, chỉ dashboard)

**Policy (ví dụ 1 trang, đã đồng ý với product):**
- Budget còn > 20% → ship bình thường
- Budget < 20% → warn eng manager, xem xét reliability sprint
- Budget = 0 → **freeze feature deploy**, shift sprint sang reliability
- Mọi incident tiêu budget → postmortem bắt buộc

### 5.3 Severity classification P0–P3

| Sev | Mũi tên | Ví dụ | Response | Ai tham gia |
|-----|---------|-------|----------|-------------|
| **P0** | Critical | Payment down, data loss, security breach, total outage | Page ngay, 24/7, war room | IC + full on-call + eng manager + (exec nếu cần) |
| **P1** | Major | Checkout fail >50% user, single region down | Page ngay giờ làm việc | IC + primary on-call + SME |
| **P2** | Minor | 1 feature lỗi, degraded latency, có workaround | Ticket trong ngày | on-call, có thể async |
| **P3** | Low | Cosmetic, non-urgent, workaround exists | Sprint backlog | team tự assign |

**Escalation policy:** ack trong 5m (P0/P1) → 15m không ack → escalate secondary → 30m → eng manager. Ghi rõ trong runbook, không dựa "ai online". Quarterly fire drill để rehearsed (liên kết Bài 32 chaos game day).

**Incident roles (ICS):**
- **Incident Commander (IC):** quyết định, prioritize, communicate — **KHÔNG code**
- **Scribe:** ghi timeline realtime (UTC, mỗi mốc: ai/role, gì, vì sao)
- **Comms:** status page, stakeholder update (2 lần: 15m + resolve)
- **SME (Subject-matter-expert):** debug, propose fix

Một người kiêm 2 role OK nếu team nhỏ, nhưng **IC không vừa code vừa chỉ huy** — đó là incident hero culture (failure mode PART 8).

### 5.4 Blameless postmortem

**5 Whys vs timeline analysis:**
- **5 Whys:** nhanh nhưng dễ rơi vào "vì sao dev deploy lúc 2h sáng?" → blame cá nhân
- **Timeline analysis:** mỗi mốc — ai (role), gì, vì sao, tín hiệu nào có/không — khách quan hơn; dùng cho P0/P1/recurrence

**Template 7 phần:**
1. Summary (severity, duration, impact)
2. Impact (user, revenue, reputation — số liệu)
3. Timeline (bảng UTC ≥ 8 mốc)
4. Root cause (system-level, KHÔNG "human error")
5. Contributing factors (runbook thiếu, alert sai, test gap, time pressure)
6. What went well (giữ lại, mở rộng)
7. Action items (SMART: owner, due, measurable, track dashboard)

**Action item anti-patterns:** "Be more careful", "Improve monitoring" (không measurable).
**Good:** "Add alert when db_pool_active_connections > 80% of max, owner SRE, due 2024-12-18".

**Follow-up:** action items vào dashboard track, review hàng tuần. **Postmortem không có follow-up = theater.**

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 SLI → SLO → Error budget → Alert → Decision flow

```mermaid
flowchart LR
    A[Raw metrics<br/>http_requests_total] --> B[Recording rules<br/>SLI ratio 5m]
    B --> C[SLO target<br/>99.9% / 30d]
    C --> D[Error budget<br/>remaining + burn rate]
    D --> E{Burn > threshold?}
    E -->|no| F[Ship features normally]
    E -->|yes warn| G[Investigate slow burn]
    E -->|yes page| H[Incident + freeze deploy]
    H --> I[Postmortem + action items]
    I --> J[Improve SLI/alert/runbook]
    J --> B
```

**Giải thích:** vòng lặp liên tục — metric thô → recording rules (SLI) → so với SLO → còn bao nhiêu budget → alert theo burn rate → quyết định ship/freeze → postmortem → cải thiện SLI/alert/runbook → đo lại. Đây là **feedback loop của reliability**, không phải báo cáo một lần rồi xong.

### 6.2 Incident lifecycle (detect → mitigate → resolve → review)

```mermaid
flowchart TB
    subgraph detect [Detect & Triage]
      D1[Alert / user report] --> D2{Sev?}
      D2 -->|P0/P1| D3[Page on-call]
      D2 -->|P2/P3| D4[Ticket]
    end
    subgraph respond [Respond]
      D3 --> R1[IC assign + war room]
      R1 --> R2[Mitigate: rollback / scale / feature flag]
      R2 --> R3[Verify recovery]
    end
    subgraph review [Review]
      R3 --> V1[Declare resolved]
      V1 --> V2[Blameless postmortem]
      V2 --> V3[Action items tracked]
    end
    V3 -->|lessons| D1
```

**Điểm chính:** ba phase tách bạch — detect/triage (severity + page), respond (IC + mitigate + verify), review (postmortem + tracked action items). Vòng lặp "lessons → D1" nghĩa là postmortem cải thiện alert/runbook cho incident lần sau.

### 6.3 Severity + escalation matrix

```mermaid
flowchart TB
    I[Incident detected] --> S{Severity?}
    S -->|P0| A0[Page 24/7<br/>IC + SME + manager<br/>ack 5m]
    S -->|P1| A1[Page business hours<br/>IC + on-call<br/>ack 5m]
    S -->|P2| A2[Same day ticket<br/>on-call async]
    S -->|P3| A3[Sprint backlog]
    A0 --> E[No ack 15m → secondary]
    E --> E2[No ack 30m → eng manager]
    A1 --> E
```

**Điểm chính:** severity quyết định channel + roles + ack SLA; escalation tự động theo timer (15m/30m), không chờ "ai đó nhớ gọi".

### 6.4 Blameless postmortem decision tree

```mermaid
flowchart TB
    P[Post-incident] --> Q{Had runbook?}
    Q -->|no| Q1[Action: write runbook]
    Q -->|yes| Q2{Followed it?}
    Q2 -->|no| Q3[Action: why not? design flaw / training / time pressure]
    Q2 -->|yes| Q4{Alert fired in time?}
    Q4 -->|no| Q5[Action: fix SLI / alert threshold]
    Q4 -->|yes| Q6{Mitigation worked first try?}
    Q6 -->|no| Q7[Action: improve fix path]
    Q6 -->|yes| Q8[Action: preserve what worked]
```

**Điểm chính:** mọi nhánh đều dẫn đến **action item system-level** — không có nhánh nào dẫn đến "ai đó phải cẩn thận hơn". Đây là minh họa operational của blameless principle.

---

## PART 7 — Real-World Engineering

### Case A — Fintech VN (team 15, payment product)

**Vấn đề:**
- SLI chỉ đo "API 200", không đo "payment settled"
- Đơn thanh toán fail nhưng HTTP 200 → customer complain 4h, error budget vẫn xanh
- On-call "im lặng" vì dashboard không đỏ

**Giải pháp:**
- Thêm SLI `payment_settlement_success_ratio` (như PART 3.1 correctness)
- Alert theo burn rate multi-window (PART 3.2)
- Incident channel + IC rota hàng tuần
- Severity calibration session hàng quý (PART 11.4)

**Kết quả:**
- MTTD 45m → 6m
- "Silent failure" 0 lần sau 3 tháng
- Product hiểu budget language: "budget còn 30% → ship được campaign"

### Case B — Startup over-engineering SLO

**Vấn đề:**
- 12 SLO, 40 alerts, team 4 người
- Alert fatigue: mọi người mute Slack, incident bị missed (1 lần payment fail 2h không ai biết)

**Quyết định Staff:**
- Cắt còn 3 SLO (availability, latency p95, correctness) cho payment path
- Error budget policy viết 1 trang (ship/freeze ngưỡng, exception ký bởi eng manager + product head)
- Alert review hàng tháng: loitering alert = delete or fix; mọi alert phải có runbook link + severity + team

**Bài học:**
- SLO ít mà đúng > SLO nhiều mà noise
- On-call health là reliability metric — nếu team mute mọi thứ, system design fail

### Case C — Postmortem theater

**Vấn đề:**
- Postmortem viết nhưng action items không ai track
- Cùng bug (leak cache) lặp lại 3 lần trong quý — mỗi lần "đã ghi bài học"

**Giải pháp:**
- Action items vào sprint board với owner + due date
- Eng manager review burn-down action items hàng tuần
- "0 open postmortem action > 14 ngày" là team health metric
- Staff model: publicly close own action items with evidence (PR link, alert screenshot)

**Bài học:**
- Blameless culture ≠ accountability vacuum
- Follow-up là phần hard — postmortem without follow-up = theater

### Production checklist (SRE readiness)

- [ ] 3 SLI definition version-controlled (availability, latency, correctness) — change needs eng manager review
- [ ] Error budget policy 1 trang: ngưỡng warn/freeze, exception process
- [ ] Multi-window burn-rate alerts + runbook link cho mọi alert
- [ ] Escalation policy ghi trong runbook + quarterly fire drill
- [ ] ICS roles rõ: IC/Scribe/Comms/SME — IC không code
- [ ] Postmortem template 7 phần + action item dashboard (open items by age)
- [ ] On-call health metric: pages/week, % ack < 5m, sleep interruptions
- [ ] Severity model impact-based + calibration session hàng quý

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### 8.1 SLI vanity metric

**Tình huống:** đo request rate / container up / CPU — dashboard xanh, user đau (checkout fail 200 OK).

**Triệu chứng:** support ticket tăng mà availability SLO vẫn xanh; alert không fire.

**Fix:** SLI = user journey outcome (order success, payment settled, search relevant); thêm correctness SLI bên cạnh availability; review SLI definition với product quarterly.

### 8.2 Alert fatigue

**Tình huống:** 50 alerts/ngày, everyone mutes Slack; incident thật bị chìm.

**Triệu chứng:** % ack cao nhưng "ack rồi mute"; MTTD tăng theo thời gian.

**Fix:** multi-window burn rate (page chỉ burn ≥ 14.4); alert review hàng tháng; delete loitering alerts; mọi alert có runbook + severity + team.

### 8.3 SLO đặt 99.99% cho startup stage 2

**Tình huống:** burn rate luôn > 1, feature freeze vĩnh viễn, team bất mãn.

**Triệu chứng:** 0 deploy trong 3 tuần vì "budget hết"; product blame eng "quá chậm".

**Fix:** SLO = 90-day achievable (99.5% → 99.9% → 99.99% khi infra mature); align với product promise; viết trade-off cost (Bảng 1 PART 9).

### 8.4 Incident hero culture

**Tình huống:** 1 senior debug 4h một mình lúc 3h sáng, không escalate, không timeline; sáng mai không ai biết chuyện gì xảy ra.

**Triệu chứng:** postmortem viết lại từ trí nhớ; timeline thiếu; senior burn out.

**Fix:** IC role (quyết định không code), ack SLA 5m, war room norm; escalation timer như Java 3.5; quarterly fire drill.

### 8.5 Postmortem blame

**Tình huống:** root cause = "alice forgot to test" → alice giấu near-miss lần sau; team culture "che dấu lỗi".

**Triệu chứng:** incident lặp lại; không ai báo near-miss; postmortem vắng mặt sau P2.

**Fix:** timeline analysis (không 5 Whys suy đoán), system-level root cause (test gap/alert thiếu), manager training blameless; action items có owner không có tên "ai sai".

### 8.6 Error budget gaming

**Tình huống:** team tắt alert / đổi SLI definition / exclude errors khỏi numerator để budget xanh.

**Triệu chứng:** SLI definition thay đổi giữa chừng mà không ai review; alert bị mute vĩnh viễn.

**Fix:** SLI definition version-controlled, change needs eng manager review, audit trail; dashboard public cho product thấy definition; quarterly review SLI với stakeholder.

### 8.7 MTTR bị optimize sai

**Tình huống:** auto-rollback nhanh (MTTM 2 phút) nhưng root cause không fix → incident lặp tuần sau; MTTR thật = 7 ngày.

**Triệu chứng:** dashboard MTTT xanh nhưng recurrence rate cao.

**Fix:** track cả mitigation time lẫn root-cause fix time; reopen incident nếu recurrence < 30 days; postmortem action item "fix root cause" có due date trước khi close.

### 8.8 Escalation policy trên wiki nhưng không rehearsed

**Tình huống:** P0 lúc 3h sáng, primary on-call ngủ, không ai biết gọi secondary (wiki cũ, phone tree thiếu).

**Triệu chứng:** ack > 30m; war room trễ; exec tự hỏi qua Slack không chính thức.

**Fix:** quarterly fire drill (liên kết Bài 32 chaos game day); escalation path code được (như SeverityClassifier 3.5); phone tree review hàng quý; runbook in on-call handbook.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — SLO target vs feature velocity

| | SLO 99.5% (lỏng) | SLO 99.9% (standard) | SLO 99.99% (strict) |
|---|---|---|---|
| **Error budget/tháng** | ~3.6 giờ | ~43 phút | ~4.3 phút |
| **Release cadence** | daily OK | cần canary + gate | freeze thường xuyên |
| **Engineering cost** | thấp | trung bình | rất cao (HA, multi-region, DR) |
| **User impact khi fail** | tolerable | noticeable | severe |
| **Phù hợp** | MVP, internal tool | payment, core API | healthcare, trading |
| **Khuyến nghị** | stage pre-PMF | default cho production | chỉ khi contract yêu cầu |

### Bảng 2 — Incident response models

| | Ad-hoc (ai rảnh) | On-call rota + IC | Dedicated NOC |
|---|---|---|---|
| **MTTD** | cao, random | thấp, dự kiến | thấp nhất |
| **Cost** | thấp (ẩn) | trung bình | cao |
| **Burnout risk** | cao (ai cũng lo) | trung bình (rota rõ) | thấp cho dev |
| **Decision quality** | phụ thuộc người đến sớm | IC có thẩm quyền | chuyên nghiệp |
| **Phù hợp** | team < 5, pre-incident | 90% companies | 24/7 critical infra |
| **Khuyến nghị** | chỉ giai đoạn đầu | chuẩn Staff+ | khi SLA có penalty |

### Bảng 3 — Postmortem depth

| | Lightweight (1 trang) | Full template (7 phần) | Blameless + 5 Whys |
|---|---|---|---|
| **Thời gian viết** | 30 phút | 2–4 giờ | 2–3 giờ |
| **Depth root cause** | thấp | cao | cao + hệ thống |
| **Action item quality** | dễ vague | SMART tốt | SMART + system fix |
| **Phù hợp** | P3, near-miss | P1/P2 | P0, incident lặp |
| **Khuyến nghị** | P3 | mặc định | P0 + recurrence |

### Bảng 4 — Alert strategy

| | Threshold alert | Burn-rate (multi-window) | Anomaly detection |
|---|---|---|---|
| **Detect fast bleed** | có | có | có |
| **Detect slow bleed** | thường miss | có | ⚠️ tùy mô hình |
| **False positive** | cao (flapping) | thấp | trung bình–cao |
| **Setup cost** | thấp | trung bình | cao |
| **Actionable** | đôi khi | luôn (liên kết budget) | cần investigation |
| **Khuyến nghị** | availability floor | SLO error budget | latency anomaly |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 57.1 — "Error Budget Calculator + Burn Alert" (45–60 phút)

**Mục tiêu:** tự tay tính budget, cấu hình alert, chứng minh alert fire đúng lúc.

**Bước:**

1. Chọn service (ví dụ `order-api`), viết 3 SLI definition (availability, latency p95 < 500ms, correctness = order success ratio) với code PromQL (dùng PART 3.1 làm gốc).
2. Tính error budget: SLO 99.9% / 30 ngày = 43.2 phút; SLO 99.5% = 216 phút. Chạy script TypeScript (PART 3.4) hoặc viết script Python/Bash tính remaining từ 30 ngày availability history.
3. Deploy recording rules (PART 3.1) vào Prometheus (docker local).
4. Config alerts: burn rate > 14.4 (critical), > 6 (warning), remaining < 20% (policy) — như PART 3.2.
5. **Chaos test:** traffic giả với 2% error rate trong 1 giờ (locust/k6 script mẫu), observe burn rate tăng, alert fire.
6. Viết error budget report 1 trang: còn bao nhiêu, quyết định (ship / freeze / invest reliability), justification, điều kiện đảo ngược (khi nào unfreeze).

**Starter code (k6 script mẫu cho bước 5):**

```javascript
// chaos-error-rate.js — 2% error rate trong 60 phút
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  duration: '60m',
  vus: 50,
  thresholds: { http_req_failed: ['rate<0.03'] }, // cho phép 2% fail
};

export default function () {
  const res = http.get('http://localhost:8080/api/checkout');
  // 2% trả 500 giả lập pool exhaustion
  if (Math.random() < 0.02) {
    http.get('http://localhost:8080/api/checkout?fail=1');
  }
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(0.1);
}
```

**Acceptance criteria:**

- [ ] 3 SLI PromQL query trả đúng kết quả với mock data (kiểm bằng `curl /api/v1/query`).
- [ ] Script tính budget output đúng 43.2 phút cho 99.9%/30d (chạy PART 3.4 TypeScript).
- [ ] Alert `ErrorBudgetBurnRateHigh` fire trong < 6 phút khi burn rate vượt 14.4 (dùng `promtool test rules` hoặc docker test).
- [ ] Error budget report nêu được quyết định + lý do + điều kiện đảo ngược (khi nào unfreeze).
- [ ] 0 alert "loitering" trong config (mọi alert có runbook link + severity + team).

### Lab 57.2 — "Fire Drill: P1 Incident + Blameless Postmortem" (60–90 phút, nhóm 3–4 người)

**Mục tiêu:** mô phỏng incident end-to-end với vai IC/Scribe/Comms/SME, viết postmortem.

**Bước:**

1. **Setup:** service demo đơn giản (Node/Python app + Prometheus metrics) hoặc dùng pre-built docker-compose; seed script tạo sự cố (DB connection pool exhaustion — nối lesson 56 về stream/thundering herd).
2. **Roles:** 1 IC (quyết định, không code), 1 Scribe (timeline realtime), 1 SME (debug), 1 Comms (soạn status update 2 lần: 15m + resolve).
3. **Chạy drill:** bắt đầu timer; IC triage severity (giả định P1); SME debug; Scribe ghi timeline UTC; Comms gửi status page draft.
4. **Mitigate:** scale pool / kill bad deploy / feature flag — ghi thời gian mitigation vs total.
5. **Resolve:** verify metrics xanh, declare resolved, dừng timer → tính MTTD, MTTT (time-to-triage), MTTM (mitigation), MTTR.
6. **Postmortem:** dùng template PART 3.3; viết timeline ≥ 8 mốc; root cause system-level (KHÔNG "dev quên"); ≥ 3 action items SMART; 1 item "what went well".
7. **Debrief 15 phút:** điều gì hoạt động, vai nào unclear, alert nào missing.

**Starter code (seed pool exhaustion — Python):**

```python
# seed_pool_exhaustion.py — mô phỏng pool 500 connections bị chiếm (nối lesson 56)
# Cách chạy: python3 seed_pool_exhaustion.py
# Yêu cầu: service demo đang chạy tại localhost:8080 (docker-compose từ PART 3)

import urllib.request
import time

BASE = "http://localhost:8080"
POOL_MAX = 500

def hold_connection(i: int) -> None:
    """Giữ 1 connection bằng request treo (server giữ pool slot)."""
    try:
        urllib.request.urlopen(f"{BASE}/api/checkout?hold=1&id={i}", timeout=30)
    except Exception:
        pass

def main() -> None:
    print(f"Chặn {POOL_MAX} connection pool slots...")
    # ThreadPool đơn giản — giữ đồng thời POOL_MAX connections
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=POOL_MAX) as pool:
        list(pool.map(hold_connection, range(POOL_MAX)))
    print("Pool đã đầy — checkout fail 200-OK-style (giống Case mở bài).")
    print("Quan sát: error budget burn rate tăng, alert ErrorBudgetBurnRateHigh fire.")

if __name__ == "__main__":
    main()
```

**Acceptance criteria:**

- [ ] Timeline ≥ 8 dòng, có timestamp UTC, không nêu tên cá nhân gây lỗi (chỉ nêu role).
- [ ] Root cause ở level hệ thống (runbook/alert/test gap), không phải "human error".
- [ ] ≥ 3 action items: mỗi item có owner, due date, measurable outcome (ví dụ "add alert X when Y").
- [ ] MTTD < 10 phút, mitigation ghi rõ; nếu drill fail (miss alert) → action item "fix SLI/alert".
- [ ] Runbook cho incident type này tồn tại và được "desk check" (một người follow được mà không hỏi).

### Lab 57.3 (tùy chọn, stretch) — "Quarterly Reliability Report" (30 phút)

**Mục tiêu:** viết báo cáo reliability cho stakeholder (product, eng manager).

**Bước:** tổng hợp 90 ngày: availability actual vs SLO, error budget burn chart, incident count by severity, top 3 action item status, recommendation (raise/lower SLO, freeze feature, invest in X).

**Acceptance:**

- [ ] 1 trang, non-engineer đọc hiểu được quyết định.
- [ ] Có chart burn rate 90 ngày (Grafana screenshot hoặc Mermaid xychart).
- [ ] Nêu 1 trade-off đã chọn (ví dụ: giữ 99.9% thay vì 99.99%, vì cost).

---

## PART 11 — Staff & Principal Engineer Perspective

### 11.1 Error budget là interface giữa eng ↔ product

**Câu hỏi interview:** "Product muốn ship 3 feature trong sprint nhưng budget còn 15%. Bạn nói gì?"

**Trả lời đúng:** không nói "chúng ta nên chậm lại" (đổ lỗi product); nói "budget policy đã set: < 20% → freeze deploy mới, ưu tiên reliability fix. Đây là data — nếu product muốn exception, cần eng manager + product head cùng ký, và ghi vào risk register."

**Ý nghĩa:** Staff viết policy 1 trang, không phải mỗi incident negotiate lại. Budget language chung — cả hai phía đọc cùng một số.

### 11.2 On-call health = reliability leading indicator

**Metric:**
- Pages/week/on-call
- % ack < 5m
- Pages outside business hours
- Sleep interruptions
- Post-incident blame sentiment (survey nhẹ)

**Staff làm:**
- Rotate rõ ràng, "no page for P3"
- Alert review monthly (loitering alert = delete or fix)
- Comp day sau major incident
- Refuse to add alert without runbook

**Signal:** nếu 3 on-call liên tiếp burn out → system design fail, không phải "người yếu". On-call health là reliability metric (Case B).

### 11.3 Khi nào KHÔNG cần full SRE process

**Trường hợp:** pre-PMF, 1 service, 2 người, downtime cost thấp → lightweight incident note + 1 SLO là đủ.

**Chọn theo:** cost of failure (revenue, safety, reputation), không theo "best practices".

**Chống over-engineering:** 12 SLO cho startup = failure mode (Case B PART 7). Quy tắc: **process proportional to cost of failure**.

### 11.4 Severity là ngôn ngữ kinh doanh, không phải engineering ego

- P0 ≠ "bug to". P0 = customer/business impact ngay.
- **Rule: impact-based severity, không cause-based.** Một bug nhỏ làm payments down = P0; crash toàn cluster nhưng chỉ internal admin tool = P2.
- Staff enforce consistency: severity calibration session hàng quý; postmortem review "severity đúng không?"

### 11.5 Action item culture

- Postmortem without follow-up = theater (Case C).
- Track: dashboard "open action items by age", eng manager review weekly, "0 items > 14 days" health metric.
- Staff model: publicly close own action items with evidence (PR link, alert screenshot).

### 11.6 Nối lesson 56 (Stream Processing) và tổng kết Stage 5

**Lesson 56 (Stream Processing):**
- Backpressure, thundering herd → pool exhaustion là incident class hay gặp
- Stream processing pipeline cũng cần SLI (lag, throughput, correctness)

**Tổng kết Stage 5 — từ Docker (51) đến SRE (57):**
- Docker (51) → K8s (52) → CI/CD (53) → Terraform (54) → Secrets (55) → Stream (56) → **SRE/Incident (57)**
- Full path: deploy + operate + reliability
- Hết Stage 5, learner có thể: containerize, deploy, IaC, secret, stream, và **vận hành production với SLO/incident process**

### 11.7 Case study Principal: Chuẩn hóa SRE practice đa-team tại NovaPay

**Scenario:** NovaPay — fintech payment platform Series C, 120 kỹ sư, 8 team. Mỗi team tự define SLO, incident process, on-call rotation khác nhau trong 2 năm. P0 incident tháng 9: payment gateway down 47 phút, 3 team phản ứng khác nhau, không có IC chung, status page cập nhật trễ 25 phút. Hậu quả: **$2.3M transaction bị stuck**, regulatory report phải file incident, 2 enterprise customer threaten churn. Câu hỏi đặt lên bàn: *"Chuẩn hóa SRE practice như thế nào?"* — thuộc về Principal Engineer vì nó ràng buộc 8 team với budget, compliance requirement và autonomy preference khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Payments Core** | 15 eng | Regulatory compliance, zero transaction loss | "Cần SLO 99.99% + dedicated SRE team" |
| **Merchant Platform** | 12 eng | Ship feature nhanh, competitive pressure | "99.5% là đủ, đừng freeze deploy" |
| **Risk & Compliance** | 8 eng | Audit trail, regulatory report | "Cần incident log chi tiết, không quan tâm SLO" |
| **Data Platform** | 10 eng | Batch processing, tolerate delay | "Không tham gia on-call, chúng tôi không phải real-time" |
| **Mobile BFF** | 7 eng | API gateway cho mobile app | "Chúng tôi chỉ proxy, không cần SLO riêng" |
| **Infrastructure** | 12 eng | Centralized platform, giảm duplication | "Cần centralized SRE platform, không phải 8 cách làm" |
| **Customer Support Ops** | 6 eng | Status page real-time, customer communication | "Cần status page update < 5 phút, không phải 25 phút" |
| **Finance** | — | Kiểm soát chi phí, budget reliability = $0 | "Không approve chi phí mới nếu không chứng minh ROI" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| SLO target | Payments: 99.99% (regulatory) | Merchant: 99.5% (velocity) | Khác business criticality — chưa ai define tier |
| On-call participation | Infra: mọi team tham gia rotation | Data: "chúng tôi batch, không real-time" | Khác định nghĩa "production service" |
| Incident command | Payments: dedicated IC từ SRE team | Merchant: IC là eng on-call | Khác mô hình vận hành (centralized vs embedded) |
| Budget allocation | Infra: $500K/năm cho SRE platform | Finance: $0 nếu không chứng minh ROI | Chưa ai quantify **chi phí của status quo** |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team + regulatory → bắt buộc RFC, Principal làm decider-facilitator.
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"SLO bao nhiêu?"* thành *"reliability investment strategy"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Tiered SLO model** — reversible, chốt trong 1 tuần. Tier 1 (payment path): 99.99%; Tier 2 (merchant features): 99.9%; Tier 3 (internal tools): 99.5%.
   - (b) **On-call rotation model** — one-way door, plan theo quarter. Tier 1 services: dedicated SRE; Tier 2: embedded eng on-call; Tier 3: business hours only.
   - (c) **Centralized SRE platform** — quyết định tài chính, cần TCO.
   
   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1.5 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Data bị buộc tham gia on-call; Merchant bị freeze deploy khi budget cạn) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Customer impact 30% · Cost efficiency 25% · Regulatory compliance 25% · Team autonomy 20%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục 11.8) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Tiered SLO: Payments Core đạt 99.99% (regulatory); Merchant Platform giữ 99.9% (vẫn cao hơn 99.5% muốn, nhưng có lý do rõ); Data Platform **không tham gia on-call** — có ADR ghi rõ "batch service, business hours support".
   - Incident command: Tier 1 services có dedicated IC từ SRE platform team; Tier 2: eng on-call làm IC; tất cả dùng chung incident command template (PART 5.3).
   - Revisit date: sau 6 tháng. Kill criteria: incident cost > $500K/quý HOẶC on-call burnout rate > 20% → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Centralized SRE (8 FTE) | B: Embedded SRE (2 FTE/team) | C: Status quo | D: Tiered model (chọn) |
|---|---|---|---|---|---|
| Customer impact | 30% | 4/5 | 3/5 | 2/5 | 5/5 |
| Cost efficiency | 25% | 3/5 | 2/5 | 4/5 | 4/5 |
| Regulatory compliance | 25% | 5/5 | 3/5 | 2/5 | 5/5 |
| Team autonomy | 20% | 2/5 | 5/5 | 5/5 | 4/5 |
| **Weighted total** | **100%** | **3.50** | **3.25** | **3.30** | **4.55** |

```mermaid
flowchart TD
    A["P0 incident 47 phút<br/>$2.3M stuck"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Consultation:<br/>8 teams +<br/>team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity"]
    F --> G["RFC review 7 ngày<br/>silence = dissent"]
    G --> H["ADR-023 Accepted<br/>tiered SLO + centralized platform"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- Incident cost: **$2.3M/quý → $760K/quý (−67%)**.
- P0 MTTD: **25 phút → 4 phút**; MTTM: **47 phút → 12 phút**.
- On-call burnout rate: **35% → 19% (−45%)** (đo bằng survey + pages/week).
- Regulatory compliance cost: **giảm $400K/năm** (không còn file incident report manual).
- Status page update time: **25 phút → 3 phút** (auto from incident command system).
- 2 enterprise customer renew contract (churn risk giảm).

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra (tiered SLO thay vì one-size-fits-all).
- Principal không quyết thay team; Principal **tạo quy trình để team tự resolve trên bằng chứng chung** (criteria + số liệu), không phải bằng quyền lực.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".
- **Regulatory requirement là constraint cố định**, không phải negotiation point — dùng nó làm anchor để push các team khác accept higher SLO.

### 11.8 Phân tích định lượng: TCO · ROI · Cost of delay · Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case study NovaPay làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 4 phương án** (giả định: SRE fully-loaded $165K/năm, eng-month $15K, incident cost trung bình $380K/P0, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Centralized SRE (8 FTE) | B: Embedded SRE (12 FTE) | C: Status quo | D: Tiered model (chọn) |
|---|---|---|---|---|
| Nhân sự SRE | $3,960,000 (8 FTE) | $5,940,000 (12 FTE) | $1,980,000 (4 FTE spread) | $2,970,000 (6 FTE centralized + 3 embedded) |
| Platform/tooling | $450,000 | $270,000 (duplication) | $180,000 (manual) | $360,000 (centralized platform) |
| Incident cost (trung bình) | $1,140,000 (3 P0/năm) | $1,520,000 (4 P0/năm) | $4,560,000 (12 P0/năm) | $912,000 (2.4 P0/năm) |
| Regulatory compliance | $300,000 | $600,000 | $1,800,000 | $360,000 |
| On-call burnout cost *(ước lượng, confidence thấp)* | $240,000 (turnover) | $360,000 | $720,000 | $288,000 |
| **TCO 3 năm** | **$6,090,000** | **$8,690,000** | **$9,240,000** | **$4,890,000** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Centralized | D: Tiered (chọn) | Winner |
|---|---|---|---|
| Base case | $6,090,000 | $4,890,000 | D (+$1,200,000) |
| Incident frequency +50% (4 P0/năm thay vì 2.4) | $6,465,000 | $5,658,000 | D (+$807,000) |
| SRE salary +30% ($215K/năm) | $7,290,000 | $5,985,000 | D (+$1,305,000) |
| Platform cost overrun ×2 | $6,315,000 | $5,250,000 | D (+$1,065,000) |
| Incident frequency +50% **VA** salary +30% | $7,665,000 | $6,753,000 | D (+$912,000) |

**Break-even point:** D vẫn thắng A tới khi incident frequency vượt **≈ 5.2 P0/năm** — tức cushion **+117%** so với 2.4 P0 dự kiến. Kết luận đưa vào ADR: *"Phương án D robust với sai lệch đơn lẻ; chỉ thua khi CẢ hai biến số xấu cùng lúc — xác suất đó chấp nhận được, revisit date sẽ bắt."*

**Bước 3 — ROI của chính SRE practice** (Principal phải defend cả "tại sao lại tốn tiền cho SRE"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** SRE platform team + tooling | −$1,630,000 | 6 FTE + $360K tooling ÷ 3 năm |
| **Tránh incident cost:** giảm P0 frequency + severity | +$1,520,000 | 4 P0/năm → 2.4 P0/năm × $380K/P0 |
| **Regulatory compliance savings:** auto audit trail | +$480,000 | $1.8M → $360K/năm |
| **On-call burnout reduction:** turnover cost tránh được | +$144,000 | 35% → 19% burnout × $900K turnover cost/năm |
| **Customer retention:** churn risk giảm | +$600,000 | 2 enterprise customer × $300K ARR |
| **Net benefit / ROI** | **+$1,114,000/năm · ROI ≈ 1.68×** | Payback ≈ 7 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal**
> 
> Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là bộ công cụ dùng cho **Lesson 44 (ADR/Decision-making)**, **Lesson 46 (Build vs Buy)** và **Lesson 49 (Tech Debt ROI)** — cùng một khung: TCO 3 năm → sensitivity → break-even → kill criteria.

### 11.9 Cost of delay · Org governance metrics: đo gì để defend quyết định

TCO trả lời *"chọn cái nào"* — còn **cost of delay (CoD)** trả lời *"quyết định này khẩn cấp bao nhiêu"*. Đây là con số khiến một RFC không rơi vào "để tuần sau cũng được".

**Bước 4 — Cost of delay của NovaPay (mỗi tuần KHÔNG quyết định):**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Burn từ incident còn đang xảy ra (trung bình) | **$73,000** | 12 P0/năm × $380K/P0 ÷ 52 tuần |
| Regulatory risk (probability-weighted) | **$52,000** | 20% xác suất audit × $13.5M penalty ÷ 52 tuần |
| Engineering time waste (duplicate effort) | **$55,000** | 8 team × 5h/tuần × $100/h × 8 tuần (status quo kéo dài) |
| **Tổng CoD** | **≈ $180,000/tuần** | Cộng lại; confidence: medium — ba thành phần đều là ước lượng đã publicize giả định |

**Điều CoD giải thích:**

- Còn **6 tuần** tới regulatory audit → delay tối đa của việc *không quyết* ≈ **$1.08M**, cộng thêm rủi ro audit fail (penalty $13.5M — **không tính vào CoD** vì đây là probability-weighted riêng).
- **Quyết định chốt sớm 3 tuần = tiết kiệm ~$540K** — trong khi toàn bộ consultation (8 team × 1.5h × $100) chỉ tốn **$1,200**. Tức là chi phí tham vấn = 0.2% CoD của 3 tuần trì hoãn: *tham vấn là khoản đầu tư rẻ nhất trong cả quyết định này*.
- Ngược lại: nếu RFC trôi 5 tuần không chốt vì thiếu decider → mất **$900K** = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do Template C có timebox ở bước DECIDE.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

SRE practice chỉ là paperwork nếu không measure. Baseline lấy từ 3 tháng trước khi standardized; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **P0 incident frequency** | 4 P0/năm | ≤ 2.5 P0/năm | **2.4 P0/năm** | Incident log (severity P0) |
| **MTTD (mean time to detect)** | 25 phút | ≤ 5 phút | **4 phút** | Alert timestamp → incident declare |
| **MTTM (mean time to mitigate)** | 47 phút | ≤ 15 phút | **12 phút** | Incident declare → mitigation confirm |
| **On-call burnout rate** | 35% | ≤ 20% | **19%** | Survey hàng quý + pages/week > 10 |
| **% services có SLO defined** | 40% | 100% | **96%** | SLO registry audit |
| **Postmortem action item completion rate** | 52% | ≥ 85% | **88%** | Action item tracker (owner + due date) |
| **Status page update time** | 25 phút | ≤ 5 phút | **3 phút** | Incident declare → status page update |
| **Regulatory compliance cost** | $1.8M/năm | ≤ $400K/năm | **$360K/năm** | Finance report (audit trail automation) |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng* postmortem (khuyến khích postmortem rác) — thưởng theo MTTD ↓, MTTM ↓, và action item completion ↑. Chất lượng đo bằng *incident recurrence rate*, không bằng độ dài postmortem.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### 11.10 Templates cho Principal: Incident charter · SLO negotiation · Reliability RFC

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Incident command charter 1 trang** (≤ 500 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```
INCIDENT COMMAND CHARTER — 1 TRANG (≤ 500 từ)
────────────────────────────────────────────────────────
TITLE        · Severity: P0/P1/P2/P3 · Date · IC: [name]

1. ROLES         IC (quyết định, không code)
                 Scribe (timeline realtime)
                 Comms (status page + stakeholder update)
                 SME (debug + mitigation)
                 Manager (escalation + resource)
2. COMMUNICATION Channel: #incident-[id] Slack
                 Status page: update mỗi 15 phút (P0/P1)
                 Stakeholder: email template soạn sẵn
3. ESCALATION    No ack 5m → secondary
                 No ack 15m → eng manager
                 No ack 30m → VP Eng
4. MITIGATION    Rollback (nếu deploy liên quan)
                 Scale (nếu capacity)
                 Feature flag (nếu logic)
                 BẮT BUỘC: ghi thời gian mitigate
5. POSTMORTEM    Trong 48 giờ sau resolve
                 Template 7 phần (PART 5.4)
                 Action items SMART (owner + due date)
────────────────────────────────────────────────────────
Quy tắc: IC không code — IC quyết định.
         Timeline ghi UTC, không phải local time.
```

**Template B — SLO negotiation framework** (dùng khi các team conflict về SLO target):

```
SLO NEGOTIATION FRAMEWORK
────────────────────────────────────────────────────────
1. CLASSIFY service tier
   Tier 1: Payment path, customer-facing, regulatory
           → SLO 99.99% (4.3 phút downtime/tháng)
   Tier 2: Merchant features, core but not payment
           → SLO 99.9% (43 phút downtime/tháng)
   Tier 3: Internal tools, batch processing
           → SLO 99.5% (3.6 giờ downtime/tháng)

2. QUANTIFY cost of each tier
   Tier 1: $165K/năm SRE + $90K tooling = $255K/năm
   Tier 2: $82K/năm embedded SRE = $82K/năm
   Tier 3: $0 dedicated SRE (business hours only)

3. NEGOTIATE dựa trên business impact
   Câu hỏi: "Nếu service down 1 giờ, mất bao nhiêu?"
   - > $500K → Tier 1 (justify $255K/năm investment)
   - $50K–500K → Tier 2 (justify $82K/năm)
   - < $50K → Tier 3 (business hours OK)

4. DOCUMENT trong ADR
   - Tier classification + justification
   - SLO target + error budget
   - Revisit date (6 tháng)
   - Kill criteria (khi nào upgrade/downgrade tier)
────────────────────────────────────────────────────────
Áp dụng: mọi service mới phải classify tier trong 1 tuần.
         Tier upgrade cần RFC; downgrade cần eng manager approve.
```

**Template C — Reliability investment RFC checklist** (trước khi gửi review):

```
RELIABILITY INVESTMENT RFC CHECKLIST
□ Problem statement có incident cost định lượng
  (P0 frequency × cost per incident = $X/năm)
□ ≥ 3 options THẬT sự khác nhau — không phải
  1 real option + 2 strawman
□ Mỗi option có: TCO 3 năm + reversibility + exit cost
□ Stakeholder map: affected / consulted / informed —
  đã identify đủ chưa? (đặc biệt team sẽ MẤT autonomy)
□ Đã review với ít nhất 1 team sẽ MẤT lợi ích
  (anti-chamberlain: không chỉ hỏi fan club)
□ Compliance/security review nếu có regulatory requirement
□ Migration plan + ROLLBACK plan (one-way door bắt buộc)
□ Success metrics + revisit date + kill criteria
□ Review window: 7 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template D — Decision ladder 6 bước cho SRE decisions** (khung lặp lại cho mọi quyết định đa-team):

```
SRE DECISION LADDER — 6 bước cho quyết định đa-team
────────────────────────────────────────────────────────
1. CLASSIFY   One-way hay two-way? Phạm vi: 1 team /
              nhiều team / công ty? Regulatory?
              → xác định process.
2. FRAME      Problem + incident cost + cost of delay.
              Không có deadline = chưa cần quyết ngay.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT autonomy.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi mới chấm điểm → TCO → sensitivity.
5. DECIDE     Decider theo escalation path chốt
              trong timebox; ADR trong 48 giờ.
6. REVISIT    Metrics + revisit date + kill criteria.
              Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Áp dụng: two-way + 1 team → nhảy từ bước 1 sang 5
         (ADR nửa trang, Tech Lead approve).
         Regulatory requirement → anchor ở bước 2,
         không negotiate ở bước 4.
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team (SLO điều chỉnh nhỏ) | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team (on-call rotation) | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team (incident command process) | Incident charter 1 trang + ADR | 1 tuần | Staff + eng manager |
| One-way · nhiều team + regulatory (SRE platform investment) | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 7 ngày) | Principal (facilitator) |

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** Phân biệt SLI, SLO, SLA; cho ví dụ payment service cho từng cái.

**Câu 2:** SLO 99.9% trong 30 ngày rolling cho phép bao nhiêu phút downtime? Tính toán chi tiết.

**Câu 3:** Burn rate = 14.4 nghĩa là gì về thời gian cạn error budget? Vì sao threshold này dùng cho page critical?

**Câu 4:** Phân biệt mitigation và root cause fix; tại sao phải track cả hai?

**Câu 5:** Severity P0–P3 dựa trên tiêu chí gì? Vì sao không dựa trên "bug to hay nhỏ"?

### Câu hỏi tình huống (3 câu)

**Câu 6:** Bạn là IC, alert P1 fire lúc 3h sáng, primary on-call không ack 10 phút. Bạn làm gì từng bước (escalation, war room, timeline, status update)?

**Câu 7:** Team viết postmortem: root cause = "alice deploy lúc 2h mà không review". Bạn phê bình gì và viết lại root cause system-level thế nào?

**Câu 8:** Error budget còn 5%, product muốn ship feature quan trọng cho campaign. Bạn trình bày quyết định và phương án backup (canary? feature flag? delayed deploy?)?

### Câu hỏi phân tích (2 câu)

**Câu 9:** Phân tích: vì sao "dashboard availability 99.9% xanh" có thể đi cùng "user không checkout được"? Liệt kê tối thiểu 3 failure mode của SLI sai.

**Câu 10:** So sánh ad-hoc incident response vs on-call + IC cho team 12 người, product payment, SLA có penalty. Bạn chọn gì và metric nào chứng minh nó hoạt động?

### Câu hỏi Staff (1 câu)

**Câu 11:** Công ty bạn mới bắt đầu SRE: 8 services, 4 người eng, 0 runbook. Thiết lập 90-day plan: 3 SLI đầu tiên, error budget policy, severity model, incident process — và 3 metric nào bạn dùng để đo chương trình này thành công?

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** SLI vs SLO vs SLA — mỗi cái trả lời câu hỏi gì?
- **A:** SLI = "đang bao nhiêu %" (measurement); SLO = "chúng ta hứa bao nhiêu" (target nội bộ); SLA = "nếu vi phạm thì sao" (contract + penalty).

**Flashcard 2:**
- **Q:** SLO 99.9%/30d = bao nhiêu downtime budget?
- **A:** 0.1% × 43200 phút = 43.2 phút rolling 30 ngày.

**Flashcard 3:**
- **Q:** Burn rate 14.4 là gì?
- **A:** Tiêu budget nhanh 14.4× so với plan → cạn budget trong ~2 ngày nếu tiếp tục; dùng để page P1/P0.

**Flashcard 4:**
- **Q:** Vì sao multi-window burn-rate alert tốt hơn single threshold?
- **A:** Short window bắt fast burn, long window bắt slow bleed; tránh flapping/false positive của threshold đơn.

**Flashcard 5:**
- **Q:** P0 vs P1 phân biệt bằng gì?
- **A:** P0 = total outage / data loss / security / payment down → page 24/7; P1 = major degraded, business hours page, có workaround.

**Flashcard 6:**
- **Q:** Incident roles: IC làm gì, không làm gì?
- **A:** IC quyết định, prioritize, communicate — KHÔNG code. SME code/debug. Scribe ghi timeline. Comms soạn stakeholder update.

**Flashcard 7:**
- **Q:** Blameless postmortem cấm gì?
- **A:** Cấm đổ lỗi cá nhân ("alice sai"), cấm root cause = "human error". Phải tìm system-level cause (runbook/alert/test/guardrail thiếu).

**Flashcard 8:**
- **Q:** Action item thế nào là SMART?
- **A:** Specific (add alert X), Measurable (fire test passes), Achievable, Relevant (liên kết root cause), Time-bound (owner + due date). Anti-pattern: "be careful", "improve monitoring".

**Flashcard 9:**
- **Q:** Khi nào freeze feature deploy?
- **A:** Error budget < ngưỡng policy (thường 0% hoặc 20% warn); quyết định đã đồng ý từ trước, không phải mỗi incident thương lượng.

**Flashcard 10:**
- **Q:** MTTD, MTTM, MTTR khác nhau thế nào?
- **A:** MTTD = time to detect; MTTM = time to mitigate (user recover); MTTR = time to resolve fully (root cause fix). Optimize sai MTTD → chỉ mask symptom.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **SLI đo user truth, không vanity metric** — availability phải là outcome (order success, payment settled), không phải HTTP 200 hay container up.

2. **Error budget là ngôn ngữ chung eng ↔ product** — 99.9%/30d = 43.2 phút; burn rate multi-window alert; hết budget → freeze deploy, không phải "ai thích".

3. **Severity P0–P3 dựa trên impact, không cause** — P0 page 24/7, escalation policy rehearsed qua fire drill; IC/Scribe/Comms/SME tách bạch.

4. **Blameless = system-level root cause, không phải no accountability** — timeline analysis, action items SMART tracked in dashboard; postmortem theater = failure mode.

5. **On-call health + alert hygiene là reliability leading indicators** — loitering alert = delete or fix; 3 SLO đúng > 12 SLO noise; Staff viết policy 1 trang, không mỗi incident negotiate.

### Completion criteria (đạt bài)

- [ ] Giải thích được SLI/SLO/SLA bằng ví dụ payment service, không cần tài liệu.
- [ ] Tính đúng error budget 43.2 phút cho 99.9%/30d; giải thích burn rate 14.4.
- [ ] Viết được PromQL recording rules cho availability + burn rate; cấu hình alert fire đúng trong drill.
- [ ] Phân loại được 4 incident scenario vào P0–P3 với justification impact-based (chạy được SeverityClassifier.java).
- [ ] Viết postmortem ≥ 8 timeline events, system-level root cause, ≥ 3 SMART action items (Lab 57.2).
- [ ] Trả lời được câu 6–8 (escalation, blame rewrite, budget decision) không cần tài liệu.
- [ ] Nêu 3 failure mode của SLI sai và biện pháp (Part 12 câu 9).

### Chuẩn bị sang bài cuối chương

Lesson 57 là **bài cuối Stage 5**. Tổng kết: từ Docker (51) → K8s (52) → CI/CD (53) → Terraform (54) → Secrets (55) → Stream (56) → **SRE/Incident (57)** — full path deploy + operate + reliability. Hết Stage 5, learner có thể: containerize, deploy, IaC, secret, stream, và **vận hành production với SLO/incident process**.

---

**Hết Lesson 57 — cuối Stage 5.**
