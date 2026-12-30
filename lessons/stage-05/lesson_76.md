# Lesson 76 — FinOps & Capacity Planning: Right-sizing, Cost Anomaly, Reserved Instances, Forecasting

> **Stage 5 · Module: Cloud & Platform Engineering · Bài 76 · 90–120 phút**
> **Bài trước:** lesson_75.html (Multi-tenancy & SaaS) · **Bài sau:** lesson_77.html (Search Systems Internals)
> **Ngôn ngữ:** Tiếng Việt · Python 3 + TypeScript + Java 17 (code chạy thật)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Hiểu FinOps framework 3 pha (**Inform → Optimize → Operate**) và 6 nguyên tắc (team accountability, business value, centralized team, accessible reports, business-driven decisions, variable cost model).
2. Nắm **Right-sizing methodology**: metrics (CPU/MEM/network/disk IOPS), phân tích p50/p95/p99, target CPU ~70% average, phát hiện over/under-provisioned.
3. Phân biệt **RI** (1/3yr, All/Partial/No Upfront), **Savings Plans** (Compute vs EC2-instance), **Spot** (70–90% discount) — break-even analysis, coverage vs utilization.
4. Xây **Cost Anomaly Detection**: baseline bằng moving average + MAD, alerting PagerDuty/Slack, RCA workflow.
5. Forecasting capacity 3 phương pháp: **Holt-Winters**, **driver-based**, **ML (Prophet/LSTM)** — chọn theo data availability, MAPE target < 15%.
6. Thiết kế **FinOps platform**: tagging strategy (mandatory tags), showback/chargeback, budget alerts, approval workflow.

**Prerequisites:**

- Bài 75 (Multi-tenancy & SaaS), cloud cơ bản (EC2/S3/RDS/VPC), Python/pandas, SQL, auto-scaling.

**Liên hệ bài trước:** Bài 75 — "multi-tenancy quyết định cách share resource"; bài này — "FinOps quyết định cách đo lường, tối ưu chi phí của resource đó ở cấp business".

**Liên hệ bài sau:** Bài 77 (Search Internals) là workload cụ thể FinOps sẽ optimize (index size, query latency, compute trade-off).

**Checklist objectives:**

- [ ] Giải thích được FinOps 3 phases + 6 principles
- [ ] Chạy được 4 scripts Python/TypeScript trong PART 3
- [ ] Tính được break-even cho RI 1yr và 3yr
- [ ] Phân biệt được MAD vs Z-score cho anomaly detection
- [ ] Chọn đúng commitment model cho 3 workload khác nhau
- [ ] Thiết kế được tagging strategy cho org 15 teams

---

## PART 2 — Problem First

### Tình huống mở đầu

SaaS company, monthly AWS bill **$450,000**. CFO yêu cầu giảm 30% trong 6 tháng, giữ SLA 99.9%, p99 < 200ms. Điều tra phát hiện:

- 60% EC2 average CPU < 15%; 40% RDS over-provisioned (IOPS provisioned 5x actual)
- Toàn bộ On-Demand, không RI/Savings Plans
- Không tagging → không biết team nào spend bao nhiêu
- Không budget alerts → phát hiện spike $80k sau 3 ngày
- Data transfer chiếm 22% bill, không ai monitor

**Câu hỏi mở bài (Socratic):**

> **"Nếu bạn không thể đo chi phí theo team/product, bạn không thể optimize nó. FinOps bắt đầu từ đâu?"**

Các câu hỏi cụ thể:

- Tại sao 60% instances over-provisioned — mindset "safety margin" hay lack of visibility?
- Tại sao không dùng RI/Savings Plans — fear of commitment hay không có forecasting?
- Làm sao phát hiện spike $80k trong < 1 giờ thay vì 3 ngày?
- Allocate cost cho 15 teams khi shared resources (RDS, S3, NAT) không có tagging?
- Forecast 6 tháng tới cần bao nhiêu capacity nếu user growth 20% MoM?

**Motivation:** Cloud bill là #1/#2 expense của tech companies. FinOps không phải "tiết kiệm" mà là **spending well**. Principal engineer phải hiểu FinOps vì: (1) architecture bạn design quyết định 80% chi phí, (2) bạn approve PRs có cost implications, (3) bạn chịu P&L của product.

---

## PART 3 — Runnable Code First

### Overview

FinOps toolkit ~400 dòng Python + TypeScript:

1. **Cost Anomaly Detector** (Python) — MAD-based
2. **Right-sizing Recommender** (Python) — p95 metrics
3. **RI Break-even Calculator** (TypeScript) — commitment analysis
4. **Capacity Forecaster** (Python) — Holt-Winters

### Code 1 — Cost Anomaly Detector (Python) — `cost_anomaly.py`

```python
"""Cost Anomaly Detection using Median Absolute Deviation (MAD)."""
import numpy as np
from dataclasses import dataclass
from typing import List, Tuple

@dataclass
class CostPoint:
    timestamp: int
    amount: float
    service: str
    account: str

class CostAnomalyDetector:
    def __init__(self, window_days: int = 30, threshold_sigma: float = 3.5):
        self.window_days = window_days
        self.threshold_sigma = threshold_sigma
        self.history: List[CostPoint] = []

    def add_point(self, point: CostPoint) -> None:
        self.history.append(point)

    def _mad(self, values: np.ndarray) -> Tuple[float, float]:
        """Median Absolute Deviation — robust to outliers."""
        median = np.median(values)
        mad = np.median(np.abs(values - median))
        return median, mad

    def detect_anomalies(self, service: str, days: int = 7) -> List[Tuple[CostPoint, float]]:
        pts = [p for p in self.history if p.service == service]
        if len(pts) < self.window_days:
            return []
        cutoff = pts[-1].timestamp - days * 86400
        baseline = np.array([p.amount for p in pts if p.timestamp < cutoff])
        recent = [p for p in pts if p.timestamp >= cutoff]
        if len(baseline) < 7:
            return []
        median, mad = self._mad(baseline)
        # 1.4826 scales MAD to be comparable to standard deviation for normal distribution
        sigma = 1.4826 * mad if mad > 0 else 1e-6
        anomalies = []
        for p in recent:
            z = abs(p.amount - median) / sigma
            if z >= self.threshold_sigma:
                anomalies.append((p, z))
        return sorted(anomalies, key=lambda x: -x[1])

if __name__ == "__main__":
    import random
    random.seed(42)
    d = CostAnomalyDetector(window_days=30, threshold_sigma=3.5)
    base = 1700000000  # ~2023-12-01 epoch
    for day in range(60):
        amount = 100 + random.gauss(0, 10)
        d.add_point(CostPoint(base + day * 86400, amount, "EC2", "prod"))
    # Inject a spike at day 55
    d.history[55] = CostPoint(base + 55 * 86400, 500.0, "EC2", "prod")
    print("=== Anomalies detected (service=EC2, last 7 days) ===")
    for p, z in d.detect_anomalies("EC2", days=7):
        print(f"Day {(p.timestamp - base) // 86400}: ${p.amount:.2f} (z-score={z:.2f})")
```

