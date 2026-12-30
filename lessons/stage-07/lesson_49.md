# Lesson 49 — Quản Lý Technical Debt & Refactoring: Đo Lường, Phân Loại, Trả Nợ Có Chiến Lược

> **Stage 7 (Senior → Staff → Principal) · Module Innovation · Estimated time: 90–120 phút**
> Bài trước: [Lesson 48 — Evaluating and Adopting Emerging Technologies](lesson_48.md) · Bài sau: [Lesson 50 — Engineering Mentorship and Team Growth](lesson_50.md)

---

## PART 1 — Learning Objectives

**Tên bài**: Quản lý Technical Debt & Refactoring: đo lường, phân loại, trả nợ có chiến lược

**Module**: Innovation (Stage 7 — Senior → Staff → Principal)

**Estimated time**: 90–120 phút (đọc lý thuyết 40', chạy code 30', labs 40–90' nếu làm hết)

**Objectives** — sau bài này bạn có thể:

1. Phân biệt 4 loại technical debt theo **Fowler's Technical Debt Quadrant** (deliberate/accidental × prudent/reckless) và gán đúng ví dụ code cho từng ô.
2. Đo lường debt bằng metric có ý nghĩa: code churn, cyclomatic complexity, test coverage, change-failure rate, review latency — đồng thời nhận biết anti-pattern "đo cho có" (vanity metrics).
3. Thực hiện refactoring **an toàn** bằng characterization test (golden master) + branch-by-abstraction / strangler fig — đổi cấu trúc mà không đổi hành vi.
4. Xây dựng một **debt register** (sổ cái nợ) và policy trả nợ 10–20% capacity, với công thức prioritise `interest × blastRadius / principal`.
5. Argument nợ kỹ thuật với stakeholder bằng **kinh tế** (cost of delay, lead time, change-failure rate) thay vì bằng thẩm mỹ code.

**Prerequisites**:

- SOLID & design patterns (Stage 2–3).
- Testing strategy: unit/characterization/contract test (module Testing).
- CI/CD & trunk-based development (Stage 4).
- Kỹ năng đọc code lớn và code review (Stage 5–6).

**Liên hệ bài trước — Lesson 48 (Evaluating and Adopting Emerging Technologies)**: mọi lần adopt công nghệ mới (framework mới, database mới, runtime mới) đều tạo debt mới — dependency cần upgrade, skill cần đào tạo, integration cần giữ hai đường chạy. Bài 48 dạy *có nên adopt*; bài 49 dạy *giá trị của adoption phải được ghi vào sổ cái nợ và trả đúng kỳ*. Một RFC adopt công nghệ mà không có dòng "debt created" là RFC chưa hoàn chỉnh.

**Liên hệ bài sau — Lesson 50 (Engineering Mentorship and Team Growth)**: codebase đã được dọn dẹp, có characterization test và debt register là **giáo cụ mentorship** tốt nhất. Mentee đọc được "tại sao file này được tách" trong lịch sử PR trả nợ, thay vì chỉ nghe lý thuyết. Bài 50 sẽ dùng chính những kỹ thuật ở bài 49 làm phương tiện dạy người.

---

## PART 2 — Problem First

### Tình huống mở đầu

> `PaymentService` trong một nền tảng thương mại điện tử viết bằng **Java 17**, khoảng **4.000 dòng**, trong đó method `process()` dài **~600 dòng** làm hết: validate input → gọi pricing → áp discount → kiểm fraud → persist order → notify qua Kafka → ghi metrics. **0 test nào covering nhánh fraud.** Sprint nào sửa bug cũng mất ~3 ngày vì không ai biết 600 dòng đó có gì. Team mới nhận module 2 tháng, không ai dám đụng.
>
> Product yêu cầu tích hợp **payment provider thứ 3** (QR + card) trong **3 tuần**. Ước tính của tech lead: nếu tiếp tục nhét vào god-class hiện tại thì mất **6 tuần** — và sau đó nợ còn nặng hơn.

### Số liệu (ví dụ minh hoạ — không phải số liệu nội bộ thật)

| Metric | Hiện tại | Benchmark tham chiếu |
|---|---|---|
| Change lead time (commit → production) | ~9 ngày (tăng 4× so với quý trước) | DORA/Google State of DevOps: nhóm "elite" < 1 ngày |
| Change-failure rate | 18% | DORA: nhóm elite < 15% |
| Coverage nhánh fraud | 0% | — |
| Method length `process()` | 600 dòng | Thực tế khuyến nghị thường < 50 dòng |

> **Lưu ý nguồn**: các ngưỡng "elite" ở trên là benchmark công bố của **DORA / Google State of DevOps Report** (dora.dev), dùng để so sánh *tương đối*. Con số cột "Hiện tại" là **ví dụ minh hoạ** cho bài học, không phải số liệu của hệ thống thật nào.

### Câu hỏi Socratic dẫn dắt

1. **Nợ này từ đâu?** — Vô tình (accidental) hay chủ đích (deliberate)? Người viết nó *biết* đang vay không?
2. **Trả hay không trả?** — Có nợ không nên trả (code chết, spike exploratory). Cái gì quyết định?
3. **Trả bao nhiêu, khi nào?** — Trả hết hay trả phần "lãi suất cao" trước? Lấy ngân sách đâu: từ feature capacity?
4. **Ai có quyền quyết định?** — Tech lead một mình? PM? Director? Nếu PM không chịu cắt feature, nợ có tự hết không? (Không — nợ *lãi kép*.)
5. **Làm sao chứng minh nợ đang đắt?** — Bằng ngôn ngữ nào để stakeholder hiểu: "code xấu" khôngthuyết phục ai, nhưng "lead time 9 ngày, CFR 18%, ước tính +3 tuần cho provider thứ 3" thì có.

Bài này trả lời cả 5 câu, bằng code chạy được và quy trình vận hành thật.

---

## PART 3 — Runnable Code First

### Code A — TypeScript/Node: đo "debt proxy" bằng metric tự động

Mục tiêu: một script đọc repo, trả về bảng debt-score theo module. Đây là **proxy**, không phải SAST đầy đủ — đủ để bắt đầu cuộc tranh luận về nợ bằng số liệu thay vì cảm tính.

**File: `debt-metrics.ts`**

```typescript
/**
 * debt-metrics.ts — đo "debt proxy" cho một thư mục source.
 *
 * Cách chạy:
 *   npx tsx debt-metrics.ts ./src --since 90
 *
 * Output: bảng JSON + Markdown, score = weighted (0-100)
 *   churn×0.3 + complexity×0.4 + todo×0.2 + coverageGap×0.1
 */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, extname, relative, dirname, basename } from "node:path";

interface ModuleMetric {
  module: string;
  files: number;
  lines: number;
  churn: number;        // tổng dòng +/- trong window
  longFns: number;      // hàm > 50 dòng
  todo: number;         // TODO/FIXME/HACK
  complexity: number;   // proxy: nhánh if/switch/case/?.
  testFiles: number;
  coverageGap: number;  // 1 - testFiles/sourceFiles (clamp 0..1)
  score: number;        // 0..100
  level: "LOW" | "MEDIUM" | "HIGH";
}

const BRANCH_RE = /\b(if|else\s+if|switch|case|catch)\b|\?\./g;
const TODO_RE = /\/\/\s*(TODO|FIXME|HACK|XXX)\b|\*\s*(TODO|FIXME|HACK)\b/gi;
const FN_RE = /(^|\n)[ \t]*(?:export\s+)?(?:async\s+)?function\s+\w+/g;

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === "node_modules" || name === ".git" || name === "dist") continue;
      walk(p, acc);
    } else if ([".ts", ".tsx", ".js", ".mjs"].includes(extname(p)) && !p.endsWith(".d.ts")) {
      acc.push(p);
    }
  }
  return acc;
}

/** Đếm churn (dòng thêm/xóa) 90 ngày qua git log --numstat */
function gitChurn(files: string[], sinceDays: number): Map<string, number> {
  const churn = new Map<string, number>();
  if (!existsSync(".git")) return churn; // không phải git repo → churn = 0
  try {
    const out = execSync(
      `git log --numstat --since=${sinceDays}.days --format=`, { encoding: "utf8" }
    );
    // dòng dạng: "12\t3\tsrc/billing/pricing.ts"
    for (const line of out.split("\n")) {
      const parts = line.split("\t");
      if (parts.length === 3) {
        const f = parts[2];
        const n = Number(parts[0]) + Number(parts[1]);
        if (Number.isFinite(n)) churn.set(f, (churn.get(f) ?? 0) + n);
      }
    }
  } catch {
    // git không khả dụng → giữ churn = 0
  }
  return churn;
}

/** Đếm số dòng của từng function gần đúng: từ "function" tới dòng "}" cùng cột mở */
function countLongFns(src: string, threshold = 50): number {
  let long = 0;
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(export\s+)?(async\s+)?function\s+\w+/.test(lines[i])) {
      const startIndent = lines[i].search(/\S/);
      let j = i + 1;
      // tìm dòng đóng ngoặc cùng cấp (indent <= indent của "function")
      for (j = i + 1; j < lines.length; j++) {
        if (/^\s{0,2}\}/.test(lines[j]) && lines[j].search(/\S/) <= startIndent + 2) break;
      }
      if (j - i > threshold) long++;
      i = j;
    }
  }
  return long;
}

function moduleOf(file: string, root: string): string {
  const rel = relative(root, file).split(/[\\/]/);
  return rel.length > 1 ? rel[0] : basename(dirname(file));
}

function levelOf(score: number): ModuleMetric["level"] {
  return score >= 60 ? "HIGH" : score >= 35 ? "MEDIUM" : "LOW";
}

export function scoreModule(m: Omit<ModuleMetric, "score" | "level">): ModuleMetric {
  // chuẩn hoá từng trục về 0..1 rồi weighted-sum ×100
  const churnN = Math.min(1, m.churn / 200);           // >200 dòng đổi/90 ngày = bão hoà
  const cplxN  = Math.min(1, m.complexity / 400);      // >400 nhánh = bão hoà
  const todoN  = Math.min(1, m.todo / 30);             // >30 marker = bão hoà
  const gapN   = m.coverageGap;
  const score = Math.round((churnN * 0.3 + cplxN * 0.4 + todoN * 0.2 + gapN * 0.1) * 100);
  return { ...m, score, level: levelOf(score) };
}

function analyse(root: string, sinceDays: number): ModuleMetric[] {
  const files = walk(root);
  const churnMap = gitChurn(files, sinceDays);
  const byModule = new Map<string, Omit<ModuleMetric, "score" | "level">>();

  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const mod = moduleOf(f, root);
    const isTest = /\.test\.|\.spec\.|__tests__/.test(f);
    const rel = relative(process.cwd(), f).replace(/\\/g, "/");
    const m = byModule.get(mod) ?? {
      module: mod, files: 0, lines: 0, churn: 0, longFns: 0,
      todo: 0, complexity: 0, testFiles: 0, coverageGap: 0,
    };
    m.files++;
    m.lines += src.split("\n").length;
    m.churn += churnMap.get(rel) ?? 0;
    m.todo += (src.match(TODO_RE) ?? []).length;
    m.complexity += (src.match(BRANCH_RE) ?? []).length;
    if (!isTest) m.longFns += countLongFns(src); else m.testFiles++;
    byModule.set(mod, m);
  }

  const result: ModuleMetric[] = [];
  for (const m of byModule.values()) {
    const srcFiles = m.files - m.testFiles;
    m.coverageGap = srcFiles > 0 ? Math.max(0, 1 - m.testFiles / srcFiles) : 0;
    result.push(scoreModule(m));
  }
  return result.sort((a, b) => b.score - a.score);
}

// ---- CLI ----
const args = process.argv.slice(2);
const root = args.find(a => !a.startsWith("--")) ?? "./src";
const sinceIdx = args.indexOf("--since");
const sinceDays = sinceIdx >= 0 ? Number(args[sinceIdx + 1]) : 90;

const metrics = analyse(root, sinceDays);
console.log("## Debt report (" + sinceDays + " ngày gần nhất)\n");
console.log("| module | churn | longFns | todo | complexity | testFiles | coverageGap | score | level |");
console.log("|---|---|---|---|---|---|---|---|---|");
for (const m of metrics) {
  console.log(
    `| ${m.module} | ${m.churn} | ${m.longFns} | ${m.todo} | ${m.complexity} | ${m.testFiles} | ${(m.coverageGap).toFixed(2)} | ${m.score} | ${m.level} |`
  );
}
console.log("\n```json\n" + JSON.stringify(metrics, null, 2) + "\n```");
```

**Cách chạy**:

```bash
mkdir -p debt-demo/src/billing debt-demo/src/checkout
# (tạo file .ts bất kỳ trong đó, hoặc chạy trên src/ thật của bạn)
cd debt-demo
git init -q && git add -A && git commit -qm "init"   # để có churn
npx tsx ../debt-metrics.ts ./src --since 90
```

**Expected output (ví dụ minh hoạ — số liệu mô phỏng):**

```
## Debt report (90 ngày gần nhất)

| module | churn | longFns | todo | complexity | testFiles | coverageGap | score | level |
|---|---|---|---|---|---|---|---|---|
| billing | 412 | 7 | 19 | 388 | 1 | 0.80 | 63 | HIGH |
| checkout | 96 | 2 | 4 | 142 | 4 | 0.20 | 34 | MEDIUM |
```

**Giải thích từng bước:**

1. `walk()` quét thư mục, bỏ `node_modules/.git/dist`, giữ file `.ts/.tsx/.js`.
2. `gitChurn()` gọi `git log --numstat --since=90.days`, cộng `(added+deleted)` mỗi file — churn cao nghĩa là file đó **hay bị sửa** (hot-spot), là nơi debt "lãi" nhiều nhất vì mọi feature đều đi qua.
3. `countLongFns()` ước tính số hàm > 50 dòng — Long Method là code smell đứng đầu trong catalog của Fowler (*Refactoring*, 2nd ed.).
4. `TODO_RE` đếm marker — density cao = nợ được *ghi nhận nhưng chưa trả*.
5. `BRANCH_RE` đếm nhánh → proxy cho cyclomatic complexity (chưa đủ chính xác như PMD/ESLint `complexity`, nhưng không cần cài tool).
6. `scoreModule()` chuẩn hoá từng trục về 0..1 rồi weighted-sum: `churn×0.3 + complexity×0.4 + todo×0.2 + coverageGap×0.1`. **Weight và ngưỡng bão hoà phải nằm trong config** (xem Lab 1) — hardcode trong logic là chống tái sử dụng.

**Cách kiểm tra:** chạy script 2 lần — trước refactor và sau refactor cùng window git; score module đích phải giảm. Nếu không giảm, refactor chưa đụng vào code hay thay đổi (hoặc metric sai).

> **Cảnh báo metric**: đây là *proxy*. Đừng biến score thành KPI cá nhân (xem Part 8 — lỗi 7: gaming metric). Script này để **tìm chỗ nhìn**, không để chấm điểm người.

### Code B — Java 17: refactoring an toàn với Characterization Test + Extract Method

Mục tiêu: chứng minh rằng **cùng input → cùng output trước và sau refactor** (golden master), rồi giảm độ phức tạp method.

**Trước (Before) — `OrderProcessor.java`, method `process()` ~120 dòng, 0 test:**

```java
package com.shop.order;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/** Snapshot lưu DB — tách khỏi Order input (8 field) để không trộn 2 shape. */
record SavedOrder(String id, String customerId, long total, Instant createdAt) {}

public class OrderProcessor {
    private static final double VIP_DISCOUNT = 0.10;
    private static final double TAX_RATE = 0.08;
    private static final long FRAUD_AMOUNT_CENTS = 500_000;

    private final OrderRepository repo;
    private final Notifier notifier;
    private final MetricsSink metrics;

    public OrderProcessor(OrderRepository repo, Notifier notifier, MetricsSink metrics) {
        this.repo = repo; this.notifier = notifier; this.metrics = metrics;
    }

    // BEFORE: một method làm hết, hardcode, không test
    public Receipt process(Order order) {
        // validate (dòng 1-20)
        if (order == null) throw new IllegalArgumentException("order null");
        if (order.items() == null || order.items().isEmpty())
            throw new IllegalArgumentException("empty items");
        if (order.customerId() == null || order.customerId().isBlank())
            throw new IllegalArgumentException("no customer");
        // ... (validate email, currency, address) ...
        boolean validEmail = order.email() != null && order.email().contains("@");
        if (!validEmail) throw new IllegalArgumentException("bad email");

        // price (dòng 21-45)
        long subtotal = 0;
        for (OrderItem item : order.items()) {
            if (item.qty() <= 0) throw new IllegalArgumentException("bad qty");
            if (item.unitPriceCents() < 0) throw new IllegalArgumentException("bad price");
            subtotal += item.unitPriceCents() * item.qty();
        }

        // discount (dòng 46-70) — magic number rải rác
        double discountRate = 0;
        if (order.customerTier().equals("VIP")) discountRate = 0.10;
        else if (subtotal > 1_000_000) discountRate = 0.05;
        else if (order.coupon() != null && order.coupon().equals("SAVE20")) discountRate = 0.20;
        long discounted = Math.round(subtotal * (1 - discountRate));
        long tax = Math.round(discounted * 0.08);
        long total = discounted + tax;

        // fraud (dòng 71-95) — không test nào cover
        boolean fraudHit = false;
        String fraudReason = null;
        if (total > 500_000) {
            int priorChargebacks = repo.chargebacks(order.customerId());
            if (priorChargebacks >= 3) { fraudHit = true; fraudReason = "chargeback_history"; }
            else if (order.ipCountry() != null && !order.ipCountry().equals(order.shipCountry())) {
                fraudHit = true; fraudReason = "ip_geo_mismatch";
            }
        }
        if (fraudHit) {
            metrics.increment("fraud.blocked");
            throw new FraudBlockedException(fraudReason);
        }

        // persist + notify + metrics (dòng 96-120)
        String id = order.id() != null ? order.id() : UUID.randomUUID().toString();
        SavedOrder saved = new SavedOrder(id, order.customerId(), total, Instant.now());
        repo.save(saved);
        notifier.send("order.created", Map.of("orderId", id, "total", total));
        metrics.increment("orders.processed");
        return new Receipt(id, total, TAX_RATE, discountRate);
    }
}
```

**Bước 1 — Chứng minh "không test" bằng test fail (red đầu tiên):**

```bash
mvn -q test
# → BUILD FAILURE: No tests matching pattern... (hoặc 0 tests executed)
```

**Bước 2 — Characterization test (golden master) bọc hành vi *hiện tại*, không phải hành vi *mong muốn*:**

```java
package com.shop.order;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderProcessorCharacterizationTest {

    private static final ObjectMapper M = new ObjectMapper();
    private RecordingRepo repo;
    private RecordingNotifier notifier;
    private RecordingMetrics metrics;
    private OrderProcessor processor;

    @BeforeEach
    void setUp() {
        repo = new RecordingRepo();          // in-memory stub
        notifier = new RecordingNotifier();
        metrics = new RecordingMetrics();
        processor = new OrderProcessor(repo, notifier, metrics);
    }

    private Order order(String tier, long unitPrice, int qty, String coupon) {
        return new Order(null, "cust-1", "a@b.com", tier, coupon, "VN", "VN",
                List.of(new OrderItem("sku-1", qty, unitPrice)));
    }

    @Test
    void golden_happyPath_vip() {
        Receipt r = processor.process(order("VIP", 100_000, 2, null));
        // golden master: khóa output JSON hiện tại
        assertThat(toJson(r)).isEqualTo(
            "{\"orderId\":\"PRESERVE_DYNAMIC\",\"total\":203520,\"taxRate\":0.08,\"discountRate\":0.1}");
    }

    @Test
    void golden_fraudBlock_chargebackHistory() {
        repo.seedChargebacks("cust-1", 3);
        assertThatThrownBy(() -> processor.process(order("NONE", 600_000, 2, null)))
            .isInstanceOf(FraudBlockedException.class)
            .hasMessageContaining("chargeback_history");
    }

    @Test
    void golden_fraudBlock_ipGeoMismatch() {
        repo.seedChargebacks("cust-1", 0);
        Order o = new Order(null, "cust-1", "a@b.com", "NONE", null, "US", "VN",
                List.of(new OrderItem("sku-1", 1, 600_000)));
        assertThatThrownBy(() -> processor.process(o))
            .isInstanceOf(FraudBlockedException.class)
            .hasMessageContaining("ip_geo_mismatch");
    }

    @Test
    void golden_badEmail_rejected() {
        assertThatThrownBy(() -> {
            Order o = new Order(null, "cust-1", "nope", "NONE", null, "VN", "VN",
                    List.of(new OrderItem("sku-1", 1, 1000)));
            processor.process(o);
        }).isInstanceOf(IllegalArgumentException.class)
          .hasMessageContaining("bad email");
    }

    // ... 4 fixture nữa: coupon SAVE20, qty<=0, subtotal lớn (5% tier), empty items ...
    // Tổng 8 golden cases theo yêu cầu Lab 2.

    private String toJson(Receipt r) throws Exception {
        Map<String, Object> m = Map.of(
            "orderId", "PRESERVE_DYNAMIC",           // id sinh ngẫu nhiên → thay bằng sentinel
            "total", r.total(), "taxRate", r.taxRate(), "discountRate", r.discountRate());
        return M.writeValueAsString(m);
    }
}
```

**Bước 3 — Extract Method từng bước, chạy test sau mỗi bước:**

```bash
mvn -q test          # sau MỖI bước Extract: phải xanh 8/8 golden
```

Các move cụ thể, theo thứ tự an toàn:

1. **Extract Method**: `validate(Order)`, `subtotalOf(Order)`, `applyDiscount(long, Order)`, `checkFraud(Order, long)`, `persistAndNotify(...)`.
2. **Replace Magic Number**: `VIP_DISCOUNT`, `BULK_DISCOUNT`, `COUPON_DISCOUNT`, `TAX_RATE`, `FRAUD_AMOUNT_CENTS` (đã có sẵn vài hằng, bổ sung đủ).
3. **Introduce Parameter Object**: `record PricingContext(long subtotal, double discountRate, long discounted, long tax, long total)`.
4. **Replace Conditional with Strategy** cho fraud: interface `FraudRule { Optional<String> flag(Order o, long total); }` + `ChargebackRule`, `GeoMismatchRule`.

**Sau (After) — `process()` còn ~12 dòng:**

```java
public Receipt process(Order order) {
    validate(order);
    long subtotal = subtotalOf(order);
    PricingContext pricing = pricingService.price(order, subtotal);
    checkFraudRules(order, pricing.total());   // FraudRule[] injected
    String id = persistAndNotify(order, pricing.total());
    return new Receipt(id, pricing.total(), TAX_RATE, pricing.discountRate());
}
```

**Expected output:**

```
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS
```

- 8 golden case **không đổikể cả 1 byte** → hành vi giữ nguyên.
- `process()` length: 120 → 12 dòng; cyclomatic complexity method: ~28 → ~3 (dưới ngưỡng 15 bạn tự đặt).
- Kiểm tra diff: `git diff` giữa output JSON before/after là **rỗng** (cùng input → cùng output).

**Giải thích từng bước (tại sao thứ tự này an toàn):**

1. Test trước, refactor sau — characterization test ghi lại *hành vi hiện tại* kể cả khi nó "sai" (đó là mục đích: ghim hành vi, sửa hành vi là việc khác, tách riêng).
2. Extract Method thuần túy (behavior-preserving) không cần đổi signature ngoài → risk thấp.
3. Đổi cấu trúc dữ liệu (record) sau khi đã có safety net.
4. Đổi chiến lược (Strategy) sau cùng vì nó chạm DI/public API — cần thêm integration test.

> Nguồn kỹ thuật: catalog code smell & kỹ thuật refactoring lấy từ Martin Fowler, *Refactoring: Improving the Design of Existing Code*, 2nd ed. (Addison-Wesley, 2018); golden master / characterization test do Mike Feathers giới thiệu trong *Working Effectively with Legacy Code*.

---

## PART 4 — First Principles Explanation

### Bản chất: nợ là lãi suất kép của shortcut

**What**: Technical debt — theo định nghĩa gốc của Ward Cunningham — là *hệ quả của việc chọn giải pháp nhanh hơn thay vì đúng đắn nhất, với niềm tin rằng ta sẽ trả lại sau*. Nợ không phải là "code dở"; nợ là **khoản vay có kỳ hạn**: hôm nay bạn mua velocity (ship feature nhanh hơn 3 ngày), mai bạn trả bằng delta cost cho MỌI thay đổi sau này đi qua đoạn code đó.

**Why**: tại sao lại là *lãi kép*? Vì mỗi lần sửa code "gần debt", bạn trả thêm một khoản ngoài việc sửa:

```
Cost thực tế = Cost sửa + Δunderstanding + Δregression-risk + Δcoordination
```

- `Δunderstanding`: đọc 600 dòng thay vì 50 dòng.
- `Δregression-risk`: không có test → sửa 1 nhánh, 3 nhánh còn lại âm thầm đổi hành vi.
- `Δcoordination`: 2 người cùng đụng god-class → conflict, review chậm.

Khoản Δ đó **tích luỹ** (mọi change đều bị đánh thuế) và **nhân lên** (change nhiều hơn vì bug nhiều hơn) → lãi kép. Trả nợ = mua lại *optionality*: sau khi dọn, mọi lựa chọn tương lai (thêm provider, đổi DB, tách service) rẻ hơn.

**Internal model — 4 chiều của debt (Fowler's Technical Debt Quadrant)**:

Martin Fowler chia debt thành ma trận 2×2 theo hai trục: *deliberate vs accidental* (team **có biết** mình vay không) và *prudent vs reckless* (team **có cân nhắc** không). Nguồn: [martinfowler.com/bliki/TechnicalDebtQuadrant.html](https://martinfowler.com/bliki/TechnicalDebtQuadrant.html).

| | **Prudent** (cân nhắc) | **Reckless** (bất cẩn) |
|---|---|---|
| **Deliberate** (biết rõ) | *"Chúng ta biết đang ship thiếu phần này; đây là danh mục việc cần làm."* | *"Không làm theo quy chuẩn, mặc kệ chất lượng — quality không quan trọng bằng tốc độ."* |
| **Accidental** (không ngờ) | *"Chúng ta không biết cách nào tốt hơn vào lúc đó — giờ đã biết, và sẽ cải tiến dần."* | *"Chúng ta không hiểu cách làm tốt — technical ignorance, không hề biết mình đang nợ."* |

Điểm mấu chốt: **cả 4 ô đều là debt, nhưng chỉ 3 ô "trả được"** — ô Reckless/Deliberate là quyết định văn hoá (không phải kỹ thuật), ô Accidental/Reckless là khoảng trống năng lực (đào tạo, not backlog). Phân loại đúng ô quyết định cách xử lý: backlog ticket, RFC, training, hay chấp nhận rủi ro có ghi nhận.

**Debt vs Software Rot (Alistair Cockburn)**: debt nhấn vào **kinh tế** (principal + interest), rot nhấn vào **tính linh hoạt** (reversibility) — code "mất khả năng thay đổi" dù chẳng mang nợ tài chính nào: module cứng đến mức mọi thay đổi nhỏ cũng phải sửa 7 nơi. Một codebase có thể *không nợ tí nào về metric* (test xanh, coverage cao) nhưng vẫn *rot* vì kiến trúc nén chặt mọi thứ vào nhau. Đo rot bằng: *số lượng thay đổi liên quan cho một feature bình thường* (change coupling), không phải bằng số dòng.

### Lifecycle: vòng xoáy lãi suất

```
shortcut (để ship) → hot-spot được sửa liên tục → churn cao
→ test không theo kịp (coverage gap) → rủi ro change tăng
→ lead time tăng → áp lực schedule tăng → nhiều shortcut hơn → ...
```

Vòng xoáy này **tự củng cố**: mỗi vòng làm giảm capacity khả dụng (fix bug + hiểu code), nên sprint sau lại cắt thêm corners. Chỉ ngắt được bằng *can thiệp chủ đích*: đo → ghi nhận → ưu tiên → trả một phần đều đặn.

### Data flow của "lãi suất" (pipeline quản lý)

```
metric (CI, git, dashboard) → detection (threshold/alert)
→ register (entry: type, interest, principal, blastRadius, owner)
→ prioritise (interest × blastRadius / principal)
→ schedule (10–20% capacity) → refactor (safety net: characterization test)
→ verify (metric trước/sau) → close entry
```

Mỗi ô trong pipeline đều có thể hỏng: metric sai (Part 8.7), register không ai giữ (không owner → nợ vô hình), verify thiếu → "trả nợ xong" nhưng score không giảm.

### Giả định (assumptions) — nếu sai thì phần còn lại của bài không chạy được

1. **Có test net** (kể cả tối thiểu) — nếu không, mọi refactor đều là roulette (xem Part 8.1).
2. **Có CI** chạy test tự động trên mỗi PR.
3. **Team có quyền tạo tech-debt ticket** và PM chấp nhận capacity 10–20% cho nó — nếu không, bạn đang ở Part 8.3 (thiếu governance) và Part 11 (nghiệm vụ của Staff: đàm phán policy).
4. **Có git history** đủ để đo churn (repo > 90 ngày commit).

---

## PART 5 — Deep Technical Exploration

### Architecture: Debt Register như một ledger

Debt register không phải wiki page list list — nó là **sổ cái có chủ định**, mỗi entry:

```typescript
interface DebtEntry {
  id: string;                     // TD-042
  title: string;                  // "PaymentService god-class"
  quadrant: "D-P" | "D-R" | "A-P" | "A-R";  // Fowler quadrant
  principalHours: number;         // giờ dọn ước tính
  interestHoursPerSprint: number; // giờ CHÊNH lệch mỗi sprint vì nợ này
  blastRadius: number;            // 1 (module) .. 5 (nhiều team/service)
  linkedItems: string[];          // PR/issue/RFC liên quan
  owner: string;                  // người trả nợ tiếp theo (đổi khi bàn giao)
  status: "PLANNED" | "IN_PROGRESS" | "PAID" | "ACCEPTED_RISK";
  detectedBy: "metrics" | "incident" | "rfc" | "review";
}
// ROI trả nợ ≈ (interestHoursPerSprint × blastRadius) / principalHours
```

Bài học Staff-level: **entry không có owner và không có interest ước tính = không tồn tại** trong mọi cuộc prioritise. Giống sổ cái kế toán, register phải được "đối soát" định kỳ (ví dụ mỗi quarter: entry PAID thật chưa? entry mới từ RFC Lesson 48 đã vào chưa?).

### Algorithms & Data Structures: code smell catalog và dependency graph

Catalog smell của Fowler (*Refactoring*, 2nd ed.) — ứng dụng trực tiếp vào việc **tìm** debt:

- **Long Method** → detection: length + complexity (Code A). Tactic: Extract Method.
- **Feature Envy** → method dùng dữ liệu class khác nhiều hơn class mình → Move Method.
- **Duplicated Code** → hai đoạn giống nhau ở 2 chỗ → Extract Common.
- **Shotgun Surgery** → *một* thay đổi phải sửa *nhiều* file rải rác → Identify gps: gom về một module (Move Method/Field, Extract Class). Detection algorithm: với mỗi PR (một logical change), đếm số file thuộc nhiều module khác nhau bị sửa song song — **change coupling graph**: nodes = file, edge weight = số PR sửa cả hai. Cụm file luôn đi cùng nhau nhưng nằm rải = candidate shotgun surgery.
- **Divergent Change** → một class bị 2 lý do khác nhau sửa thường xuyên → Split Phase / Extract Class.

Cấu trúc dữ liệu cho dependency graph: adjacency map `Map<string, Map<string, number>>`, tính connected components theo ngưỡng weight (union-find hoặc BFS) — output là "nhóm file thực tế vận hành như một module nhưng chưa được thiết kế như vậy".

### Concurrency angle: debt trong code đồng thời

Debt đồng thời là loại **lãi suất cao nhất** vì nó không lộ ra khi test đơn luồng:

- Shared mutable state không lock (ví dụ: `Map` static ghi từ nhiều request thread) — test pass 100% local, production nổ dưới load.
- Lock ordering không nhất quán → deadlock hiếm, khó reproduce, incident đắt.
- Check-then-act không atomic (`if (balance >= x) withdraw(x)`) → race mất tiền.

Tại sao lãi cao: mỗi lần sửa một phần của hệ thống, bạn phải **chứng minh** nó không vi phạm invariant đồng thời — chi phí proof cao gấp nhiều lần refactor tuần tự. Refactor thread-safety (đưa state vào actor/single-writer, immutable record, lock theo thứ tự cố định) là nợ "high interest": trả ngay khi còn 1-2 nơi, trả rất đắt khi đã 10 nơi (xem Part 7 — dual-write lệch ledger).

### Failure handling: đổi implementation không big-bang

Ba kỹ thuật an toàn, đều có mặt trong Part 6.4:

- **Branch by Abstraction**: đưa interface giữa caller và implementation cũ; thêm implementation mới cạnh bên; chọn qua config/flag. Cả hai tồn tại, rollback = đổi flag.
- **Strangler Fig**: façade bọc module cũ, dần "nuốt" các đường gọi sang module mới theo slice, module cũ co dần rồi bị gỡ (decommission) sau N release.
- **Parallel run (shadow)**: request đi cả 2 đường, đường mới chỉ ghi log/compare, không trả kết quả — đối chiếu ledger trước khi cắt (compare-then-cut). Tuyệt đối **không dual-write trần** vào 2 hệ thống không có reconciliation (Part 8.5).

### Scalability của quy trình trả nợ

- **Boy Scout vs dedicated sprint**: boy scout (dọn nhỏ mỗi PR, "leave it better") scale được khi debt *phân tán* và nhỏ; dedicated sprint scale cho debt *tích luỹ* (god-class) nhưng hay bị feature pressure nuốt (cần capacity policy cứng).
- **Small PR trên trunk-based**: PR > 400 dòng sống > 1 tuần = tín hiệu refactoring quá to → cắt nhỏ (mỗi bước behavior-preserving, test xanh mỗi bước).
- **Semantic vs syntactic diff**: rename lớn tạo diff syntactic khổng lồ → chôn lỗi thật. Xử lý: tách PR "chỉ rename/format" (không đổi logic) khỏi PR "đổi logic", dùng IDE-safe refactor để compiler chứng minh equivalence.

### Scalability: code chết, spike, pre-PMF

Không phải debt nào cũng trả: debt trong code **sắp bị xóa** (feature flag tắt, module deprecated) → trả = vứt tiền; spike exploratory sẽ bị xoá trong 2 tuần → không cần test đầy đủ (và phải ghi rõ "spike, sẽ xoá"); startup pre-PMF → vận tốc sống còn hơn perfection (nhưng vẫn phải *ghi nhận* debt để không ngạc nhiên khi scale).

<!-- CHUNK3_END -->

---

## PART 11 — Staff Engineer Perspective

### Senior Engineer cần gì

- Hiểu Fowler's Technical Debt Quadrant và phân loại được debt.
- Có thể viết characterization test (golden master).
- Biết cách refactor an toàn: Extract Method, Replace Magic Number, từng bước, test xanh mỗi bước.
- Có thể đo debt proxy bằng script (Code A).

### Staff Engineer cần sâu hơn

- **Design debt register platform** cho toàn công ty: không chỉ track debt của 1 team, mà xây dựng hệ thống để mọi team có thể track.
- **Xác định policy trả nợ (debt repayment policy)**: 10–20% capacity, không thương lượng. Đàm phán với PM để có capacity cứng.
- **Prioritize debt bằng kinh tế**: không phải bằng thẩm mỹ code. Dùng ROI formula: `(interest × blastRadius) / principal`.
- **Mentor senior engineers**: dạy characterization test, kỹ thuật refactoring, cách đo lường debt.
- **Cân bằng trả nợ vs phát triển feature**: không quá thận trọng (debt tích luỹ), không quá liều lĩnh (không ship feature nào).

### Principal Engineer quan tâm chiến lược

- **Technology portfolio management**: giống danh mục đầu tư, đa dạng hoá rủi ro. Không đặt tất cả trứng vào một giỏ.
- **Architecture debt**: debt không chỉ là code, mà còn là kiến trúc. Architecture debt đắt hơn code debt — trả bằng cách gộp services, không phải tách thêm.
- **Organizational capability**: công ty có năng lực để adopt công nghệ này không?
- **Long-term bet**: lộ trình công nghệ 5 năm.

### Quyết định kiến trúc

- **Staff/Principal quyết định "debt policy"** chứ không quyết định từng debt cụ thể.
- **Thiết lập "guardrails"**: "mọi PR phải có test", "mọi refactor phải có characterization test", "mọi debt entry phải có owner".
- **Xây dựng "khung quyết định"** để các team tự prioritize debt, không cần micromanage.

### Ảnh hưởng đa-team

- **Trả nợ ảnh hưởng nhiều team**: frontend, backend, DevOps, data.
- **Staff/Principal phải điều phối sự nhất quán giữa các team**: đảm bảo mọi team đồng nhất về debt policy.
- **Giải quyết xung đột**: team A muốn trả debt, team B muốn ship feature → điều phối quyết định, không áp đặt.

### Trade-offs tổ chức

- **Trả nợ vs phát triển feature**: quá thận trọng → debt tích luỹ, quá liều lĩnh → không ship feature nào. Cân bằng: 70% feature, 20% incremental debt repayment, 10% experimental.
- **Trung tâm hoá vs tự chủ**: debt register tập trung vs quyền tự quyết của team. Cân bằng: guideline tập trung, quyết định để team.
- **Ngắn hạn vs dài hạn**: quick win (trả debt dễ) vs strategic bet (trả debt lớn). Cân bằng: trả debt lãi cao trước, nhưng không bỏ qua debt lớn.

### Case study đa-team: trả nợ slice hay full module khi contract BNPL đang chờ? (Meridian Commerce)

**Scenario** (mô phỏng, số liệu minh hoạ): Meridian Commerce — e-commerce 450K MAU, 90 kỹ sư, monolith Java 17 ~480K dòng. Nợ lớn nhất trong register: **TD-042 — god-class `OrderProcessor`** trong OrderModule (45K dòng, method `process()` 800 dòng, cyclomatic 34, 0 characterization test). Đo bằng Code A (PART 3): churn top-1 repo; mỗi feature payment đụng 12 file. Đây là quyết định Principal-level: đụng 3 team, ràng buộc contract, và sai thì đắt cả hai hướng.

**3 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|------|--------|----------------------------------|
| **Checkout** | 10 eng | Ship BNPL với partner FinPay trong **6 tuần** — contract phạt **$25K/tháng** nếu trễ; Product đã cam kết từ quý trước |
| **Payments** | 8 eng | Mỗi incident payment phải sửa trong 800-line `process()`; **6 incident/tháng** quý trước — muốn extract PaymentStep ra ngay |
| **Platform** | 9 eng | Deploy monolith 45 phút, không rollback được theo module — muốn tách OrderModule thành deploy unit riêng |

**Xung đột ưu tiên (3 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Capacity 6 tuần | Checkout: 100% cho BNPL | Platform: 1 sprint trả nợ TD-042 đầy đủ | Cùng một pool capacity; chưa ai quantify **interest thật** của TD-042 |
| Trả nợ bao nhiêu | Payments: extract PaymentStep ngay (3–5 ngày) | Checkout: freeze OrderModule trọn 6 tuần BNPL | Payments thấy lãi cao nhất ở payment path; Checkout sợ regression khi ship việc lớn |
| Ai chịu trách nhiệm trễ? | PM: debt policy 20% là việc engineering tự quyết | Engineering: contract penalty $25K/tháng — ai approve cắt capacity feature? | Debt policy chưa có quy tắc cắt capacity khi đụng deadline contract |

**Cách resolve — 5 bước, Staff làm decider-facilitator:**

1. **Chấm scorecard TRƯỚC khi họp** (template ở mục dưới): TD-042 = Severity 4 × Frequency 5 × Blast 4 = **80 → band PAY NOW**. Nhưng "PAY NOW" ≠ "big-bang" — xem bước 2.
2. **Tách quyết định theo reversibility** (mục "Quyết định kiến trúc" ở trên):
   - (a) **Extract PaymentStep** — branch by abstraction + 8 characterization test, **3 ngày**, reversible (rollback = tắt flag) → làm ngay trong 20% capacity, *không* freeze BNPL;
   - (b) **Tách OrderModule thành deploy unit** — one-way door, cần RFC, lên **Q+1** sau khi BNPL ship;
   - (c) **Ship BNPL** — giữ nguyên ~80% capacity còn lại cho Checkout.

   Gộp 3 quyết định có reversibility khác nhau thành 1 = deadlock (bài học L44). Tách ra: Payments thắng ở (a), Platform có lịch rõ ở (b), Checkout thắng ở (c).

3. **Quantify cost of delay CẢ HAI HƯỚNG** trước khi chốt (bảng tài chính bên dưới): hoãn BNPL 1 tháng = $25K penalty; không trả slice = interest 40h/sprint × blast 3 + incident tiếp tục.
4. **Decision record 1 trang**: 1 approver duy nhất (Staff Platform), RFC async 3 ngày cho 3 team — silence = consent; ghi rõ revisit date cho (b) và kill criteria.
5. **Measure trước/sau 90 ngày**: interest giờ/sprint, incident/tháng, số file/feature — số từ git + dashboard, không phải cảm nhận.

**Kết quả (mô phỏng, 90 ngày):**

- BNPL ship đúng **tuần 6** — 0 penalty FinPay (Checkout đạt mục tiêu).
- PaymentStep extract xong **3 ngày, 8/8 golden test xanh, 0 regression** (Payments đạt mục tiêu).
- RFC tách OrderModule approved với lịch Q+1 + kill criteria (Platform có đường đi, không bị bỏ rơi).
- Incident payment liên quan `OrderProcessor`: **6/tháng → 1.5/tháng (−75%)**; interest: **40h → 12h/sprint**; ROI thực tế của 24h principal = (28 × 3) / 24 ≈ **3.5** — tiết kiệm ~70h mỗi sprint cho 3 team.
- **Anti-pattern đã tránh**: "big-bang paydown trước feature" — phương án B trong bảng TCO dưới *đắt hơn cả giữ nợ* vì cost of delay nuốt hết tiết kiệm.

### Phân tích định lượng: lãi suất nợ, cost of delay, TCO 6 tháng, sensitivity

Principal không bàn "nợ xấu hay đẹp" — bàn *lãi suất bao nhiêu, trả bao giờ, quyết định có robust trước sai lệch không*. Số liệu case study Meridian (mô phỏng; loaded cost **$85/h**; sprint = 2 tuần; 12 sprint / 6 tháng):

**1. Lãi suất tech debt — đo bằng giờ, không bằng cảm nhận:**

```text
interest/sprint ≈ (Δgiờ mỗi change vì nợ) × (số change/sprint) + giờ firefighting/sprint

TD-042 đo được từ 6 tháng git + ticket history (cách đo, không phải ước lượng):
  Δfeature   = 8 ngày (thực tế) − 3 ngày (baseline nếu module sạch) = 5 ngày
  incident   = 6/tháng × 4h
  → Cộng dồn theo sprint: interest ≈ 40h/sprint
    (đã include cả Δfeature và firefighting — đừng cộng hai lần)
  → Phân rã để trả nợ: payment-path extract được ≈ 28h,
    phần OrderProcessor còn lại ≈ 12h — đúng số còn lại
    sau khi extract PaymentStep ở case study
interestRate $ = 40h × $85 = $3,400/sprint ≈ $6,800/tháng
"Debt interest rate %" ≈ interestHours / capacityHours = 40/80 = 50% capacity team payment
  — nợ này đang ăn một nửa năng suất: đó là ngôn ngữ stakeholder hiểu
```

**2. Cost of delay (CoD) — giá của việc KHÔNG quyết định:**

```text
CoD/sprint = interest tránh được nếu trả + penalty contract bị trễ + cơ hội feature bị block

Hướng 1 — hoãn BNPL để trả nợ full:  CoD ≈ $25K/tháng penalty FinPay
Hướng 2 — không trả slice:            CoD ≈ interest tiếp tục 40h/sprint × $85
                                      + incident 6/tháng × $4.5K business cost
                                      ≈ $3.4K/sprint + $27K/tháng (mô phỏng)
Cả hai hướng đều tốn tiền — câu hỏi không phải "trả hay không" mà là "trả bao nhiêu, khi nào"
```

**3. TCO 6 tháng — giữ nợ vs trả nợ (3 phương án):**

| Thành phần (6 tháng) | A: Giữ nợ (status quo) | B: Trả full 2 sprint rồi mới ship | C: Trả slice PaymentStep 3 ngày — **đã chọn** |
|----------------------|------------------------|-----------------------------------|-----------------------------------------------|
| Principal (giờ trả nợ) | — | 160h = $13.6K | 24h = $2.0K |
| Interest engineering (giờ) | 40 × 12 = 480h = $40.8K | 80h (2 sprint đầu) + 10 × 10 = 180h = $15.3K | 40h (sprint đầu) + 12 × 11 = 172h = $14.6K |
| Incident eng. (giờ) | 6 × 4 × 6 = 144h = $12.2K | ~40h = $3.4K | ~54h = $4.6K |
| Cost of delay BNPL | $0 | **$25K** (trễ ~1 tháng contract) | $0 (không cắt capacity feature) |
| **TCO 6 tháng** | **≈ $53.0K** | **≈ $57.3K** | **≈ $21.2K** ✓ |

**Đọc bảng**: phương án B (trả nợ "cho đúng" trước khi ship) *đắt hơn cả giữ nợ* — $25K CoD nuốt hết $37.8K tiết kiệm interest. Đây là lý do "priority paydown" không phải "full paydown": slice lãi cao nhất (PaymentStep = 28h/sprint của 40h) lấy ROI ≈ 3.5 với CoD $0. **Break-even phương án C**: $2.0K principal ÷ tiết kiệm ~$5.3K/tháng so với A ≈ **0.4 tháng (dưới 2 tuần)**.

**4. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|-----------|----------|------------------|---------------------------|
| Interest ±30% | 40h → 28h hoặc 52h/sprint | A: $41K–$65K; C: $17K–$26K | **Không** — C vẫn thắng mọi mức; đừng dùng "chưa chắc interest" làm cái cớ trì hoãn |
| CoD BNPL = $0 | Negotiate được hoãn penalty (rủi ro: mất partner) | B rơi xuống ≈ $32.3K | B vẫn thua C ($21.2K) — full paydown không thắng kể cả khi CoD = 0 |
| Feature volume −50% | Quý chậm, chỉ 0.5 feature payment/sprint | A ≈ $32.6K; C ≈ $14K | C vẫn thắng, nhưng **ROI trả nợ giảm ~2×** → revisit register mỗi quarter, không set-and-forget |
| Chỉ big-bang được | Extract PaymentStep không khả thi (coupling cứng hơn ước tính) | C không tồn tại; phải chọn A hoặc B | **Đổi** — khi đó B cần RFC + đàm phán CoD với FinPay *trước* khi commit; đây mới là lúc họp đa-team |
| Loaded cost $85 ± 30% | $60–$110/h | Thứ tự A/B/C giữ nguyên | Không — chi phí lao động scale đồng đều mọi phương án |

> **Quy tắc sensitivity cho Principal**: Nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu (verify contract, đo churn thật, ước tính lại principal) rồi chốt, đừng tin điểm số. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date vào decision record. Trường hợp C ở trên: thắng trên mọi trục hợp lý = chắc chắn; ngoại lệ "chỉ big-bang được" chính là lý do phải estimate principal bằng cách *spike 1 ngày*, không phải ngồi bàn vô hạn.

### Framework: Tech Debt Scorecard + rubric ưu tiên paydown

ROI formula (PART 5) cho thứ tự; **scorecard** cho cánh cửa vào register; **rubric** cho lúc tranh chấp capacity. Cả ba đi cùng nhau — template dưới đây điền được cho mọi entry (dán vào issue tracker / spreadsheet):

```text
════════════════════════════════════════════════════════
TECH DEBT SCORECARD — điền cho mỗi entry
════════════════════════════════════════════════════════
ID: TD-____    Date: __/__    Owner: ________
Title: ______________________________
Fowler quadrant: D-P / D-R / A-P / A-R   (bảng PART 4)
Detected by: metrics / incident / rfc / review

Severity (S) 1-5 — debt này gây hại đến mức nào?
  1 = cosmetic      2 = khó hiểu nhưng không hỏng
  3 = feature chậm / thêm effort           4 = incident định kỳ
  5 = mất tiền / data / compliance

Frequency (F) 1-5 — hot-spot được đụng bao often? (git churn)
  1 = vài lần/năm   2 = mỗi tháng    3 = mỗi sprint
  4 = vài PR/tuần   5 = hàng ngày, nhiều team đụng

Blast radius (B) 1-5 — ảnh hưởng bao nhiêu nơi?
  1 = 1 module      2 = nhiều module, 1 service
  3 = 1 service production    4 = 2–3 team
  5 = org-wide / multi-service

SCORE = S × F × B   (thang 1–125)

Interest (giờ/sprint): ____   Principal (giờ): ____
ROI = (interest × B) / principal = ____

Priority band (rubric dưới):
  ≥ 60   → PAY NOW      (dedicated capacity sprint này)
  25–59  → PLAN         (quận này, cắt từ 10–20% capacity)
  10–24  → BOY SCOUT    (dọn mỗi PR tình cờ đụng tới)
  < 10   → ACCEPT / BACKLOG (ghi nhận, không trả — ghi lý do)

Status: PLANNED / IN_PROGRESS / PAID / ACCEPTED_RISK
Revisit date: __/__   (tối đa 90 ngày — entry không revisit = entry chết)
Linked: PR / RFC / incident / dashboard
════════════════════════════════════════════════════════
```

**Rubric ưu tiên paydown khi tranh chấp capacity** (dùng khi 2 entry cùng band, hoặc debt vs feature) — chấm theo thứ tự, tie-break ở dòng đầu tiên thắng:

| Thứ tự tie-break | Thắng khi | Thua khi |
|------------------|-----------|----------|
| **1. CoD của đối thủ đang chờ** | Feature đối diện có deadline contract/penalty (BNPL $25K/tháng) → tính cả hai hướng như bảng TCO | Feature là "nice to have" — CoD ≈ 0, debt thắng |
| **2. ROI cao trước** | (interest × B) / principal lớn — slice lãi cao nhất thắng dù "nợ gốc" chưa xong | Principal khổng lồ, interest nhỏ → trả sau, ghi ACCEPTED_RISK có kỳ hạn |
| **3. Slice được không?** | Tách được phần lãi cao nhất < 1 tuần, reversible → làm ngay (PaymentStep 3 ngày) | Chỉ big-bang trả được → bắt buộc RFC đa-team + estimate spike 1 ngày, không quyết trong standup |
| **4. One-way door đóng options?** | Đang mỗi ngày tăng thêm chỗ phải sửa (đóng option: thêm provider, đổi DB) → khẩn cấp hơn interest thuần | Debt reversible, trả lúc nào cũng được → xếp lịch, không tranh capacity |
| **5. Code sắp chết?** | Module/feature flag sẽ bị xóa trong 1–2 sprint → **không trả**, ghi ACCEPTED_RISK + ngày xóa | Code sống > 6 tháng nữa → không dùng cờ này để né trả nợ |

**Map Fowler quadrant → cách xử lý** (chi tiết bảng ở PART 4; ô quyết định treatment, không quyết định priority):

| Quadrant | Treatment chuẩn | Ví dụ (case study trên) |
|----------|-----------------|-------------------------|
| **Prudent-Deliberate** | Backlog + scorecard + capacity 10–20% — nợ "có chủ đích" | TD-042 đã ghi register từ quý trước nhưng chưa capacity |
| **Prudent-Accidental** | Boy scout + kiến thức chia sẻ — đã biết cách tốt hơn, cải tiến dần | PaymentStep extract là kỹ thuật team đã biết nhưng chưa làm |
| **Reckless-Accidental** | Đào tạo + review guardrail — khoảng trống *năng lực*, không phải backlog | Junior viết god-class 800 dòng không ai review |
| **Reckless-Deliberate** | Văn hoá & chính sách — RFC/ADR + leadership; ticket không chữa được | "Quality không quan trọng bằng tốc độ" — quyết định policy, không phải kỹ thuật |

> **Ba công cụ, ba câu hỏi**: **Scorecard** trả lời "entry này có xứng đáng vào register không?" (S×F×B). **ROI + TCO/sensitivity** trả lời "trả bây giờ hay sau, slice hay full?" (bảng trên). **Rubric tie-break** trả lời "đụng nhau thì ai thắng?" (CoD → ROI → slice → one-way door → code chết). Senior chạy cả ba trên debt của team mình; Staff chuẩn hoá template cho công ty; Principal viết policy một lần để mọi team tự resolve nhất quán — đúng mục "Quyết định kiến trúc" ở đầu PART.

### Template RFC 1 trang cho debt decision đa-team

Khi debt entry có blast radius >1 team (ví dụ TD-042 ở case study trên đụng Checkout/Payments/Platform), Staff/Principal không quyết trong standup — yêu cầu owner viết RFC 1 trang theo template dưới. RFC tốt không dài; RFC tốt buộc người viết *định lượng* thay vì mô tả. Đây là template cụ thể thay vì "viết design doc đi" chung chung: mỗi mục có sẵn chỗ điền, reviewer biết chính xác đang thiếu gì.

```markdown
# RFC: [TD-ID] [Title] — Debt repayment decision
**Author**: [Tên] · **Status**: Draft / In-review / Approved / Superseded-by-[X]
**Date**: YYYY-MM-DD · **Review deadline**: YYYY-MM-DD (7 ngày kể từ gửi)
**Affected teams**: [Team A, Team B, ...] · **Blast radius**: [1–5]
**Fowler quadrant**: [D-P / D-R / A-P / A-R] · **Scorecard score**: [S×F×B = ?]

## 1. Debt statement (3–4 dòng)
[Debt là gì, đo được bằng số. Không kể chuyện.]
Ví dụ: "TD-042 — god-class OrderProcessor 800 dòng, cyclomatic 34,
0 characterization test. Interest đo được: 40h/sprint (≈$3,400).
Incident liên quan: 6/tháng, mỗi incident 4h firefighting."

## 2. Proposed repayment (5–7 dòng)
[Làm gì, slice nào trước, slice nào sau. Kèm diagram nếu >2 component.]
Ví dụ: "Slice 1: Extract PaymentStep (3 ngày, branch-by-abstraction,
8 characterization test, reversible). Slice 2: Tách OrderModule
thành deploy unit (Q+1, cần RFC riêng)."

## 3. Alternatives considered (mỗi alternative 2–3 dòng)
| Alternative | Pros | Cons | Lý do loại |
|---|---|---|---|
| A: giữ nợ (status quo) | 0 chi phí | interest 40h/sprint × 12 = $40.8K/6 tháng | đắt hơn trả slice |
| B: trả full 2 sprint rồi mới ship | debt hết hẳn | CoD $25K penalty BNPL | TCO $57.3K > A ($53K) |
| C: trả slice PaymentStep 3 ngày | CoD $0, ROI 3.5 | chỉ giảm 70% interest | **đã chọn** |

## 4. Cost & timeline
- Principal: [X giờ] × [$Y/h loaded] = [$Z]
- Interest tránh được: [W giờ/sprint] × [N sprint] = [$V]
- Ship date dự kiến: [YYYY-MM-DD]
- Break-even: [N tháng] (principal ÷ tiết kiệm/tháng)

## 5. Risks & pre-mortem
Giả sử sau 90 ngày repayment FAIL. Nguyên nhân có thể là gì?
1. [R1 — ví dụ: coupling cứng hơn ước tính, slice không tách được]
2. [R2 — ví dụ: characterization test miss branch, regression production]
3. [R3 — ví dụ: team Checkout bị pull vào feature khác, không có capacity review]

## 6. Rollback conditions (điều kiện đảo ngược)
Repayment bị HỦY nếu sau [N ngày]:
- [Metric A] không đạt [ngưỡng] (ví dụ: incident rate không giảm 50%)
- [Metric B] vượt [ngưỡng] (ví dụ: lead time tăng thay vì giảm)
Rollback plan: [làm gì khi hủy — revert flag, giữ characterization test, ghi ACCEPTED_RISK]

## 7. Decision requested
[ ] Approve  [ ] Approve with changes  [ ] Reject  [ ] Defer to Q[N]
Approvers: [@Staff-Platform, @affected-team-leads]

## 8. Decision log (điền SAU khi review)
- Quyết định: [approve/reject/defer]
- Lý do: [1–2 dòng]
- Ngày: YYYY-MM-DD
- Revisit date: [tối đa 90 ngày]
- Link đến PR / RFC update (nếu có):
```

> **Tại sao 1 trang, không phải 10**: RFC dài = người viết chưa nghĩ đủ. Nếu không nén được vào 1 trang, nghĩa là debt chưa được hiểu rõ hoặc scope chưa được cắt đúng. 1 trang A4 với 8 mục trên là đủ cho 90% debt decision đa-team; 10% còn lại (migration toàn công ty, thay đổi kiến trúc cốt lõi) có thể cần 3–5 trang, nhưng vẫn phải có 8 mục này.

### Decision framework cho debt prioritization — chọn debt nào trả trước

Khi có N debt entry trong register, Principal cần cách chọn entry nào nên trả ngay, entry nào nên để team tự xử lý. Framework 4 tiêu chí, mỗi tiêu chí 1–5 điểm:

| Tiêu chí | Câu hỏi | 1 điểm | 5 điểm |
|----------|---------|--------|--------|
| **Interest rate** | Debt ăn bao nhiêu capacity mỗi sprint? | <5% capacity team | >30% capacity team |
| **Reversibility** | Quyết định trả nợ có đảo ngược được không? | One-way door (không quay lại được) | Two-way door (thử rồi hủy dễ) |
| **Blast radius** | Debt ảnh hưởng bao nhiêu team? | 1 module, 1 team | >3 team, org-wide |
| **Strategic alignment** | Khớp với roadmap công ty quý này? | Không khớp | Khớp trực tiếp 1 initiative |

Cách dùng:
- **Tổng >14**: candidate mạnh cho dedicated capacity — Staff/Principal nên đầu tư artifact và điều phối.
- **Tổng 10–14**: gray zone — chạy TCO (mục trên) để quyết định; nếu ROI >2.0 trong 6 tháng, trả ngay; ngược lại, boy scout.
- **Tổng <10**: boy scout hoặc ACCEPTED_RISK — Staff/Principal không nên micromanage. Ghi decision log: "không phải debt ưu tiên quý này" để lần sau cùng câu hỏi xuất hiện, lịch sử trả lời thay.

Áp dụng cho case study Meridian Commerce (TD-042):

| Debt entry | Interest rate | Reversibility | Blast radius | Alignment | Tổng | Quyết định |
|------------|---------------|---------------|--------------|-----------|------|------------|
| TD-042: Extract PaymentStep (slice) | 5 (50% capacity team Payment) | 4 (reversible, tắt flag) | 4 (3 team) | 4 (khớp BNPL launch) | **17** | Dedicated capacity sprint này |
| TD-042: Tách OrderModule thành deploy unit | 3 (20% capacity team Platform) | 2 (one-way door) | 5 (org-wide) | 3 (khớp Q+1 roadmap) | **13** | Gray zone — TCO xác nhận, lên Q+1 |
| TD-043: Magic number trong discount logic | 2 (5% capacity) | 5 (reversible) | 1 (1 module) | 2 (không khớp) | **10** | Boy scout — dọn khi tình cờ đụng |

Khung này không thay thế judgment — nó *cấu trúc hóa* judgment. Khi 3 team lead ngồi cùng phòng, framework biến cuộc tranh luận từ "tôi nghĩ debt này quan trọng" thành "interest rate 5, reversibility 4, tổng 17 — đây là dedicated capacity, chúng ta thống nhất chưa?". Sự minh bạch đó chính là ảnh hưởng của Staff/Principal.

### RFC checklist — trước khi gửi review

Staff/Principal (hoặc bất kỳ ai viết RFC debt) chạy checklist này trước khi gửi. Mỗi mục không đạt = RFC bị trả về, không cần đọc tiếp.

- [ ] **Debt statement có số**: ít nhất 2 metric đo được (interest giờ/sprint, incident rate, lead time), có baseline, có nguồn dữ liệu (git + dashboard, không phải cảm nhận).
- [ ] **Scope cắt rõ**: có mục "Out of scope" — nếu không có, scope đang phình. Ví dụ: "Slice 1: Extract PaymentStep. Out of scope: tách OrderModule (lên Q+1)."
- [ ] **Alternatives có lý do loại**: không chỉ liệt kê, mà giải thích *tại sao* mỗi alternative bị loại — bằng số (TCO) hoặc bằng ràng buộc kỹ thuật (coupling cứng, không slice được).
- [ ] **Cost có đơn giá**: giờ × đơn giá nội bộ ($85/h), không dùng "khoảng", "chừng", "tầm". Principal không approve cost mơ hồ.
- [ ] **Pre-mortem có ít nhất 3 nguyên nhân**: nếu chỉ có 1, người viết chưa nghĩ đủ. Ví dụ: coupling cứng hơn ước tính, characterization test miss branch, team bị pull vào feature khác.
- [ ] **Rollback conditions định lượng**: "nếu metric X không đạt Y sau N ngày" — không phải "nếu mọi thứ không ổn". Ví dụ: "nếu incident rate không giảm 50% sau 90 ngày, hủy slice, revert flag."
- [ ] **Affected teams được liệt kê tên**: mỗi team có 1 người được chỉ định review, tên cụ thể trong RFC. Không ghi "các team liên quan" chung chung.
- [ ] **Review deadline có ngày**: 7 ngày làm việc là chuẩn; dài hơn = RFC chết trong inbox. Silence = consent phải được ghi rõ.
- [ ] **Decision log trống**: mục 8 để trống, điền SAU khi review — không điền trước.
- [ ] **Độ dài <=1 trang A4** (hoặc <=3 trang với debt kiến trúc cốt lõi, kèm lý do ở đầu RFC).

> **Lỗi phổ biến của Staff/Principal mới**: **Viết RFC thay vì buộc team viết**. Staff/Principal không viết RFC cho mọi debt entry — Staff/Principal viết RFC cho 1–2 entry đầu làm mẫu, rồi buộc team owner viết. Nếu Staff viết hộ, team không học được cách định lượng, và Staff thành bottleneck. Quy tắc: Staff/Principal review 100% RFC đa-team, nhưng viết <20%.

### Org governance metrics — Principal đo sức khỏe debt toàn công ty

Principal không track từng debt entry — Principal track *sức khỏe debt portfolio* toàn công ty theo 5 chỉ số hàng quý. Mỗi chỉ số có ngưỡng cảnh báo và hành động cụ thể:

| Metric | Cách đo | Ngưỡng khỏe mạnh | Ngưỡng cảnh báo | Hành động khi vượt ngưỡng |
|--------|---------|-------------------|-----------------|---------------------------|
| **Debt interest rate %** | Tổng interest giờ/sprint ÷ tổng capacity giờ/sprint (toàn công ty) | <15% | >25% | >25%: nợ đang ăn năng suất — buộc mọi team allocate 20% capacity quý sau, không thương lượng |
| **Debt age distribution** | % entry có age >180 ngày (từ ngày detect đến ngày PAID/ACCEPTED_RISK) | <20% | >40% | >40%: nợ đang tích luỹ — review register, đóng entry không còn relevant, escalate entry vẫn relevant nhưng không có capacity |
| **Paydown velocity** | Số entry PAID / quý ÷ tổng entry trong register | >30%/quý | <15%/quý | <15%: trả nợ quá chậm — tăng capacity allocation, hoặc giảm scope entry (slice nhỏ hơn) |
| **Regression rate sau refactor** | % PR refactor gây incident P2/P3 trong 30 ngày sau merge | <5% | >15% | >15%: characterization test không đủ — bắt buộc golden master test trước mọi refactor, training lại team |
| **Debt detection source** | % entry detect bởi metrics (Code A) vs incident vs review | >50% từ metrics | >60% từ incident | >60% từ incident: proactive detection không hoạt động — deploy Code A dashboard, training team dùng scorecard |

5 chỉ số này được hiển thị trên dashboard công khai (toàn công ty xem được), cập nhật hàng quý từ debt register + git + incident system. Principal review dashboard trong quarterly business review, escalate nếu >2 chỉ số vượt ngưỡng cảnh báo.

> **Tại sao 5 chỉ số này, không phải nhiều hơn**: 5 chỉ số là đủ để cover 5 khía cạnh then chốt: *lãi suất* (nợ đắt không), *tuổi nợ* (nợ có bị bỏ quên không), *tốc độ trả* (trả đủ nhanh không), *chất lượng trả* (trả có an toàn không), *proactive detection* (có tìm ra nợ trước khi nó nổ không). Thêm metric nữa = vanity metric, team gaming. Ít hơn = không cover đủ góc.