**Cách chạy:**

```bash
pip install numpy
python cost_anomaly.py
```

**Expected output:**

```
=== Anomalies detected (service=EC2, last 7 days) ===
Day 55: $500.00 (z-score=51.87)
```

### Code 2 — Right-sizing Recommender (Python) — `right_sizing.py`

```python
"""Right-sizing recommender based on utilization p95 metrics."""
from dataclasses import dataclass

@dataclass
class InstanceMetrics:
    instance_id: str
    instance_type: str
    vcpus: int
    memory_gb: float
    cpu_avg: float
    cpu_p95: float
    cpu_p99: float
    mem_avg: float
    mem_p95: float
    network_mbps_avg: float
    monthly_cost: float

# AWS us-east-1 on-demand pricing (approximate, Nov 2026)
INSTANCE_TYPES = {
    "t3.micro":   {"vcpus": 2, "mem_gb": 1,  "cost_hr": 0.0104},
    "t3.small":   {"vcpus": 2, "mem_gb": 2,  "cost_hr": 0.0208},
    "t3.medium":  {"vcpus": 2, "mem_gb": 4,  "cost_hr": 0.0416},
    "m5.large":   {"vcpus": 2, "mem_gb": 8,  "cost_hr": 0.096},
    "m5.xlarge":  {"vcpus": 4, "mem_gb": 16, "cost_hr": 0.192},
    "m5.2xlarge": {"vcpus": 8, "mem_gb": 32, "cost_hr": 0.384},
    "r5.xlarge":  {"vcpus": 4, "mem_gb": 32, "cost_hr": 0.252},
}

class RightSizingRecommender:
    def __init__(self, cpu_target: float = 70.0, mem_target: float = 75.0):
        self.cpu_target = cpu_target  # target CPU p95 utilization %
        self.mem_target = mem_target  # target MEM p95 utilization %

    def recommend(self, m: InstanceMetrics) -> dict:
        # Required vCPUs to keep p95 CPU at target utilization
        req_vcpu = max(1, int((m.cpu_p95 / 100) * m.vcpus / (self.cpu_target / 100)))
        # Required memory to keep p95 MEM at target utilization
        req_mem = (m.mem_p95 / 100) * m.memory_gb / (self.mem_target / 100)
        # Find cheapest instance that meets both requirements
        candidates = []
        for t, s in INSTANCE_TYPES.items():
            if s["vcpus"] >= req_vcpu and s["mem_gb"] >= req_mem:
                candidates.append((t, s, s["cost_hr"] * 730))  # 730 hrs/month
        if not candidates:
            return {"action": "NO_FIT", "current": m.instance_type}
        candidates.sort(key=lambda x: x[2])
        t, _, cost = candidates[0]
        return {
            "current": m.instance_type,
            "recommended": t,
            "current_cost": m.monthly_cost,
            "recommended_cost": cost,
            "monthly_savings": m.monthly_cost - cost,
            "savings_pct": (m.monthly_cost - cost) / m.monthly_cost * 100 if m.monthly_cost else 0,
        }

if __name__ == "__main__":
    r = RightSizingRecommender(cpu_target=70, mem_target=75)
    # m5.2xlarge running at 15% CPU p95, 30% MEM p95 — massively over-provisioned
    m = InstanceMetrics(
        instance_id="i-abc123", instance_type="m5.2xlarge",
        vcpus=8, memory_gb=32,
        cpu_avg=8, cpu_p95=15, cpu_p99=25,
        mem_avg=20, mem_p95=30,
        network_mbps_avg=5, monthly_cost=280.0,
    )
    rec = r.recommend(m)
    print(f"Current: {rec['current']} -> Recommended: {rec['recommended']}")
    print(f"Savings: ${rec['monthly_savings']:.2f}/mo ({rec['savings_pct']:.1f}%)")
```

**Cách chạy:**

```bash
python right_sizing.py
```

**Expected output:**

```
Current: m5.2xlarge -> Recommended: m5.xlarge
Savings: $139.84/mo (49.9%)
```

### Code 3 — RI Break-even Calculator (TypeScript) — `ri_break_even.ts`

```typescript
interface InstancePricing {
    onDemandHourly: number;
    ri1yrUpfront: number;
    ri3yrUpfront: number;
}

const PRICING: Record<string, InstancePricing> = {
    "m5.xlarge":  { onDemandHourly: 0.192, ri1yrUpfront: 1012, ri3yrUpfront: 1839 },
    "m5.2xlarge": { onDemandHourly: 0.384, ri1yrUpfront: 2024, ri3yrUpfront: 3678 },
    "r5.xlarge":  { onDemandHourly: 0.252, ri1yrUpfront: 1331, ri3yrUpfront: 2416 },
};

function calculateBreakEven(type: string, hoursPerMonth: number = 730) {
    const p = PRICING[type];
    if (!p) throw new Error("Unknown instance type: " + type);
    const odMonthly = p.onDemandHourly * hoursPerMonth;
    return [
        {
            term: "1yr",
            breakEvenMonths: p.ri1yrUpfront / odMonthly,
            savings1yr: odMonthly * 12 - p.ri1yrUpfront,
            savings3yr: odMonthly * 36 - p.ri1yrUpfront * 3,
        },
        {
            term: "3yr",
            breakEvenMonths: p.ri3yrUpfront / odMonthly,
            savings1yr: odMonthly * 12 - p.ri3yrUpfront / 3,
            savings3yr: odMonthly * 36 - p.ri3yrUpfront,
        },
    ];
}

console.log("=== m5.xlarge RI Break-even ===");
for (const r of calculateBreakEven("m5.xlarge")) {
    console.log(
        `${r.term}: break-even ${r.breakEvenMonths.toFixed(1)} months, ` +
        `3yr save $${r.savings3yr.toFixed(0)}`
    );
}
```

**Cách chạy:**

```bash
npx tsx ri_break_even.ts
# hoặc
npx ts-node ri_break_even.ts
```

**Expected output:**

```
=== m5.xlarge RI Break-even ===
1yr: break-even 7.2 months, 3yr save $2010
3yr: break-even 13.1 months, 3yr save $3207
```

### Code 4 — Capacity Forecaster Holt-Winters (Python) — `capacity_forecast.py`

```python
"""Additive Holt-Winters for daily cost forecasting with weekly seasonality."""
import numpy as np

class HoltWintersForecaster:
    def __init__(self, alpha: float = 0.3, beta: float = 0.1,
                 gamma: float = 0.2, season_length: int = 7):
        self.alpha = alpha    # level smoothing
        self.beta = beta      # trend smoothing
        self.gamma = gamma    # seasonal smoothing
        self.S = season_length

    def fit(self, data):
        # Initialize level as mean of first season
        level = np.mean(data[:self.S])
        # Initialize trend as avg change per period in first 2 seasons
        trend = (np.mean(data[self.S:2 * self.S]) - level) / self.S
        # Initialize seasonal components
        seasonal = [data[i] - level for i in range(self.S)]
        for t in range(self.S, len(data)):
            i = t % self.S
            new_level = self.alpha * (data[t] - seasonal[i]) + (1 - self.alpha) * (level + trend)
            new_trend = self.beta * (new_level - level) + (1 - self.beta) * trend
            seasonal[i] = self.gamma * (data[t] - new_level) + (1 - self.gamma) * seasonal[i]
            level, trend = new_level, new_trend
        return level, trend, seasonal

    def forecast(self, data, horizon: int):
        level, trend, seasonal = self.fit(data)
        n = len(data)
        preds = [level + h * trend + seasonal[(n + h - 1) % self.S]
                 for h in range(1, horizon + 1)]
        # Residual std for confidence interval
        resid = [data[t] - level - trend - seasonal[(t - 1) % self.S]
                 for t in range(self.S, n)]
        sigma = np.std(resid)
        lower = [v - 2 * sigma for v in preds]
        upper = [v + 2 * sigma for v in preds]
        return preds, lower, upper

if __name__ == "__main__":
    np.random.seed(42)
    # 60 days of daily cost: baseline 1000 + 5/day trend + weekly pattern + noise
    weekly_pattern = [0, 0, 0, 0, 50, 100, -50]  # Fri/Sat peak, Sun dip
    data = [1000 + 5 * d + weekly_pattern[d % 7] + np.random.normal(0, 30)
            for d in range(60)]
    f, lo, hi = HoltWintersForecaster().forecast(data, 14)
    print("=== 14-day cost forecast (95% CI) ===")
    for i, (v, l, h) in enumerate(zip(f, lo, hi)):
        print(f"Day {61 + i}: ${v:.0f} (95% CI ${l:.0f} - ${h:.0f})")
```

**Cách chạy:**

```bash
pip install numpy
python capacity_forecast.py
```

**Expected output (approximate):**

```
=== 14-day cost forecast (95% CI) ===
Day 61: $1368 (95% CI $1167 - $1569)
Day 62: $1425 (95% CI $1224 - $1626)
Day 63: $1303 (95% CI $1103 - $1504)
...
Day 74: $1411 (95% CI $1211 - $1612)
```

---

## PART 4 — First Principles

1. **Variable cost model là advantage, không phải risk.** On-Demand (flexible, đắt) vs RI (commit 1–3yr, discount 30–70%) vs Spot (interruptible, 70–90% discount). Mỗi workload có "commitment tolerance": batch → Spot, steady-state DB → RI, dev → On-Demand/auto-stop.

2. **Unit economics > total cost.** $450k/tháng vô nghĩa nếu không biết cost per order / per MAU / per GB. Optimize unit economics — user growth 10x với cost 10x là OK nếu unit economics giữ nguyên.

3. **Tagging là foundation của accountability.** Không tagging → không accountability → không optimization. Mandatory tags: `team`, `product`, `environment`, `cost-center`, `owner`; untagged dev → auto-terminate sau 7 ngày.

4. **Forecasting accuracy > precision.** Target ±15% ở 3 tháng. Combine time-series (baseline) + driver-based (business growth) + ML (anomaly/complex pattern).

5. **Cost là architectural decision.** 80% chi phí cloud được quyết định ở design phase: chọn serverless vs containers, chọn region, chọn data store, chọn replication factor. Principal engineer phải review cost impact trong ADR (Architecture Decision Record).

6. **Showback before chargeback.** Bắt đầu bằng visibility (showback dashboard cho mỗi team) trước khi trừ budget (chargeback). Chargeback mà không có trust → political friction, team gaming metrics.

---

## PART 5 — Deep Technical Exploration

### 5.1 Right-sizing methodology (5 bước)

**Step 1: Thu thập ≥30 ngày metrics**

- CPU: avg, p50, p95, p99 (CloudWatch `CPUUtilization`)
- Memory: cần CloudWatch Agent (EC2 không expose memory mặc định)
- Network: `NetworkIn`/`NetworkOut` Mbps
- Disk: `EBSReadOps`/`EBSWriteOps`, `EBSByteBalance%`
- App-level: p99 latency, error rate, queue depth

**Step 2: Phân tích thresholds**

| Metric | Threshold | Action |
|--------|-----------|--------|
| CPU p99 < 30% | Over-provisioned | DOWNSIZE |
| CPU p99 > 85% | Under-provisioned | UPSIZE hoặc scale-out |
| MEM p95 > 90% | OOM risk | UPSIZE memory hoặc optimize heap |
| Network p99 > 80% baseline | Bottleneck | Switch to N-series hoặc optimize payload |
| Disk IOPS p99 > 80% provisioned | IO bound | Switch to io2 hoặc increase IOPS |

**Step 3: Decision tree theo workload type**

- CPU-bound (compute-heavy, ML inference) → **C-series** (c6i, c7g)
- Memory-bound (Java heap, in-memory cache) → **R-series** (r6i, r7g)
- Network-bound (high throughput, video streaming) → **N-series** (n1, nt1)
- GPU (ML training, rendering) → **P/G/Inf-series** (p4d, g5, inf2)
- General purpose (balanced) → **M-series** (m6i, m7g)

**Step 4: Safety margins theo environment**

- Production: CPU p95 target = 70%, MEM p95 = 75%
- Staging: CPU p95 = 80%, MEM p95 = 85%
- Dev: CPU avg = 50%, có thể auto-stop off-hours

**Step 5: Validate staging 7 ngày trước khi apply**

- Deploy recommendation lên staging mirror
- Run production-like load test
- Verify: p99 latency không tăng > 10%, error rate không tăng
- Có rollback plan (giữ old instance type 48h sau change)

### 5.2 RI & Savings Plans deep dive

| Type | Discount | Flexibility | Use case |
|------|----------|-------------|----------|
| **Standard RI All Upfront** | 40–60% | Thấp (lock instance type/region/OS) | Steady-state DB, core API |
| **Convertible RI** | 20–30% | Medium (đổi family) | Workload evolving, roadmap chưa rõ |
| **Compute Savings Plan** | 30–50% | Cao (any EC2/Fargate/Lambda) | Mixed workloads, multi-region |
| **EC2-instance Savings Plan** | 40–60% | Medium (lock family/region) | Single-family, predictable |
| **Spot** | 70–90% | Interruptible (2-min warning) | Batch, CI, ML training, stateless |

**Break-even formula:**

```
Break-even (months) = Upfront / (On-Demand monthly - RI monthly)
```

Ví dụ m5.xlarge: OD $140/mo, 1yr all upfront $1012 (no hourly) → break-even = 1012/140 = **7.2 tháng**. Nếu workload chạy > 7.2 tháng → có lời.

**Coverage vs Utilization — hai metric khác nhau:**

- **Coverage** = % On-Demand hours được cover bởi RI/SP. Target: 70–80%.
- **Utilization** = % RI/SP hours thực sự dùng. Target: > 95%.
- Low utilization (< 80%) → bán RI trên Marketplace hoặc downgrade commitment.

**Rule of thumb:**

- > 12 tháng steady → RI 1yr hoặc EC2-instance SP
- > 24 tháng steady → RI 3yr hoặc Compute SP
- Uncertain → Savings Plan (flexible hơn RI)
- < 6 tháng → On-Demand hoặc Spot

### 5.3 Spot strategy

**Phù hợp cho:**

- Batch processing (EMR, Glue, self-hosted CI runners)
- ML training (checkpointing mỗi 10–15 phút)
- Rendering, video encoding
- Stateless microservices (có thể restart nhanh)

**Handling interruption:**

```bash
# Poll IMDS every 5s for spot interruption notice
curl -s http://169.254.169.254/latest/meta-data/spot/instance-action
# Returns: {"action": "terminate", "time": "2026-12-23T10:15:00Z"}
# → graceful shutdown: drain connections, save state, exit 0
```

**Fleet strategy:**

- Diversify 5–10 instance types + AZs (giảm correlation risk)
- `capacity-optimized` allocation (chọn pool có capacity cao nhất)
- On-Demand baseline 20–30% cho critical path
- Mixed Instances Policy trong ASG: Spot + OD fallback

### 5.4 Cost Anomaly pipeline

**Architecture:**

```
Cost Explorer API (hourly) → Lambda → DynamoDB (time series)
    → MAD detector → SNS → PagerDuty/Slack
```

**Algorithms so sánh:**

| Algorithm | Pros | Cons |
|-----------|------|------|
| Z-score | Đơn giản, nhanh | Sensitive với outliers trong baseline |
| **MAD** | Robust, không bị skew | Cần đủ data (≥30 days) |
| STL seasonal decomposition | Handle seasonality tốt | Phức tạp hơn |
| Isolation Forest / Autoencoder | Detect complex patterns | Cần training data, drift risk |

**Thresholds & severity:**

- z > 2σ → log (info)
- z > 3.5σ → Slack warning (team owner)
- z > 5σ → PagerDuty + auto-RCA

**Auto-RCA workflow:**

1. Group anomaly by service/region/tag → tìm top contributor
2. Query CloudTrail: có resource mới tạo trong window?
3. Query CloudWatch: traffic spike? error rate tăng?
4. Post RCA summary to Slack với link tới dashboard

### 5.5 Forecasting methods

**1. Holt-Winters (triple exponential smoothing)**

- 3 components: level, trend, seasonal
- Phù hợp: stable workload có seasonality (daily/weekly)
- Tham số: α (level), β (trend), γ (seasonal) — tune bằng grid search

**2. Driver-based forecasting**

- Regression: `cost = a * DAU + b * orders + c`
- Phù hợp: khi cost tied to business metrics
- Cần business metrics pipeline (DAU, orders, active tenants)

**3. ML-based (Prophet / LSTM)**

- Prophet: multiple seasonality + holidays, tự động detect changepoints
- LSTM: complex non-linear patterns, cần nhiều data (≥1 năm)
- Phù hợp: large org với complex workload mix

**Evaluation metrics:**

- **MAPE** (Mean Absolute Percentage Error) < 15% = good
- **RMSE** (Root Mean Square Error) — absolute $ error
- **Bias** — systematic over/under-forecast (dangerous cho capacity planning)

**Ensemble approach:**

- Combine 3 methods với weighted average
- Weight by recent accuracy (inverse MAPE)
- Update weights monthly

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — FinOps 3 phases (lifecycle)

```mermaid
graph TB
    subgraph INFORM["INFORM — Visibility"]
        I1[Cost Allocation<br/>tagging, showback]
        I2[Benchmarking<br/>unit economics]
        I3[Budgeting<br/>forecast, alerts]
    end
    subgraph OPTIMIZE["OPTIMIZE — Efficiency"]
        O1[Resource<br/>right-sizing]
        O2[Rate<br/>RI, SP, Spot]
        O3[Architecture<br/>serverless, cache]
    end
    subgraph OPERATE["OPERATE — Culture"]
        OP1[Continuous<br/>Improvement]
        OP2[Automation<br/>auto-stop, auto-scale]
        OP3[Governance<br/>policies, SCP]
    end
    INFORM --> OPTIMIZE --> OPERATE --> INFORM
    style INFORM fill:#e1f5fe
    style OPTIMIZE fill:#fff3e0
    style OPERATE fill:#e8f5e9
```

### Diagram 2 — Right-sizing decision tree

```mermaid
graph TD
    A[Collect 30-day metrics] --> B{CPU p99 < 30%?}
    B -->|Yes| C[Over-provisioned]
    C --> D{MEM p95 < 60%?}
    D -->|Yes| E[Downsize 1-2 families]
    D -->|No| F[Memory bottleneck<br/>keep or upsize MEM]
    B -->|No| G{CPU p99 > 85%?}
    G -->|Yes| H[Under-provisioned]
    H --> I{Horizontal scale<br/>possible?}
    I -->|Yes| J[Add instances<br/>keep type]
    I -->|No| K[Upsize to next family]
    G -->|No| L[Right-sized]
    L --> M{Network/Disk bound?}
    M -->|Yes| N[Switch optimized family<br/>N-series / io2]
    M -->|No| O[Maintain current]
    style C fill:#ffcdd2
    style H fill:#ffcdd2
    style L fill:#c8e6c9
```

### Diagram 3 — RI/SP decision flow

```mermaid
graph TD
    A[Workload analysis] --> B{Steady-state<br/>24/7?}
    B -->|No| C[On-Demand<br/>+ auto-stop off-hours]
    B -->|Yes| D{Predictable<br/>> 12 months?}
    D -->|No| E[On-Demand<br/>or short-term RI]
    D -->|Yes| F{Instance family<br/>stable?}
    F -->|Yes| G[EC2-instance SP<br/>40-60% discount]
    F -->|No| H[Compute SP<br/>30-50% discount]
    B -->|Yes| I{Interruptible<br/>OK?}
    I -->|Yes| J{Can handle<br/>2-min warning?}
    J -->|Yes| K[Spot<br/>70-90% discount]
    J -->|No| L[On-Demand<br/>+ auto-scaling]
    I -->|No| G
    style K fill:#c8e6c9
    style G fill:#fff9c4
    style H fill:#fff9c4
    style C fill:#ffcdd2
```

### Diagram 4 — Anomaly detection pipeline

```mermaid
sequenceDiagram
    participant CE as Cost Explorer
    participant L as Lambda (hourly)
    participant DB as DynamoDB
    participant MAD as MAD Detector
    participant SNS as SNS Topic
    participant PD as PagerDuty/Slack
    CE->>L: GetCostAndUsage (hourly)
    L->>DB: PutItem (timestamp, amount, tags)
    L->>MAD: Trigger analysis
    MAD->>DB: Query last 30 days
    MAD->>MAD: Compute baseline (median, MAD)
    MAD->>MAD: Compare recent vs baseline
    alt z-score > 5σ
        MAD->>SNS: Publish CRITICAL
        SNS->>PD: Page on-call
        PD->>PD: Auto-RCA (CloudTrail + CloudWatch)
    else z-score > 3.5σ
        MAD->>SNS: Publish WARNING
        SNS->>PD: Slack #finops-alerts
    else z-score < 3.5σ
        MAD->>DB: Log only
    end
```

### Diagram 5 — Forecasting ensemble

```mermaid
graph LR
    A[Raw cost data<br/>90+ days] --> B[Split]
    B --> C[Time-series<br/>Holt-Winters]
    B --> D[Driver-based<br/>cost = f DAU, orders]
    B --> E[ML<br/>Prophet/LSTM]
    C --> F[Ensemble<br/>weighted avg]
    D --> F
    E --> F
    F --> G[Forecast ±15%<br/>30-90 days]
    G --> H[Capacity plan]
    G --> I[RI purchase<br/>decision]
    G --> J[Budget<br/>allocation]
    style F fill:#fff9c4
    style G fill:#c8e6c9
```

---

## PART 7 — Real-World Engineering

### Case study: Spotify FinOps maturity

Spotify engineering blog chia sẻ hành trình từ "every team manages own AWS" sang centralized FinOps team với 4 pillars:

1. **Mandatory tagging qua Terraform policy** — mọi module phải pass `default_tags` (team, squad, product, environment); SCP deny tạo resource thiếu tag.
2. **Showback dashboard per squad** — Grafana + AWS CUR (Cost and Usage Report), mỗi squad thấy cost của mình vs industry benchmark.
3. **Auto-right-sizing pipeline** — chạy weekly trên ECS services: đọc CloudWatch p95 → đề xuất → Slack approval → apply. Acceptance rate 78%.
4. **Savings Plans coverage 85%** cho steady-state, Spot cho batch data pipelines.

**Kết quả:** 30% cost reduction trong 9 tháng, unit cost per stream giảm 40%.

### Production patterns

**Pattern 1: Tag enforcement**

```hcl
# Terraform — default_tags ở provider level
provider "aws" {
  region = "us-east-1"
  default_tags {
    tags = {
      team        = var.team
      product     = var.product
      environment = var.environment
      cost-center = var.cost_center
      owner       = var.owner
      managed-by  = "terraform"
    }
  }
}

# AWS SCP — deny create resource without mandatory tags
{
  "Sid": "DenyUntaggedResources",
  "Effect": "Deny",
  "Action": "ec2:RunInstances",
  "Resource": "*",
  "Condition": {
    "Null": {"aws:RequestTag/team": "true"}
  }
}
```

**Pattern 2: Budget alerts with forecasting**

```yaml
# AWS Budgets — 3 thresholds + forecasting alert
Budget:
  BudgetName: prod-monthly
  BudgetLimit: $150,000
  TimeUnit: MONTHLY
  BudgetType: COST
Notifications:
  - Notification:
      ComparisonOperator: GREATER_THAN
      Threshold: 50
      ThresholdType: PERCENTAGE
      NotificationType: ACTUAL
    Subscribers:
      - SubscriptionType: SNS
        Address: arn:aws:sns:us-east-1:123:finops-alerts
  - Notification:
      ComparisonOperator: GREATER_THAN
      Threshold: 80
      ThresholdType: PERCENTAGE
      NotificationType: ACTUAL
    Subscribers:
      - SubscriptionType: SNS
        Address: arn:aws:sns:us-east-1:123:finops-critical
  - Notification:
      ComparisonOperator: GREATER_THAN
      Threshold: 100
      ThresholdType: PERCENTAGE
      NotificationType: FORECASTED  # projected spend > budget
    Subscribers:
      - SubscriptionType: SNS
        Address: arn:aws:sns:us-east-1:123:finops-forecast
```

**Pattern 3: Auto-stop dev instances**

```python
# Lambda + EventBridge — stop dev instances 19:00-07:00 + weekends
import boto3

def lambda_handler(event, context):
    ec2 = boto3.client('ec2')
    # Find running dev instances
    resp = ec2.describe_instances(
        Filters=[
            {'Name': 'instance-state-name', 'Values': ['running']},
            {'Name': 'tag:environment', 'Values': ['dev', 'sandbox']},
        ]
    )
    instance_ids = []
    for r in resp['Reservations']:
        for i in r['Instances']:
            # Skip if tagged 'auto-stop=false'
            tags = {t['Key']: t['Value'] for t in i.get('Tags', [])}
            if tags.get('auto-stop', 'true').lower() == 'false':
                continue
            instance_ids.append(i['InstanceId'])
    if instance_ids:
        ec2.stop_instances(InstanceIds=instance_ids)
        print(f"Stopped {len(instance_ids)} dev instances: {instance_ids}")
    return {'stopped': len(instance_ids)}
# Savings: ~60% dev spend (40 hrs/week off vs 168 hrs)
```

**Pattern 4: Cost-aware CI**

- GitHub Actions self-hosted runners trên Spot instances
- Queue dài (> 5 jobs waiting) → fallback On-Demand để không block developers
- Cache dependencies (npm, Maven) trên EBS snapshot → giảm data transfer

**Pattern 5: Data transfer optimization**

- VPC endpoints cho S3/DynamoDB (giảm NAT Gateway costs — $0.01/GB → $0.00)
- CloudFront cho egress (cache at edge, giảm origin egress 50–70%)
- Compress payloads (gzip, brotli) — giảm network 60–80%
- Cross-region replication chỉ khi cần (RTO/RPO requirement)

---

## PART 8 — Failure Scenarios

### Failure 1: Untagged spike incident

**Scenario:** Batch job launch 500 GPU instances không tag → $120k trong 8 giờ → không trace được owner → CFO escalate.

**Root cause:** Không có SCP deny untagged resources, không có budget alert per team.

**Fix:**

- Mandatory tags enforced by SCP
- Budget alert per team (not just org-level)
- Auto-quota per team (max $10k/month without approval)
- Lambda auto-terminate untagged resources sau 1 giờ

### Failure 2: RI stranded due to migration

**Scenario:** Mua 3yr RI cho m5.xlarge us-east-1 → 6 tháng sau migrate sang Graviton (m6g) → RI stranded, mất $40k.

**Root cause:** Standard RI lock vào instance type + family + region + OS.

**Fix:**

- Dùng **Convertible RI** (đổi family) hoặc **Compute Savings Plan** (flexible hơn)
- Khi roadmap chưa ổn định → ưu tiên flexibility over discount
- Rule: nếu có migration plan trong 12 tháng → không mua 3yr Standard RI

### Failure 3: Over-aggressive right-sizing → OOM

**Scenario:** Downsize Java service theo CPU (15% avg) → nhưng heap spike buổi tối → OOM kill → downtime 40 phút.

**Root cause:** Chỉ look at CPU, ignore memory pattern. Java heap có daily pattern (GC cycle).

**Fix:**

- Luôn check **MEM p95/p99**, không chỉ CPU
- Staging validation 7 ngày với production-like load
- JVM heap monitoring (G1GC metrics: heap used, GC pause time)
- Safety margin: MEM target 75% (không phải 90%)

### Failure 4: Spot interruption kills critical job

**Scenario:** ML training chạy 6 giờ trên Spot → bị reclaim ở phút 55 → mất toàn bộ progress.

**Root cause:** Không checkpoint, không handle interruption signal.

**Fix:**

- Checkpoint mỗi 10–15 phút (save model weights to S3)
- Listen to IMDS spot interruption notice (2-min warning)
- Graceful shutdown: save state, exit 0, retry on new instance
- Mixed fleet: Spot + On-Demand baseline 20–30% cho critical path
- Capacity-optimized allocation (chọn pool có lowest interruption rate)

### Failure 5: Forecast drift → capacity shortage

**Scenario:** Forecast dựa trên 60 ngày ổn định → Black Friday traffic 4x → capacity thiếu → checkout timeout → revenue loss $500k.

**Root cause:** Time-series only, không incorporate business events.

**Fix:**

- Driver-based forecast với business events (marketing campaigns, holidays)
- Pre-provision capacity 2 tuần trước peak (RI hoặc reserved capacity)
- Load test với forecast scenario (4x traffic)
- Auto-scaling với high buffer (target CPU 40% thay vì 70% during peak)

### Failure 6: Alert fatigue

**Scenario:** Anomaly detector threshold quá thấp (2σ) → 50 alerts/ngày → team ignore → $80k spike bị miss.

**Root cause:** One-size-fits-all threshold, không adaptive theo seasonality.

**Fix:**

- Adaptive threshold theo seasonality (weekday vs weekend, month-end)
- Severity routing: info → log, warning → Slack, critical → PagerDuty
- Weekly review của top anomalies (dedupe, tune thresholds)
- Suppress alerts cho known patterns (planned maintenance, marketing campaigns)

---

## PART 9 — Engineering Trade-offs

| Quyết định | Option A | Option B | Trade-off |
|-----------|----------|----------|-----------|
| **Commitment model** | RI 3yr (discount 40–60%) | On-Demand (0% discount) | A: savings lớn, risk workload thay đổi; B: flexibility, đắt hơn 3–5x |
| **Right-sizing aggressiveness** | Target CPU p95 = 85% (max savings) | Target CPU p95 = 50% (max headroom) | A: OOM/latency risk; B: lãng phí 30–40% |
| **Anomaly detection** | MAD (robust, đơn giản) | ML autoencoder (accurate, phức tạp) | A: false positive cao với pattern mới; B: cần training data, drift risk |
| **Forecasting method** | Time-series Holt-Winters (cheap) | Driver-based + ML (accurate) | A: miss business-driven changes; B: cần business metrics pipeline |
| **Spot usage** | 100% Spot (max savings) | 70% Spot + 30% OD baseline | A: interruption risk cho critical; B: 20–30% cost cao hơn |
| **Chargeback model** | Showback (report only) | Chargeback (trừ budget team) | A: dễ adopt, ít conflict; B: accountability cao, political friction |
| **Tagging enforcement** | SCP deny untagged (strict) | Report + nag (lenient) | A: 100% compliance, friction với devs; B: dễ rollout, 60–70% compliance |
| **RI purchase timing** | Buy now (lock in current price) | Wait 3 months (more data) | A: savings ngay, risk nếu workload change; B: better decision, miss 3 tháng savings |

**Decision framework:**

1. **Uncertainty cao** → ưu tiên flexibility (Savings Plan, On-Demand)
2. **Steady-state rõ ràng** → ưu tiên savings (RI 3yr, Spot)
3. **Political sensitivity cao** → start với showback, move to chargeback sau 6 tháng
4. **SLA critical** → safety margin cao (CPU target 50–60%), avoid aggressive right-sizing

---

## PART 10 — Hands-on Labs

### Lab 1 — Cost Anomaly Detection Pipeline

**Acceptance Criteria:**

1. Sinh 90 ngày dữ liệu chi phí giả lập có 2 anomalies:
   - Spike: 1 ngày $500 (baseline ~$100)
   - Gradual drift: 7 ngày tăng 30% (từ $100 → $130)
2. Implement `CostAnomalyDetector` với MAD (threshold 3.5σ), phát hiện cả 2 anomalies.
3. So sánh MAD vs Z-score: chứng minh MAD ít false positive hơn khi có outlier trong baseline.
4. Export kết quả ra CSV: `timestamp, amount, z_score, is_anomaly, severity` (info/warning/critical).
5. Viết alert payload JSON (Slack format) cho critical anomaly:

```json
{
  "text": ":rotating_light: Cost Anomaly Detected",
  "blocks": [
    {
      "type": "section",
      "text": {
        "type": "mrkdwn",
        "text": "*Service:* EC2\n*Amount:* $500.00\n*Z-score:* 51.87\n*Severity:* CRITICAL"
      }
    }
  ]
}
```

**Gợi ý implementation:**

```python
# Sinh data với 2 anomalies
import numpy as np
import pandas as pd

np.random.seed(42)
n_days = 90
base_cost = 100
data = []
for day in range(n_days):
    amount = base_cost + np.random.normal(0, 10)
    # Inject spike at day 60
    if day == 60:
        amount = 500
    # Inject gradual drift days 70-76
    if 70 <= day <= 76:
        amount = base_cost * (1 + 0.3 * (day - 70) / 6)
    data.append({
        'timestamp': 1700000000 + day * 86400,
        'amount': amount,
        'service': 'EC2',
        'account': 'prod'
    })

df = pd.DataFrame(data)
# Run MAD detector, export CSV, compare with Z-score
```

### Lab 2 — Right-sizing + RI Break-even cho fleet 50 instances

**Acceptance Criteria:**

1. Sinh metrics cho 50 instances (mixed over/right/under-provisioned, 3 instance families: t3, m5, r5).
2. Chạy `RightSizingRecommender`: phân loại 3 nhóm (downsize/keep/upsize), tính tổng savings tiềm năng/tháng.
3. Với top-10 instances được recommend downsize, tính RI break-even (TypeScript) → xác định nên mua RI 1yr, 3yr hay không.
4. Tạo bảng quyết định: `instance_id | current_type | recommendation | monthly_savings | risk_level`.
5. Verify: tổng savings phải > 25% monthly cost; không có instance nào bị recommend xuống dưới CPU p95 70%.

**Gợi ý implementation:**

```python
import random

# Sinh 50 instances với mixed utilization
instances = []
for i in range(50):
    family = random.choice(['t3', 'm5', 'r5'])
    size = random.choice(['micro', 'small', 'medium', 'large', 'xlarge', '2xlarge'])
    instance_type = f"{family}.{size}"
    # Random utilization
    cpu_p95 = random.uniform(5, 95)
    mem_p95 = random.uniform(10, 90)
    # ... create InstanceMetrics, run recommender
```

### Lab 3 — Capacity Forecasting + Budget Planning

**Acceptance Criteria:**

1. Sinh 90 ngày daily cost với trend (+5/day) + weekly seasonality (Fri/Sat peak) + 1 anomaly (day 60 spike).
2. Implement Holt-Winters forecast 30 ngày tới, tính MAPE trên 7 ngày holdout (target < 15%).
3. So sánh với naive forecast (mean of last 30 days) → chứng minh Holt-Winters tốt hơn (MAPE thấp hơn ≥ 30%).
4. Dựng budget plan: monthly budget = forecast + 15% buffer; xác định tháng nào vượt budget.
5. Đề xuất purchasing plan: với forecast steady-state 6 tháng, mua RI 1yr cho bao nhiêu instances (giả sử coverage target 75%)?

**Gợi ý implementation:**

```python
# Split data: 83 days train, 7 days holdout
train = data[:83]
holdout = data[83:90]

# Forecast với Holt-Winters
forecaster = HoltWintersForecaster()
preds, lo, hi = forecaster.forecast(train, horizon=7)

# Tính MAPE
mape = np.mean(np.abs((np.array(holdout) - preds) / np.array(holdout))) * 100
print(f"Holt-Winters MAPE: {mape:.2f}%")

# Naive forecast
naive_pred = np.mean(train[-30:])
naipe_mape = np.mean(np.abs((np.array(holdout) - naive_pred) / np.array(holdout))) * 100
print(f"Naive MAPE: {naive_mape:.2f}%")
```

---

## PART 11 — Staff Engineer Perspective

### Case study: Atlassian FinOps transformation 2023–2024

Trước khi transform, Atlassian có 200+ AWS accounts, mỗi engineering team tự manage bill. **Cost per active user tăng 25% YoY** trong khi revenue tăng 18% — unit economics xấu đi. CFO mandate: đảo ngược trend trong 2 quý.

Staff engineer lead FinOps team áp dụng **4 quyết định lớn**:

**Thứ nhất, tagging như code.** Mỗi Terraform module bắt buộc qua `default_tags` với team/product/environment; SCP deny tạo resource thiếu mandatory tags. 3 tháng để migrate 40k resources cũ → cost allocation accuracy từ 60% lên 98%. Key insight: "tagging không phải operational task, nó là code — phải version-controlled, tested, enforced by CI/CD".

**Thứ hai, showback trước chargeback.** 6 tháng đầu chỉ publish dashboard per team (Grafana + AWS CUR), không trừ budget — để team tự compare với industry benchmarks. Sau đó mới chuyển sang chargeback với 10% budget buffer (để tránh penalty cho unexpected spike). Result: team adoption 95%, không có political backlash.

**Thứ ba, automated right-sizing pipeline.** Lambda chạy weekly đọc CloudWatch p95/p99 → nếu CPU p95 < 30% trong 30 ngày → tự tạo Jira ticket cho team owner kèm recommendation. Team có 5 ngày để reject với lý do (nếu không, auto-apply). Acceptance rate 78%. Key learning: "automation với opt-out tốt hơn manual approval cho mọi change".

**Thứ tư, Savings Plans thay vì Standard RI.** Với roadmap cloud migration còn đang động (chuyển sang Graviton), họ chọn Compute Savings Plan 3yr với 60% On-Demand coverage, giữ 40% flexibility cho thay đổi instance family. Trade-off: discount thấp hơn (30–50% vs 40–60%) nhưng tránh được $40k stranded RI risk.

**Kết quả sau 9 tháng:**

- Bill absolute tăng 12% (vì user growth 30%)
- **Unit cost per active user giảm 28%**
- Savings Plans coverage 72%
- Anomaly mean-time-to-detect từ 3 ngày xuống 45 phút
- Right-sizing savings $1.2M/year

**Bài học staff-level:**

FinOps không phải project có endpoint — nó là **capability phải embed vào Terraform modules, CI/CD policies, và sprint rituals** (cost review trong mỗi architecture review). Principal engineer đóng vai trò:

1. **Quyết định target unit economics** — không phải total cost reduction (vì total cost có thể tăng nếu user growth)
2. **Approve Savings Plans commitments** — vì lock-in 3yr, cần business alignment
3. **Thiết kế guardrails để team tự-serve optimization** — thay vì FinOps team trở thành bottleneck

**Anti-patterns cần tránh:**

- "FinOps team làm hết" → team không learn, không own cost
- "Chargeback ngay từ đầu" → political friction, team gaming metrics
- "Optimize cost, ignore SLA" → downtime cost > savings
- "Manual approval cho mọi change" → bottleneck, team frustration

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (1 đáp án đúng)

**Câu 1:** FinOps framework có 3 pha theo thứ tự nào?

- A. Optimize → Inform → Operate
- B. Inform → Optimize → Operate
- C. Operate → Inform → Optimize
- D. Optimize → Operate → Inform

**Câu 2:** Right-sizing với CPU p99 = 15% trong 30 ngày nên recommendation là gì?

- A. Upsize để handle traffic spike
- B. Giữ nguyên vì có thể tăng
- C. Downsize vì over-provisioned
- D. Chuyển sang Spot instances

**Câu 3:** Tại sao MAD (Median Absolute Deviation) được ưu tiên hơn Z-score cho cost anomaly detection?

- A. MAD tính nhanh hơn Z-score
- B. MAD robust với outliers trong baseline, Z-score bị skew bởi outlier
- C. MAD chỉ cần 1 data point
- D. MAD không cần baseline

**Câu 4:** Savings Plan nào linh hoạt nhất (áp dụng cho EC2, Fargate, Lambda)?

- A. EC2-instance Savings Plan
- B. Standard RI All Upfront
- C. Compute Savings Plan
- D. Convertible RI

**Câu 5:** Break-even của RI: upfront $1012, On-Demand monthly $140, RI monthly $0. Break-even bao nhiêu tháng?

- A. 5.2 tháng
- B. 7.2 tháng
- C. 12 tháng
- D. 24 tháng

### 3 câu ngắn (trả lời 3–5 câu)

**Câu 6:** Giải thích tại sao "total cloud cost giảm 30%" không phải metric tốt nhất để đánh giá FinOps thành công. Kể 3 unit economics metrics phù hợp hơn cho từng business model (e-commerce, SaaS, streaming).

**Câu 7:** Một workload chạy 24/7 ổn định 18 tháng tới, instance family có thể đổi sang Graviton sau 6 tháng. Bạn chọn Standard RI 3yr hay Compute Savings Plan? Giải thích trade-off.

**Câu 8:** Anomaly detector báo spike $50k nhưng team nói "đúng plan, campaign marketing chạy". Bạn xử lý alert này thế nào để giảm false positive trong tương lai?

### 2 câu mở (phân tích)

**Câu 9:** Thiết kế tagging strategy cho startup 15 teams, 3 products, 2 environments. Bao gồm: mandatory tags, auto-tagging mechanism, policy enforcement, và cách handle legacy resources không có tag. Giải thích tại sao thiếu tag nào sẽ kill chargeback accuracy.

**Câu 10:** Bạn là Principal engineer, CFO yêu cầu giảm 40% cloud cost trong 3 tháng mà không giảm headcount và không ảnh hưởng SLA. Phân tích 3 phương án (right-sizing, RI/SP, architecture optimization) theo: savings potential, implementation risk, time-to-impact. Đề xuất kế hoạch 12 tuần với milestone cụ thể.

---

## PART 13 — Flashcards (≥8)

**Q1:** FinOps 3 phases là gì?

**A1:** Inform (cost visibility, allocation, benchmarking) → Optimize (right-sizing, rate optimization, architecture) → Operate (culture, automation, governance). Loop liên tục, không phải project có endpoint.

---

**Q2:** MAD là gì, tại sao tốt hơn Z-score cho anomaly detection?

**A2:** Median Absolute Deviation = median(|x − median(x)|). Robust với outliers vì median không bị skew bởi extreme values; Z-score dùng mean/std bị outlier kéo. Scale factor 1.4826 để so sánh với sigma chuẩn.

---

**Q3:** Break-even RI tính thế nào?

**A3:** Break-even (months) = Upfront / (On-Demand monthly − RI monthly). Ví dụ m5.xlarge: $1012 / ($140 − $0) = 7.2 tháng. Nếu workload dừng trước break-even → lỗ.

---

**Q4:** RI Coverage vs Utilization — khác gì?

**A4:** Coverage = % On-Demand hours được cover bởi RI (target 70–80%). Utilization = % RI hours thực sự dùng (target > 95%). Low utilization = đang pay for unused commitment → bán trên Marketplace.

---

**Q5:** Right-sizing safety margin cho production?

**A5:** Target CPU p95 = 70%, memory p95 = 75%. Luôn validate staging 7 ngày trước khi apply; check p99 latency không tăng > 10%; có rollback plan.

---

**Q6:** 3 phương pháp forecasting và khi nào dùng?

**A6:** (1) Holt-Winters — stable workload + seasonality; (2) Driver-based — tied to business metrics (DAU, orders); (3) Prophet/LSTM — complex pattern, nhiều data. Combine cả 3, MAPE target < 15%.

---

**Q7:** Spot instances phù hợp workload nào, risk gì?

**A7:** Phù hợp: batch, CI runners, ML training, rendering, stateless. Risk: reclaim với 2-min warning. Xử lý: graceful shutdown, checkpointing, mixed fleet (Spot + On-Demand baseline 20–30%), capacity-optimized allocation.

---

**Q8:** Tại sao tagging là prerequisite của FinOps?

**A8:** Không tagging → không phân bổ được cost theo team/product → không thể benchmark, không thể accountability, không thể optimize. Mandatory tags: team, product, environment, cost-center, owner. Enforce qua Terraform default_tags + SCP.

---

**Q9:** Compute Savings Plan vs EC2-instance Savings Plan — khác gì?

**A9:** Compute SP: áp dụng cho any EC2, Fargate, Lambda, any region, any family (flexibility cao, discount 30–50%). EC2-instance SP: lock vào 1 family + region (flexibility thấp hơn, discount 40–60%). Chọn Compute SP khi có migration plan, EC2-instance SP khi stable.

---

**Q10:** Unit economics metrics cho SaaS?

**A10:** Cost per MAU (Monthly Active User), cost per tenant, infrastructure cost per $1000 ARR (Annual Recurring Revenue). Target: unit cost giảm hoặc giữ nguyên khi user growth.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

FinOps = **spending well** qua 3 pha Inform → Optimize → Operate. Right-sizing theo p95 metrics với safety margin (CPU 70%, MEM 75%), validate staging trước khi apply. Commitment: steady-state → RI/Savings Plans (break-even analysis), interruptible → Spot (70–90% discount), uncertain → On-Demand. Anomaly detection bằng MAD (robust) với adaptive thresholds, mean-time-to-detect < 1 giờ. Forecasting combine Holt-Winters + driver-based + ML, MAPE < 15%. Foundation: mandatory tagging → showback → chargeback. Principal engineer quyết định target unit economics, approve commitments, thiết kế guardrails cho team tự-serve optimization.

### Completion checklist (localStorage)

```javascript
// Lưu progress vào localStorage
const lesson76Progress = {
  objectives: [
    "Giải thích được FinOps 3 phases + 6 principles",
    "Chạy được 4 scripts Python/TypeScript trong PART 3",
    "Tính được break-even cho RI 1yr và 3yr",
    "Phân biệt được MAD vs Z-score cho anomaly detection",
    "Chọn đúng commitment model cho 3 workload khác nhau",
    "Thiết kế được tagging strategy cho org 15 teams"
  ],
  labs: [
    "Lab 1: Cost Anomaly Detection Pipeline",
    "Lab 2: Right-sizing + RI Break-even fleet 50 instances",
    "Lab 3: Capacity Forecasting + Budget Planning"
  ],
  assessment: "5 trắc nghiệm + 3 ngắn + 2 mở (tự chấm, không đáp án)"
};
localStorage.setItem('lesson_76_progress', JSON.stringify(lesson76Progress));
```

**Checklist tự đánh giá:**

- [ ] Giải thích được FinOps 3 phases + 6 nguyên tắc (không nhìn tài liệu)
- [ ] Chạy được `cost_anomaly.py`, `right_sizing.py`, `ri_break_even.ts`, `capacity_forecast.py`
- [ ] Thực hiện được Lab 1–3 với AC đạt
- [ ] Phân biệt được RI vs Savings Plan vs Spot theo bảng trade-off (PART 9)
- [ ] Thiết kế được tagging strategy + anomaly pipeline cho 15-team org (PART 12 câu 9–10)
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm, không đáp án)
- [ ] Kể lại được case study Atlassian + 4 quyết định + kết quả unit cost −28% (PART 11)

### Key takeaways

1. **FinOps là capability, không phải project** — embed vào CI/CD, Terraform, sprint rituals
2. **Unit economics > total cost** — optimize cost per MAU/tenant/order, không phải total bill
3. **Tagging là foundation** — không tagging → không accountability → không optimization
4. **MAD > Z-score** cho anomaly detection — robust với outliers
5. **Savings Plans > Standard RI** khi roadmap chưa ổn định — flexibility over discount
6. **Showback before chargeback** — build trust trước khi trừ budget
7. **Forecasting ensemble** — combine time-series + driver-based + ML, MAPE < 15%

**Bài tiếp theo:** Lesson 77 — Search Systems Internals: Inverted Index, TF-IDF/BM25, Query Expansion, Faceted Search, Ranking.
