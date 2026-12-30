# Lesson 74 — Progressive Delivery: Feature Flags, Canary, Blue-Green, Argo Rollouts & Flag Hygiene

**Stage 5 — Delivery & Reliability Engineering | Bài trước: lesson_73 (Performance Engineering) | Bài sau: lesson_75 (Multi-tenancy & SaaS Architecture)**

> *"Deploy không phải là Release. Code chạy trong production 100 lần/ngày là bình thường — nhưng 100% users thấy một feature mới trong cùng một phút là một quyết định kinh doanh, không phải một quyết định kỹ thuật."*

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Phân biệt được 4 chiến lược Progressive Delivery: Feature Flags, Canary Release, Blue-Green Deployment, Rolling Update — theo blast radius, rollback speed, infra cost và khi nào chọn loại nào.
2. Triển khai Feature Flag evaluation engine với Java 17: percentage rollout (stable bucketing), attribute targeting, cache TTL 5s, fallback khi flag service down.
3. Cấu hình Argo Rollouts để thực hiện Canary release tự động với AnalysisTemplate (Prometheus metrics), và giải thích từng gate: absolute threshold → statistical significance → sample size.
4. Thiết kế Blue-Green deployment trên Kubernetes: health check trước switch, traffic switching qua Service selector, verify sau switch, rollback tự động, scale-down environment cũ.
5. Xây dựng Flag Hygiene pipeline: detect stale flags (>90 ngày), never-enabled flags, missing governance (owner/ticket/expiry), automate cleanup.
6. Đánh giá trade-offs giữa các strategy theo risk tolerance, team size, infrastructure maturity — và lập được roadmap áp dụng theo từng phase.

**Prerequisites:**

- Bài 73: Performance Engineering — đã hiểu error budget, SLO/SLA, latency percentiles (đây chính là "gates" của progressive delivery).
- Kubernetes cơ bản: Deployment, Service, selector, `kubectl apply/patch`.
- Kiến thức xác suất cơ bản: tỷ lệ, khoảng tin cậy, p-value (dùng cho canary analysis).

**Liên hệ bài trước:** Bài 73 đo lường hệ thống bằng metrics (p99, error rate). Bài này dùng đúng những metrics đó làm **điều kiện tự động hóa việc deploy** — observability là điều kiện tiên quyết, không phải optional.

**Liên hệ bài sau:** Bài 75 (Multi-tenancy) sẽ dùng feature flags như một cơ chế phân tầng tính năng (tiered features) cho nhiều tenants trên cùng infrastructure — flag chính là "permission flag" đầu tiên của multi-tenant system.

---

## PART 2 — Problem First

### Tình huống mở đầu

E-commerce platform **5M DAU**, team deploy **15 lần/ngày**. Mỗi release có **2% risk** gây incident. Deploy full traffic:

```
15 deploy/ngày × 2% risk = 0.3 incident/ngày
Mỗi incident ảnh hưởng 100K users (100% traffic)
Rollback do database migration không reversible: 45 phút
```

Câu hỏi mở bài:

> **"Làm thế nào để giảm blast radius từ 100% xuống dưới 5% mà vẫn maintain deployment velocity 15 lần/ngày?"**

Các câu hỏi cụ thể:

- Bug trong payment flow mới merge — tại sao nó phải chạy cho **cả 100K users checkout cùng lúc** thay vì 1%?
- Code đã deploy nhưng feature chưa ready — tại sao chúng ta phải **ghép deployment với release** bằng cách chờ release schedule?
- Rollback mất 45 phút vì DB migration không reversible — có cách nào rollback bằng **0 giây** không?
- Một incident khiến 100K users mất tiền — blast radius tính thế nào để **chứng minh** 1% traffic an toàn hơn?
- A/B testing 2 variants — traffic split làm bằng nginx rule thủ công, tại sao không có infrastructure cho việc đó?

**Pain points của big-bang deployment:**

- **Big bang**: 100% traffic → 100% risk khi có bug. Không có khái niệm "thử trước".
- **Rollback chậm**: database migration không reversible, rollback mất 45 phút (và data đã ghi thì mất).
- **Feature coupling**: code đã merge nhưng chưa ready to release → bị block bởi release schedule → team sợ deploy → deploy to hơn, ít lần hơn, risk mỗi lần cao hơn (vòng xoáy ngược).
- **Incident blast radius**: một bug payment flow ảnh hưởng toàn bộ checkout — không cách nào "chỉ sai cho 1% users".
- **A/B testing khó**: không có infrastructure split traffic theo user segment → mọi experiment đều là big-bang.

**Motivation:** Progressive Delivery trả lời câu hỏi trên bằng cách **segment traffic thành từng bước có kiểm soát**, mỗi bước có gate tự động. Kết quả đo được (case study PART 11): blast radius 100% → 3%, MTTR 45 phút → 5 phút, deploy frequency 15 → 50 lần/ngày. Đây là lý do Netflix, Google, và mọi fintech scale-up đều đầu tư progressive delivery **trước** khi tăng deployment velocity.

---

## PART 3 — Runnable Code First

### Overview

Bốn artifacts, tất cả chạy được trên máy bạn (Java 21 single-file, Python 3.12, Node 22+ type-stripping):

| # | File | Ngôn ngữ | Chạy bằng | Demo cái gì |
|---|---|---|---|---|
| 1 | `FeatureFlagEvaluator.java` | Java 17 | `java FeatureFlagEvaluator.java` | Percentage rollout, attribute rule, cache, fallback |
| 2 | `canary-analysis.py` | Python 3 | `python3 canary_analysis.py` | 4 gates: threshold, latency, significance, sample size |
| 3 | `canary-rollout.yaml` | Kubernetes/Argo | `kubectl apply -f canary-rollout.yaml` | Canary 5→25→50→100% với Prometheus analysis |
| 4 | `blueGreenSwitch.ts` | TypeScript | `node blueGreenSwitch.ts` | Health check → switch → verify → rollback → Slack |

### Code 1 — Feature Flag Evaluator (Java 17)

File: `FeatureFlagEvaluator.java`

```java
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * FeatureFlagEvaluator — self-contained evaluator mẫu cho Lesson 74.
 * Tính năng: percentage rollout (stable bucketing), attribute targeting,
 * cache TTL 5s, fallback khi flag service "down".
 * Chạy: java FeatureFlagEvaluator.java
 */
public class FeatureFlagEvaluator {

    // ---------- Flag definition ----------
    static final class Flag {
        final String name;
        final boolean defaultValue;
        final int rolloutPercent;              // 0..100
        final Map<String, String> requiredAttrs; // attr -> expected value (AND)

        Flag(String name, boolean defaultValue, int rolloutPercent, Map<String, String> requiredAttrs) {
            this.name = name;
            this.defaultValue = defaultValue;
            this.rolloutPercent = rolloutPercent;
            this.requiredAttrs = requiredAttrs;
        }
    }

    // ---------- Cache entry ----------
    static final class CacheEntry {
        final boolean value;
        final long expiresAtMs;
        CacheEntry(boolean value, long ttlMs) {
            this.value = value;
            this.expiresAtMs = System.currentTimeMillis() + ttlMs;
        }
        boolean expired() { return System.currentTimeMillis() > expiresAtMs; }
    }

    private static final long TTL_MS = 5_000;
    private static final int BUCKETS = 100;

    private final Map<String, Flag> flagStore = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();
    // last-known state dùng khi service down (được ghi mỗi lần evaluate thành công)
    private final Map<String, CacheEntry> lastKnown = new ConcurrentHashMap<>();
    private volatile boolean serviceUp = true;   // giả lập flag service health
    private long cacheHits = 0, cacheMisses = 0, fallbacks = 0;

    // ---------- Registration ----------
    void register(Flag flag) { flagStore.put(flag.name, flag); }

    // ---------- Stable bucketing: FNV-1a 32-bit ----------
    static int bucket(String key) {
        int hash = 0x811c9dc5;
        for (byte b : key.getBytes(StandardCharsets.UTF_8)) {
            hash ^= (b & 0xff);
            hash *= 0x01000193;   // FNV prime 32-bit
        }
        return Math.floorMod(hash, BUCKETS);   // 0..99
    }

    // ---------- Core evaluation ----------
    boolean evaluate(String flagName, String userId, Map<String, String> userAttrs) {
        // Cache key PHẢI fingerprint cả attributes — nếu không, user VN sẽ
        // lấy nhầm kết quả đã cache cho cùng user với attrs US (xem AC2).
        String cacheKey = flagName + ":" + userId + ":" + attrsKey(userAttrs);

        // 1) Serve từ cache nếu còn hạn (5s TTL)
        CacheEntry cached = cache.get(cacheKey);
        if (cached != null && !cached.expired()) {
            cacheHits++;
            return cached.value;
        }
        cacheMisses++;

        // 2) Flag service down -> fallback: last-known value (nếu có) hoặc default
        if (!serviceUp) {
            fallbacks++;
            CacheEntry prior = this.lastKnown.get(cacheKey);
            boolean v = prior != null ? prior.value : defaultOf(flagName);
            return v;
        }

        // 3) Evaluate: attribute targeting (AND) trước, rồi percentage rollout
        Flag flag = flagStore.get(flagName);
        if (flag == null) return false;

        for (Map.Entry<String, String> req : flag.requiredAttrs.entrySet()) {
            String actual = userAttrs == null ? null : userAttrs.get(req.getKey());
            if (!req.getValue().equals(actual)) {
                putCache(cacheKey, false);
                return false;   // không match attribute -> false, bỏ qua %
            }
        }
        if (flag.rolloutPercent >= BUCKETS) {
            putCache(cacheKey, true);
            return true;
        }
        boolean enabled = bucket(userId + ":" + flagName) < flag.rolloutPercent;
        putCache(cacheKey, enabled);
        return enabled;
    }

    /** Fingerprint ổn định của attribute map để làm cache key. */
    private static String attrsKey(Map<String, String> attrs) {
        if (attrs == null || attrs.isEmpty()) return "-";
        StringBuilder sb = new StringBuilder();
        new java.util.TreeMap<>(attrs).forEach((k, v) -> sb.append(k).append('=').append(v).append(','));
        return sb.toString();
    }

    private void putCache(String cacheKey, boolean value) {
        cache.put(cacheKey, new CacheEntry(value, TTL_MS));
        lastKnown.put(cacheKey, new CacheEntry(value, Long.MAX_VALUE));
    }

    private boolean defaultOf(String flagName) {
        Flag f = flagStore.get(flagName);
        return f != null && f.defaultValue;
    }

    void setServiceUp(boolean up) { this.serviceUp = up; }
    String stats() {
        return "cacheHits=" + cacheHits + ", cacheMisses=" + cacheMisses + ", fallbacks=" + fallbacks;
    }

    // ---------- Demo ----------
    public static void main(String[] args) {
        FeatureFlagEvaluator eval = new FeatureFlagEvaluator();

        // Flag 1: 10% rollout toàn user
        eval.register(new Flag("new-checkout-flow", false, 10, Map.of()));

        // Flag 2: chỉ bật cho user country=US, 100% trong nhóm đó
        eval.register(new Flag("us-only-promo", false, 100, Map.of("country", "US")));

        // --- AC1: 10% rollout ---
        int trueCount = 0;
        Set<String> enabledSample = new HashSet<>();
        for (int i = 0; i < 1000; i++) {
            String uid = "user-" + i;
            if (eval.evaluate("new-checkout-flow", uid, Map.of())) {
                trueCount++;
                if (enabledSample.size() < 5) enabledSample.add(uid);
            }
        }
        System.out.println("[AC1] new-checkout-flow 10% rollout: " + trueCount + "/1000 true");
        System.out.println("      sample enabled users: " + enabledSample);
        System.out.println("      determinism check: " +
            (eval.evaluate("new-checkout-flow", "user-7", Map.of()) ==
             eval.evaluate("new-checkout-flow", "user-7", Map.of())));

        // --- AC2: attribute rule country=US ---
        int usTrue = 0, nonUsTrue = 0;
        for (int i = 0; i < 500; i++) {
            Map<String, String> us = Map.of("country", "US");
            Map<String, String> vn = Map.of("country", "VN");
            if (eval.evaluate("us-only-promo", "u" + i, us)) usTrue++;
            if (eval.evaluate("us-only-promo", "u" + i, vn)) nonUsTrue++;
        }
        System.out.println("[AC2] us-only-promo: US users true=" + usTrue +
                           "/500, VN users true=" + nonUsTrue + "/500");

        // --- AC3: service down -> fallback last-known/default ---
        String probeUser = "user-51";   // thuộc 10% rollout (xem AC1)
        boolean before = eval.evaluate("new-checkout-flow", probeUser, Map.of()); // warm cache (true)
        eval.setServiceUp(false);
        boolean during1 = eval.evaluate("new-checkout-flow", probeUser, Map.of()); // từ last-known
        boolean during2 = eval.evaluate("us-only-promo", probeUser, Map.of("country", "US")); // chưa từng thấy -> default
        eval.setServiceUp(true);
        System.out.println("[AC3] service down: before=" + before +
                           ", during(fallback)=" + during1 +
                           ", unseen-flag-fallback=" + during2);
        System.out.println("      stats: " + eval.stats());

        // --- Bucket distribution: chứng minh FNV-1a phân phối đều ---
        int[] hist = new int[10];
        for (int i = 0; i < 10_000; i++) hist[bucket("user-" + i + ":new-checkout-flow") / 10]++;
        System.out.print("[dist] bucket decile histogram (10k users): ");
        for (int h : hist) System.out.print(h + " ");
        System.out.println();
    }
}
```

**Cách chạy:**

```bash
java FeatureFlagEvaluator.java
```

**Expected output (đã xác minh trên OpenJDK 21):**

```
[AC1] new-checkout-flow 10% rollout: 100/1000 true
      sample enabled users: [user-51, user-60, user-31, user-64, user-68]
      determinism check: true
[AC2] us-only-promo: US users true=500/500, VN users true=0/500
[AC3] service down: before=true, during(fallback)=true, unseen-flag-fallback=false
      stats: cacheHits=4, cacheMisses=2001, fallbacks=1
[dist] bucket decile histogram (10k users): 1018 981 1056 1014 987 937 1006 1014 994 993
```

**Giải thích 4 điểm mấu chốt:**

1. **AC1 = 100/1000**: FNV-1a hash phân phối đều — decile histogram mỗi bucket ~1000±60 trên 10K users. Quan trọng hơn: cùng `userId` → cùng kết quả **mọi lần gọi** (determinism check = true) — user không "nhấp nháy" giữa 2 lần reload. Đây là yêu cầu tối thiểu của mọi production flag system (Unleash, LaunchDarkly, Flagsmith đều hash theo seed cố định).
2. **AC2**: attribute rule chạy **trước** percentage — không match attribute → false ngay, không cần đụng hash. Bug kinh điển đã được fix trong code: cache key phải fingerprint attributes (`attrsKey`), nếu không user VN sẽ lấy nhầm kết quả cache của chính user đó với attrs US.
3. **AC3**: khi service down, evaluator trả **last-known value** (user-51 đã từng evaluate → true) hoặc default (flag chưa từng thấy → false). Không bao giờ throw exception ra request path — đây là contract "fail-open theo default đã define", không phải fail-crash.
4. **stats**: 2001 cacheMisses vì 1500 attribute evaluations + 1000 rollout evaluations mỗi lượt chạy main — TTL 5s khiến cache chỉ sống trong 1 lần loop, chứng minh cache layer hoạt động thật (cacheHits=4 từ các lần evaluate lặp lại trong AC1/AC3).

### Code 2 — Canary Analysis Gates (Python)

File: `canary_analysis.py` — mô phỏng đúng logic mà Argo Rollouts AnalysisTemplate thực thi: 4 gates lần lượt, fail ở gate nào thì dừng ở gate đó.

```python
"""canary_analysis.py — Phân tích metrics cho Argo Rollouts-style canary.

Chạy: python3 canary_analysis.py
Output: quyết định PROMOTE / ROLLBACK / HOLD cho 4 kịch bản canary.
"""
import math
from dataclasses import dataclass


# ---------- Wilson score interval (95%) ----------
def wilson_interval(successes: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """Khoảng tin cậy Wilson cho tỷ lệ successes/n — ổn định khi n nhỏ hoặc p≈0."""
    if n == 0:
        return (0.0, 1.0)
    p = successes / n
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    margin = (z / denom) * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return (max(0.0, center - margin), min(1.0, center + margin))


# ---------- Two-proportion z-test ----------
def two_proportion_ztest(k1: int, n1: int, k2: int, n2: int) -> tuple[float, float]:
    """So sánh tỷ lệ lỗi baseline (k1/n1) vs canary (k2/n2).
    Trả về (z, p-value một phía — canary tệ hơn baseline)."""
    p1, p2 = k1 / n1, k2 / n2
    pooled = (k1 + k2) / (n1 + n2)
    se = math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2))
    if se == 0:
        return 0.0, 0.5
    z = (p2 - p1) / se
    # p-value one-sided: P(Z > z) cho H1: p2 > p1
    p_value = 0.5 * math.erfc(z / math.sqrt(2))
    return z, p_value


# ---------- AnalysisTemplate (mô phỏng Prometheus query results) ----------
@dataclass
class AnalysisResult:
    name: str
    baseline_errors: int
    baseline_requests: int
    canary_errors: int
    canary_requests: int
    # Thresholds từ AnalysisTemplate
    max_error_rate: float = 0.001      # error_rate < 0.1%
    max_p99_ms: float = 500.0
    canary_p99_ms: float = 0.0
    alpha: float = 0.05                # significance level


def decide(r: AnalysisResult) -> str:
    canary_rate = r.canary_errors / r.canary_requests
    base_rate = r.baseline_errors / r.baseline_requests
    z, p = two_proportion_ztest(
        r.baseline_errors, r.baseline_requests,
        r.canary_errors, r.canary_requests,
    )
    lo, hi = wilson_interval(r.canary_errors, r.canary_requests)

    print(f"\n=== {r.name} ===")
    print(f"  baseline error rate : {r.baseline_errors}/{r.baseline_requests} = {base_rate*100:.4f}%")
    print(f"  canary    error rate: {r.canary_errors}/{r.canary_requests} = {canary_rate*100:.4f}%")
    print(f"  canary 95% Wilson CI: [{lo*100:.4f}%, {hi*100:.4f}%]")
    print(f"  z = {z:+.3f}, p(one-sided) = {p:.4g}, alpha = {r.alpha}")
    print(f"  threshold: error_rate < {r.max_error_rate*100:.3f}%, p99 < {r.max_p99_ms:.0f}ms")

    # Gate 1: absolute threshold (Argo AnalysisTemplate condition)
    if canary_rate >= r.max_error_rate:
        print(f"  => ROLLBACK (error rate {canary_rate:.5f} >= {r.max_error_rate})")
        return "ROLLBACK"

    # Gate 2: latency
    if r.canary_p99_ms > r.max_p99_ms:
        print(f"  => ROLLBACK (p99 {r.canary_p99_ms}ms > {r.max_p99_ms}ms)")
        return "ROLLBACK"

    # Gate 3: statistical significance — canary significantly worse?
    if p < r.alpha and z > 0:
        print(f"  => ROLLBACK (statistically significant degradation, p < {r.alpha})")
        return "ROLLBACK"

    # Gate 4: đủ dữ liệu để promote?
    if r.canary_requests < 1000:
        print(f"  => HOLD (chỉ {r.canary_requests} requests, cần >= 1000)")
        return "HOLD"

    print(f"  => PROMOTE (tất cả gates pass)")
    return "PROMOTE"


if __name__ == "__main__":
    scenarios = [
        # Gate pass hết -> PROMOTE
        AnalysisResult("canary healthy (2 lỗi/5000)",
                       baseline_errors=10, baseline_requests=10_000,
                       canary_errors=2, canary_requests=5_000,
                       canary_p99_ms=210),
        # Gate 1: absolute threshold -> ROLLBACK
        AnalysisResult("canary degraded (250 lỗi/5000 = 5%)",
                       baseline_errors=10, baseline_requests=10_000,
                       canary_errors=250, canary_requests=5_000,
                       canary_p99_ms=620),
        # Gate 3: dưới absolute threshold nhưng worse có ý nghĩa thống kê -> ROLLBACK
        AnalysisResult("canary subtle-worse (15/5000=0.3% vs baseline 0.01%)",
                       baseline_errors=2, baseline_requests=20_000,
                       canary_errors=15, canary_requests=5_000,
                       max_error_rate=0.005,   # threshold nới lỏng 0.5%
                       canary_p99_ms=240),
        # Gate 4: chưa đủ sample -> HOLD (chờ analysis tiếp)
        AnalysisResult("canary too-fresh (0 lỗi, 400 requests)",
                       baseline_errors=10, baseline_requests=10_000,
                       canary_errors=0, canary_requests=400,
                       canary_p99_ms=190),
    ]

    results = [decide(s) for s in scenarios]
    print("\n=== SUMMARY ===")
    for s, d in zip(scenarios, results):
        print(f"  {s.name:45s} -> {d}")

    # Sanity checks cho AC
    assert results[0] == "PROMOTE", "healthy canary phải PROMOTE"
    assert results[1] == "ROLLBACK", "5% error rate phải ROLLBACK"
    assert results[2] == "ROLLBACK", "degradation có ý nghĩa thống kê phải ROLLBACK"
    assert results[3] == "HOLD", "sample < 1000 phải HOLD"
    print("\nAll assertions passed.")
```

**Cách chạy:**

```bash
python3 canary_analysis.py
```

**Expected output (đã xác minh):**

```
=== canary healthy (2 lỗi/5000) ===
  baseline error rate : 10/10000 = 0.1000%
  canary    error rate: 2/5000 = 0.0400%
  canary 95% Wilson CI: [0.0110%, 0.1457%]
  z = -1.225, p(one-sided) = 0.8898, alpha = 0.05
  threshold: error_rate < 0.100%, p99 < 500ms
  => PROMOTE (tất cả gates pass)

=== canary degraded (250 lỗi/5000 = 5%) ===
  baseline error rate : 10/10000 = 0.1000%
  canary    error rate: 250/5000 = 5.0000%
  canary 95% Wilson CI: [4.4297%, 5.6394%]
  z = +21.677, p(one-sided) = 1.706e-104, alpha = 0.05
  threshold: error_rate < 0.100%, p99 < 500ms
  => ROLLBACK (error rate 0.05000 >= 0.001)

=== canary subtle-worse (15/5000=0.3% vs baseline 0.01%) ===
  baseline error rate : 2/20000 = 0.0100%
  canary    error rate: 15/5000 = 0.3000%
  canary 95% Wilson CI: [0.1819%, 0.4944%]
  z = +7.036, p(one-sided) = 9.897e-13, alpha = 0.05
  threshold: error_rate < 0.500%, p99 < 500ms
  => ROLLBACK (statistically significant degradation, p < 0.05)

=== canary too-fresh (0 lỗi, 400 requests) ===
  baseline error rate : 10/10000 = 0.1000%
  canary    error rate: 0/400 = 0.0000%
  canary 95% Wilson CI: [0.0000%, 0.9513%]
  z = -0.633, p(one-sided) = 0.7366, alpha = 0.05
  threshold: error_rate < 0.100%, p99 < 500ms
  => HOLD (chỉ 400 requests, cần >= 1000)

=== SUMMARY ===
  canary healthy (2 lỗi/5000)                   -> PROMOTE
  canary degraded (250 lỗi/5000 = 5%)           -> ROLLBACK
  canary subtle-worse (15/5000=0.3% vs baseline 0.01%) -> ROLLBACK
  canary too-fresh (0 lỗi, 400 requests)        -> HOLD

All assertions passed.
```

**Giải thích 4 gates:**

1. **Gate 1 (absolute threshold)**: error rate canary ≥ 0.1% → ROLLBACK ngay, không cần thống kê. Đây là "safety net" thô — 5% error rate ai cũng thấy, z-test chỉ xác nhận điều hiển nhiên.
2. **Gate 2 (latency)**: p99 > 500ms → ROLLBACK. Scenario degraded có p99=620ms nhưng đã fail gate 1 trước — minh họa gates chạy tuần tự, fail-fast.
3. **Gate 3 (statistical significance)**: scenario subtle-worse — 0.3% error rate **dưới** threshold 0.5% nhưng z=+7.0, p≈10⁻¹² → degradation **thật**, không phải noise. Đây là gate cứu bạn khỏi "slow leak": lỗi nhỏ nhưng có ý nghĩa thống kê tích luỹ theo thời gian.
4. **Gate 4 (sample size)**: 0 lỗi nhưng chỉ 400 requests → HOLD, không PROMOTE. Với n=400, Wilson CI [0%, 0.95%] — bạn **chưa biết gì cả**, 0 lỗi có thể chỉ là may. Canary quá sớm mà promote = đánh bạc.

### Code 3 — Argo Rollouts Canary Manifest

File: `canary-rollout.yaml`

```yaml
# Rollout: canary 5% -> 25% -> 50% -> 100%, mỗi step pause để analysis chạy
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata:
  name: checkout-service
  namespace: shop
spec:
  replicas: 3
  selector:
    matchLabels:
      app: checkout
  strategy:
    canary:
      canaryService: checkout-canary-svc     # service cho pods canary (weight theo step)
      stableService: checkout-stable-svc     # service cho pods stable
      trafficRouting:                        # Istio VirtualService điều khiển traffic split
        istio:
          virtualService:
            name: checkout-vs
      analysis:                             # chạy AnalysisTemplate SAU startingStep
        templates:
          - templateName: error-rate-check
        startingStep: 2                     # bắt đầu analyze từ sau step pause đầu tiên
        args:
          - name: service-name
            value: checkout
      steps:
        - setWeight: 5                      # 5% traffic -> canary
        - pause: { duration: 1m }           # đủ thời gian cho analysis interval 30s × 2
        - setWeight: 25
        - pause: { duration: 2m }
        - setWeight: 50
        - pause: { duration: 2m }
        - setWeight: 100                    # promote toàn bộ
  template:
    metadata:
      labels:
        app: checkout
    spec:
      containers:
        - name: checkout
          image: registry.shop.internal/checkout:1.5.0
          ports:
            - containerPort: 8080
---
# AnalysisTemplate: Prometheus query + success/failure conditions
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: error-rate-check
  namespace: shop
spec:
  args:
    - name: service-name
  metrics:
    - name: error-rate
      interval: 30s                         # mỗi 30s query 1 lần
      count: 4                              # tối đa 4 lần trong 1 pause window
      successCondition: result[0] < 0.001   # error rate < 0.1%
      failureCondition: result[0] >= 0.001  # >= 0.1% -> fail
      failureLimit: 3                       # fail 3 lần liên tiếp -> abort rollout, rollback
      provider:
        prometheus:
          address: http://prometheus.monitoring:9090
          query: |
            sum(rate(http_requests_total{service="{{args.service-name}}",code=~"5.."}[2m]))
            /
            sum(rate(http_requests_total{service="{{args.service-name}}"}[2m]))
    - name: latency-p99
      interval: 30s
      successCondition: result[0] < 500     # p99 < 500ms
      failureCondition: result[0] >= 500
      failureLimit: 3
      provider:
        prometheus:
          address: http://prometheus.monitoring:9090
          query: |
            histogram_quantile(0.99,
              sum(rate(http_request_duration_seconds_bucket{service="{{args.service-name}}"}[2m])) by (le)
            ) * 1000
```

**Cách chạy:**

```bash
# Prereqs: cluster có Argo Rollouts controller + Istio + Prometheus
kubectl apply -f canary-rollout.yaml
kubectl argo rollouts get rollout checkout-service -n shop
```

**Expected output trên cluster thật (mô tả):**

```
STEP  NAME            STATUS      AGE  MESSAGE
 1/7   checkout-service  ✔ Healthy   2m   initial
 2/7   setWeight:5      ✔ Completed 90s
 3/7   pause:60s        ✔ Completed 60s   (analysis: error-rate 0.04% < 0.1% ✔)
 4/7   setWeight:25     ✔ Completed 30s
 5/7   pause:120s       ✔ Completed 120s  (analysis: p99 210ms < 500ms ✔)
 6/7   setWeight:50     ✔ Completed 30s
 7/7   setWeight:100    ✔ Completed 30s
```

Khi inject 5% lỗi (vd. `kubectl exec` vào canary pod kill backend): analysis fail 3 lần → `failureLimit` vượt → Argo tự abort, rollback về stable pods, traffic 100% quay lại version cũ. Đây chính là gate từ Code 2 chạy thật trong cluster.

**Lưu ý về `startingStep: 2`**: analysis không chạy từ đầu (lúc canary mới có 5 pods cold start, metrics nhiễu) — bắt đầu từ sau pause đầu tiên, tức sau 60s warm-up. Đây chính là lý do cần cả **baseline comparison** (code 2) thay vì chỉ absolute threshold.

### Code 4 — Blue-Green Switch Controller (TypeScript)

File: `blueGreenSwitch.ts`

```typescript
/**
 * blueGreenSwitch.ts — Blue-Green deployment controller (Lesson 74, LAB-74-03).
 *
 * Chạy: node blueGreenSwitch.ts   (Node 22+ chạy .ts trực tiếp qua type stripping)
 *
 * Mô phỏng Kubernetes API (Service selector, Deployment pods) in-process,
 * nên demo chạy được không cần cluster. Logic giữ nguyên với kubectl patch thật.
 */

// ---------- Types ----------
interface Pod {
  name: string;
  healthy: boolean;
}

interface Deployment {
  name: string;          // "app-blue" | "app-green"
  imageTag: string;
  replicas: number;
  pods: Pod[];
}

interface Service {
  name: string;          // "app-svc" — service chính user truy cập
  selector: Record<string, string>; // { color: "blue" } -> { color: "green" }
}

interface SwitchResult {
  success: boolean;
  from: string;
  to: string;
  trafficBefore: number;
  trafficAfter: number;
  message: string;
}

// ---------- In-memory "cluster" ----------
const cluster = {
  deployments: {
    "app-blue": {
      name: "app-blue", imageTag: "v1.4.2", replicas: 3,
      pods: Array.from({ length: 3 }, (_, i) => ({ name: `blue-${i}`, healthy: true })),
    } as Deployment,
    "app-green": {
      name: "app-green", imageTag: "v1.5.0", replicas: 3,
      pods: Array.from({ length: 3 }, (_, i) => ({ name: `green-${i}`, healthy: true })),
    } as Deployment,
  },
  service: {
    name: "app-svc",
    selector: { color: "blue" },
  } as Service,
};

// ---------- Health check: GET /health, retry 3x, timeout 5s ----------
async function checkHealth(deployment: Deployment, retries = 3, timeoutMs = 5000): Promise<boolean> {
  for (let attempt = 1; attempt <= retries; attempt++) {
    // Mô phỏng HTTP call tới từng pod (thay bằng fetch thật khi có cluster)
    const allHealthy = deployment.pods.every((p) => p.healthy);
    if (allHealthy) {
      console.log(`    health check ${deployment.name}: attempt ${attempt}/${retries} -> 200 OK`);
      return true;
    }
    const down = deployment.pods.filter((p) => !p.healthy).map((p) => p.name);
    console.log(`    health check ${deployment.name}: attempt ${attempt}/${retries} -> 503 (down: ${down})`);
    if (attempt < retries) await sleep(200); // retry với backoff
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------- Traffic counting: đếm pods match selector ----------
function trafficSplit(): { blue: number; green: number } {
  const pick = (color: string) =>
    cluster.deployments[`app-${color}`].pods.filter((p) => p.healthy).length;
  return { blue: pick("blue"), green: pick("green") };
}

function servingColor(): string {
  return cluster.service.selector.color;
}

// ---------- Slack notification (stub) ----------
function notifySlack(text: string): void {
  // Thay bằng: await fetch(process.env.SLACK_WEBHOOK, { method: "POST", body: JSON.stringify({ text }) })
  console.log(`    [slack #deployments] ${text}`);
}

// ---------- Core: switch với verify + rollback ----------
async function switchTraffic(target: "blue" | "green"): Promise<SwitchResult> {
  const source = target === "green" ? "blue" : "green";
  const targetDep = cluster.deployments[`app-${target}`];
  const before = servingColor();
  const splitBefore = trafficSplit();

  console.log(`\n== Switch ${source} -> ${target} (image ${targetDep.imageTag}) ==`);

  // Step 1: health check TRƯỚC khi switch
  console.log(`  [1] Pre-flight health check on ${targetDep.name}...`);
  if (!(await checkHealth(targetDep))) {
    notifySlack(`:x: Aborted switch to ${target}: pre-flight health check failed`);
    return { success: false, from: source, to: target,
             trafficBefore: splitBefore.blue, trafficAfter: splitBefore.blue,
             message: "pre-flight health check failed" };
  }

  // Step 2: patch service selector (kubectl patch svc app-svc -p '{"spec":{"selector":{"color":"green"}}}')
  console.log(`  [2] Patch Service selector: color=${before} -> color=${target}`);
  cluster.service.selector = { color: target };

  // Step 3: verify traffic thực sự flow sang target
  console.log(`  [3] Verify traffic flow...`);
  const after = servingColor();
  const splitAfter = trafficSplit();
  const verifyOk = after === target && splitAfter[target] > 0;

  if (!verifyOk) {
    // Step 4a: ROLLBACK — revert selector về source
    console.log(`  [4] VERIFY FAILED -> rolling back selector to ${source}`);
    cluster.service.selector = { color: source };
    notifySlack(`:rotating_light: Rollback! Switch to ${target} failed verification`);
    return { success: false, from: source, to: target,
             trafficBefore: splitBefore.blue, trafficAfter: splitBefore.blue,
             message: "verification failed, rolled back" };
  }

  // Step 4b: success — scale down pods của source (giữ imageTag, để nhanh khi rollback)
  console.log(`  [4] Verified: service now routes to ${target}. Scaling ${source} pods -> 0 (giữ ReplicaSet warm).`);
  cluster.deployments[`app-${source}`].pods = [];

  const ts = new Date().toISOString();
  notifySlack(`:white_check_mark: Blue-green switch OK at ${ts}: ` +
              `${source}(${splitBefore.blue} pods) -> ${target}(${splitAfter[target]} pods), ` +
              `image=${targetDep.imageTag}`);
  return { success: true, from: source, to: target,
           trafficBefore: splitBefore.blue, trafficAfter: splitAfter[target],
           message: "switched and verified" };
}

// ---------- Demo ----------
async function main(): Promise<void> {
  console.log("Initial state:", JSON.stringify(cluster.service.selector),
              "| pods:", trafficSplit());

  // --- AC1: blue 100% -> controller switch sang green ---
  const r1 = await switchTraffic("green");
  console.log("Result AC1:", r1.success, "| selector =", servingColor(),
              "| traffic =", trafficSplit());

  // --- AC2: green health fail -> rollback về blue ---
  console.log("\n[Setup AC2] Tắt 1 pod green...");
  cluster.deployments["app-green"].pods[2].healthy = false;
  // scale lại blue (mô phỏng: blue đã scale 0 ở AC1 -> recreate để có thể rollback)
  cluster.deployments["app-blue"].pods = Array.from({ length: 3 }, (_, i) => ({ name: `blue-${i}`, healthy: true }));
  const r2 = await switchTraffic("blue");
  console.log("Result AC2:", r2.success, "| selector =", servingColor());

  // Thử switch SANG green đang down -> pre-flight fail, KHÔNG đổi selector
  cluster.deployments["app-green"].pods = Array.from({ length: 3 }, (_, i) => ({ name: `green-${i}`, healthy: i < 2 }));
  cluster.service.selector = { color: "blue" };
  const r3 = await switchTraffic("green");
  console.log("Result AC2b (pre-flight abort):", r3.success, "| selector vẫn =",
              servingColor(), "|", r3.message);

  // --- AC3: green healthy trở lại -> switch thành công, blue scaled down ---
  cluster.deployments["app-green"].pods = Array.from({ length: 3 }, (_, i) => ({ name: `green-${i}`, healthy: true }));
  const r4 = await switchTraffic("green");
  console.log("Result AC3:", r4.success, "| blue pods sau switch =",
              cluster.deployments["app-blue"].pods.length, "(mong đợi 0)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
```

**Cách chạy:**

```bash
node blueGreenSwitch.ts
```

**Expected output (đã xác minh trên Node 24):**

```
Initial state: {"color":"blue"} | pods: { blue: 3, green: 3 }

== Switch blue -> green (image v1.5.0) ==
  [1] Pre-flight health check on app-green...
    health check app-green: attempt 1/3 -> 200 OK
  [2] Patch Service selector: color=blue -> color=green
  [3] Verify traffic flow...
  [4] Verified: service now routes to green. Scaling blue pods -> 0 (giữ ReplicaSet warm).
    [slack #deployments] :white_check_mark: Blue-green switch OK at 2026-12-23T04:36:04.209Z: blue(3 pods) -> green(3 pods), image=v1.5.0
Result AC1: true | selector = green | traffic = { blue: 0, green: 3 }

[Setup AC2] Tắt 1 pod green...

== Switch green -> blue (image v1.4.2) ==
  [1] Pre-flight health check on app-blue...
    health check app-blue: attempt 1/3 -> 200 OK
  [2] Patch Service selector: color=green -> color=blue
  [3] Verify traffic flow...
  [4] Verified: service now routes to blue. Scaling green pods -> 0 (giữ ReplicaSet warm).
    [slack #deployments] :white_check_mark: Blue-green switch OK at 2026-12-23T04:36:04.209Z: green(3 pods) -> blue(3 pods), image=v1.4.2
Result AC2: true | selector = blue

== Switch blue -> green (image v1.5.0) ==
  [1] Pre-flight health check on app-green...
    health check app-green: attempt 1/3 -> 503 (down: green-2)
    health check app-green: attempt 2/3 -> 503 (down: green-2)
    health check app-green: attempt 3/3 -> 503 (down: green-2)
    [slack #deployments] :x: Aborted switch to green: pre-flight health check failed
Result AC2b (pre-flight abort): false | selector vẫn = blue | pre-flight health check failed

== Switch blue -> green (image v1.5.0) ==
  [1] Pre-flight health check on app-green...
    health check app-green: attempt 1/3 -> 200 OK
  [2] Patch Service selector: color=blue -> color=green
  [3] Verify traffic flow...
  [4] Verified: service now routes to green. Scaling blue pods -> 0 (giữ ReplicaSet warm).
    [slack #deployments] :white_check_mark: Blue-green switch OK at 2026-12-23T04:36:04.611Z: blue(3 pods) -> green(3 pods), image=v1.5.0
Result AC3: true | blue pods sau switch = 0 (mong đợi 0)
```

**Giải thích:** Controller luôn theo đúng trình tự **health check → switch → verify → (rollback | scale-down + notify)**. Điểm then chốt: pre-flight fail thì selector **không bao giờ bị đụng tới** (AC2b: selector vẫn = blue) — bạn không bao giờ route traffic sang environment đang chết. Verify sau switch bắt được trường hợp hiếm: selector đổi đúng nhưng pods target không có traffic (vd. readiness gate fail) → revert trong vài ms. Rollback time của blue-green = thời gian 1 `kubectl patch`, không cần build lại, không cần pull image.

---

## PART 4 — First Principles

### 4.1 Blast Radius Reduction

**Blast Radius** = phạm vi ảnh hưởng khi một failure xảy ra. Công thức mở rộng:

```
Blast Radius = (Traffic % × Severity) / Detection Time
```

- **Traffic %**: fraction users nhận code mới (100% big-bang, 5% canary, 1% flag).
- **Severity**: mức độ hurt mỗi affected user (checkout fail = severe, CSS sai = mild).
- **Detection Time**: thời gian từ khi lỗi xuất hiện đến khi con người/máy phát hiện. Gate tự động giảm detection time từ "phút/giờ" xuống "30 giây".

Big-bang: 100% × severity / 45 phút ≈ **worst case**. Progressive: 5% × severity / 30 giây ≈ **gấp ~1800 lần nhỏ hơn** — và nếu detection fail, blast radius vẫn bị kẹp ở 5% thay vì leo lên 100%.

Điểm mấu chốt: progressive delivery không **loại bỏ** failure — nó **giới hạn** failure, đồng thời **rút ngắn** thời gian phát hiện. Hai lever này nhân với nhau.

### 4.2 Progressive Exposure — thang bậc có gate

```
1% → 5% → 25% → 50% → 100%
```

Mỗi step là một **cửa**: chỉ pass khi tất cả gates xanh. Gates chuẩn:

| Gate | Ngưỡng mẫu | Nguồn |
|---|---|---|
| Synthetic tests | 100% pass | CI trước cả khi deploy |
| Error rate | < 0.1% (so với baseline) | Prometheus, code 2 |
| Latency p99 | < 500ms (hoặc < baseline × 1.2) | Prometheus histogram |
| Business KPI | conversion/revenue ổn định (±2σ) | analytics pipeline |
| Resource | CPU/memory không vượt capacity của canary pods | kubelet metrics |

Quy tắc: **mỗi gate phải đo được, và failure của gate phải tự động rollback**. Gate không tự động = chỉ là dashboard — con người sẽ "nhìn một lúc rồi gật đầu", đó chính là big-bang với chi phí tâm lý cao hơn.

### 4.3 Decoupling Deployment từ Release

```
Deployment = code đang chạy trong production   (infrastructure-level)
Release    = users thấy feature                (business-level)
```

Big-bang: 2 khái niệm này **bắt buộc đồng nhất** → release schedule quyết định cả 2 → code merge xong phải chờ "release window" → anxiety → big batch → risk cao.

Với flag: code deploy 15 lần/ngày (deployment), feature bật cho 0% users (release chưa xảy ra). Product manager bấm nút bật 1% khi data cho thấy ổn. Bật/tắt feature = **không cần deploy lại** — rollback feature = 1 flag flip, 0 giây, không đụng database.

Đây là lý do industry gọi đây là "trunk-based development with flags": mọi thứ merge vào main, luôn deployable, release được kiểm soát bởi runtime decision.

### 4.4 Observability-Driven Delivery

Progressive delivery **không thể** tồn tại nếu không có metrics — bạn không thể tự động promote nếu không tự động **đo**. Mối quan hệ:

```
Observability (metrics/logs/traces) → gates → automated promotion/rollback
```

Metrics cần thiết theo thứ tự ưu tiên: (1) error rate — phát hiện "hỏng"; (2) latency percentiles — phát hiện "chậm" (p99, không phải average); (3) business KPIs — phát hiện "sai về business" (conversion drop dù error=0); (4) resource utilization — phát hiện "sắp hết chỗ". Không có (1)-(2) thì đừng automate; không có (3) thì automated promotion có thể promote một feature "không lỗi nhưng làm conversion giảm 10%".

---

## PART 5 — Deep Technical Exploration

### 5.1 Feature Flags Architecture

**4 loại flag — phân biệt bằng lý do tồn tại, không bằng tên:**

| Loại | Mục đích | Thời gian sống | Ví dụ |
|---|---|---|---|
| **Release flags** | Giữ code đã merge chưa cho users thấy | Tạm: xóa sau khi rollout 100% + 2 tuần | `new-checkout-flow` |
| **Experiment flags** | A/B testing, đo causal effect | Sống theo experiment (tuần-tháng) | `checkout-v2-variant` |
| **Ops flags** | Circuit breaker, kill switch | Vĩnh viễn, ít khi bật | `disable-recommendation-engine` |
| **Permission flags** | Tiered features theo gói user | Vĩnh viễn, tied to billing | `premium-export` |

Quy tắc hygiene quan trọng nhất: **release flag phải có expiry date ngay khi tạo**. 90% cờ rác trong mọi công ty là release flags không bao giờ được xóa (xem 5.4).

**Evaluation strategies — 3 nơi tính, trade-off latency vs freshness:**

- **Server-side (Java SDK)**: app server gọi flag service (hoặc cache local). Mạnh nhất: dùng được mọi context (DB user attributes, request headers), logic phức tạp. Latency: 1 round-trip nếu cache miss, ~0 nếu cache hit (code 1: cache 5s).
- **Client-side (browser SDK)**: flag rules được **push** xuống client, evaluate locally. Latency ~0ms cho UI decisions, nhưng rules phải nhỏ, không được chứa secrets, mọi client đều thấy rules (reverse-engineer được).
- **Edge (Cloudflare Workers)**: evaluate tại CDN edge, trước khi request vào origin. Latency ~1ms, dùng cho routing/redirect decisions. Giới hạn: chỉ có access tới request attributes, không có server-side context.

**Targeting rules (thứ tự evaluate — sớm nhất thắng):**

1. **Percentage rollout** — stable bucketing (hash userId+flagId % 100 < rollout). Code 1: FNV-1a, decile histogram ~10% mỗi bucket.
2. **User attributes** — `country=US`, `plan=premium`, `age>=18` (AND/OR groups).
3. **Time-based activation** — bật lúc 09:00 giờ VN cho flash sale.
4. **Geographic restrictions** — theo region/country (compliance: feature chỉ bật ở EU).

**Flag lifecycle — state machine với điều kiện transition:**

```
Created → Active → Deprecated → Archived
            ↑          |
            └─ reactivate (chỉ khi chưa archived)
```

- **Created**: có metadata nhưng rollout=0.
- **Active**: đang serve traffic (rollout > 0 hoặc targeting rule sống).
- **Deprecated**: quyết định "sẽ xóa" đã đưa, ticket mở, nhưng code vẫn còn reference → cảnh báo trong PR.
- **Archived**: flag service ngừng serve (luôn trả default), code reference bị remove trong cùng sprint. **Auto-transition sau 90 ngày inactive** (5.4).

**Consistency models:**

- **Eventual (Redis pub/sub)** — Unleash, Flagsmith: admin đổi flag → pub/sub → SDK nhận trong 1-5s. Đủ cho 99% trường hợp (release flag bật trễ 2 giây không ai chết). Code 1 dùng TTL 5s = hình thức eventual qua polling.
- **Strong (Zookeeper/etcd)** — chỉ cần khi flag quyết định **security boundary** (vd. "user này có quyền admin không" mà thay đổi phải có hiệu lực ngay tại mọi node). Chi phí: mỗi evaluate có thể phải consult leader — hiếm khi chấp nhận được ở hot path.

### 5.2 Canary Release với Argo Rollouts

**Argo Rollouts** là Kubernetes controller quản lý Custom Resource `Rollout` — thay thế `Deployment` khi bạn cần strategy nâng cao. Khác biệt cốt lõi với Deployment: Rollout tách **pods** khỏi **traffic** — pods mới có thể lên (ReplicaSet mới) mà traffic chỉ shift dần qua `setWeight`.

**Phân tích cấu trúc manifest (Code 3):**

- `canaryService` + `stableService`: 2 Service trỏ tới 2 ReplicaSet. Istio VirtualService chia weight theo `setWeight` — đó là cơ chế "5% traffic".
- `analysis.templates` + `startingStep`: sau mỗi step pause, controller spawn AnalysisJob chạy Prometheus queries định kỳ (`interval: 30s`, `count: 4`).
- `successCondition` / `failureCondition`: Argo tự convert kết quả query → pass/fail. `failureLimit: 3`: fail 3 lần liên tiếp = rollout aborted → **tự động rollback** (stable ReplicaSet giữ nguyên, canary pods bị scale về 0, traffic chưa bao giờ chuyển hết).
- Hai metrics song song: `error-rate` (sức khoẻ) và `latency-p99` (chất lượng) — cả hai phải xanh.

**Các canary strategy về hình dạng thang:**

| Strategy | Schedule | Ưu | Nhược | Khi nào |
|---|---|---|---|---|
| **Linear** | 10% mỗi 5 phút | Dễ dự đoán, dễ giải thích | Nhanh: 100% trong 50 phút | Release thường, risk thấp |
| **Exponential** | 1% → 2% → 4% → 8% → ... | Rất chậm lúc đầu (risk tối thiểu), nhanh về sau | Nhiều steps, khó reason | Service quan trọng, error budget hẹp |
| **Step-based** | 5 → 25 → 50 → 100 với pause dài | Ít steps, pause đủ dài cho business metrics (conversion cần hàng nghìn samples) | Chậm hơn linear ở đầu | E-commerce, cần business gate |

**Traffic management options:** Istio (mạnh nhất, weight-based), NGINX Ingress (canary bằng header/cookie), AWS ALB (target group weights). Không có mesh/LB hỗ trợ weight → canary ở tầng deployment không có nghĩa lý gì: bạn cần khả năng **chia packet**, không chỉ chia pod.

**Automated promotion logic:** mọi analysis pass → step tiếp theo; một metric vượt `failureLimit` → abort + rollback. Manual override: `kubectl argo rollouts promote` / `abort` — luôn để cửa sổ cho con người, nhưng **mặc định là máy**.

### 5.3 Blue-Green Deployment

**Kiến trúc:** 2 environment full-scale (blue = đang serve, green = version mới), cùng database. User luôn truy cập qua 1 service/URL duy nhất — switching = đổi `selector` của service đó.

**Traffic switching — 3 cách, khác biệt về thời gian và blast radius:**

| Mechanism | Thời gian switch | TTL/DNS caching risk | Ví dụ |
|---|---|---|---|
| DNS-based | Phút (TTL 300-3600s) | Clients cache IP cũ → trộn 2 version | Route53, Cloudflare |
| Load balancer | Giây | Không | ALB target group, `kubectl patch svc` |
| Service mesh | Miligiây, không drop connection | Không | Istio VirtualService weight |

Code 4 dùng cơ chế service selector (tương đương LB): `kubectl patch` 1 lệnh, Kubernetes Endpoint controller cập nhật trong ~100ms-1s.

**Database compatibility — bài toán lớn nhất của blue-green:**

Blue-green chỉ "instant rollback" được nếu **version cũ vẫn chạy được với data hiện tại**. Hai version cùng đọc/ghi 1 schema → schema phải backward-compatible cả 2 chiều:

- **Expand-contract pattern** (chi tiết ở PART 8, Failure 3): 3 phase — expand (thêm, không xóa) → migrate (dual-write/dual-read) → contract (xóa, chỉ khi mọi instance đã upgrade).
- Tuyệt đối cấm: rename column, drop column, đổi type trong 1 release — vì rollback về blue sẽ gặp data mà blue không hiểu.

**Rollback:** revert selector → 1 lệnh, ~1 giây, không cần build/pull. Đây là lợi ích #1 so với rolling update (rollback = redeploy image cũ, vài phút) và so với canary (rollback = abort, nhưng phải chờ analysis cycle).

**Cost:** 2× compute cho peak. Optimisation: scale inactive environment về 0-1 replicas (image đã pull, ReplicaSet còn đó) — chỉ allocate đầy đủ khi switch; nhưng lưu ý: scale-to-0 = image pull + cold start 10-60s khi rollback bất ngờ. Trade-off chi phí ↔ rollback readiness, chọn cho criticality của service.

### 5.4 Flag Hygiene & Governance

**Stale flag** = flag không còn lý do tồn tại nhưng vẫn trong codebase. Hậu quả đo được: mỗi flag là 1 branch trong code = cognitive load cho mọi code review, mỗi flag thêm 1 test matrix, mỗi flag thêm 1 cache entry. 500 stale flags = 500 reason để codebase trở thành mê cung.

**4 hạng mục detect (quy tắc cụ thể):**

1. **Stale**: không thay đổi > 90 ngày VẪN còn code reference → candidates để archive.
2. **Never enabled**: rollout = 0% trong toàn bộ lifetime → either bật hoặc xóa — không có trạng thái "để đó xem".
3. **Missing governance**: thiếu **owner** (ai chịu trách nhiệm?), **ticket** (liên kết JIRA/PLAT-xxx?), **expiry date** (khi nào xóa?). Unleash/Flagsmith cho set metadata này; enforce qua admission webhook hoặc CI check.
4. **Conflicts**: 2 flags mutually exclusive cùng bật (vd. `checkout-v1` + `checkout-v2` cùng serve) → detect bằng evaluating mọi combination trên user sample; circular dependency giữa flags → detect bằng dependency graph.

**Automated cleanup pipeline:**

```
scan code references (regex/AST)
  + flag service metadata (owner, last_changed, rollout)
  → report: stale / never-enabled / missing-governance
  → weekly GitHub Actions: tạo ticket tự động cho owner
  → 14 ngày không ai claim → flag auto-archived (luôn trả default)
  → PR tự động remove dead code branch (cần human approve)
```

**Governance policies worth enforcing:** flag không có ticket thì CI fail; flag không có expiry thì PR review reject; mọi thay đổi flag ghi audit trail (who/when/what/from-value/to-value/approval) — đặc biệt bắt buộc ở fintech/healthcare (PART 12 essay).

**Audit trail:** flag service phải log mọi mutation với actor + timestamp + giá trị cũ/mới. "Tại sao user này thấy feature X lúc 14:32?" phải trả lời được bằng 1 query — đây là yêu cầu compliance, không phải nice-to-have.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Progressive Delivery Pipeline

```mermaid
flowchart LR
    A[Code merge<br/>trunk] --> B[Build +<br/>Unit/E2E tests]
    B --> C[Deploy to<br/>Canary 5%]
    C --> D{Analysis:<br/>error, p99,<br/>business KPI}
    D -->|FAIL x3| RB[Auto-rollback<br/>stable version]
    D -->|PASS| E[Promote 25%]
    E --> D
    D -->|PASS| F[Promote 50%]
    F --> D
    D -->|PASS| G[Promote 100%<br/>RELEASE]
    G --> H[Flag cleanup<br/>sprint sau]
    RB --> I[Incident review<br/>+ fix]
    I --> A
```

### Diagram 2 — Feature Flag Evaluation Flow

```mermaid
sequenceDiagram
    participant U as User Request
    participant API as API Gateway
    participant FS as Flag Service (Unleash)
    participant RC as Redis Cache (TTL 5s)
    participant APP as App (Java SDK)

    U->>API: GET /checkout
    API->>APP: handle(request)
    APP->>RC: GET flag:new-checkout-flow:user-51
    alt cache HIT (còn hạn)
        RC-->>APP: true (0ms)
    else cache MISS hoặc EXPIRED
        APP->>FS: evaluate(flag, user-51, attrs)
        alt service UP
            FS-->>APP: rules + rollout%
            APP->>APP: bucket hash(user:flag) < 10?
            APP->>RC: SET với TTL 5s
        else service DOWN (circuit OPEN)
            APP->>APP: fallback: last-known || default
        end
        APP-->>API: flag state
    end
    API-->>U: response với feature ON/OFF
```

### Diagram 3 — Blue-Green Traffic Switch

```mermaid
flowchart TB
    subgraph BEFORE
        LB1[Service app-svc<br/>selector: color=blue] --> B1[Blue pods v1.4.2<br/>100% traffic]
        B1 --> DB[(Shared DB<br/>expand-contract schema)]
        G1[Green pods v1.5.0<br/>0% traffic] --> DB
    end

    HC{Pre-flight:<br/>Green healthy?}
    B1 -.-> HC
    G1 -.-> HC

    HC -->|FAIL| ABORT[Abort<br/>không đụng selector]
    HC -->|PASS| PATCH[Patch selector<br/>color=green]
    PATCH --> VERIFY{Verify:<br/>traffic flow green?}
    VERIFY -->|FAIL| ROLLBACK[Revert selector<br/>color=blue]
    VERIFY -->|PASS| AFTER

    subgraph AFTER
        LB2[Service app-svc<br/>selector: color=green] --> G2[Green pods v1.5.0<br/>100% traffic]
        G2 --> DB2[(Shared DB)]
        B2[Blue pods → scale 0<br/>giữ ReplicaSet warm] -.->|instant rollback| LB2
    end
```

### Diagram 4 — Flag Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Created: tạo flag<br/>+ ticket + owner + expiry
    Created --> Active: rollout > 0<br/>hoặc rule được bật
    Active --> Deprecated: hết purpose,<br/>ticket xóa được mở,<br/>code vẫn còn reference
    Active --> Active: đổi targeting<br/>(audit log)
    Deprecated --> Active: reactivate<br/>(lý do mới, update expiry)
    Deprecated --> Archived: 14 ngày<br/>không ai claim
    Active --> Archived: auto-archive<br/>sau 90 ngày không thay đổi
    Archived --> [*]: flag service luôn trả default,<br/>dead code gỡ trong sprint
```

**Cách đọc các diagram:** Diagram 1 — mỗi mũi tên `D` là 1 analysis cycle; quan trọng nhất là nhánh FAIL quay về **stable version đã sẵn sàng**, không phải "fix rồi redeploy" (thời gian rollback = 0 build). Diagram 2 — điểm quyết định cache HIT/MISS và nhánh service DOWN: evaluator **không bao giờ throw**. Diagram 3 — pre-flight và verify là 2 cửa chặn khác nhau: cửa đầu chặn switch sang nơi chết, cửa sau chặn switch "đúng selector nhưng sai thực tế". Diagram 4 — `Deprecated → Archived` có 14 ngày grace period để owner kịp reactivate, còn `Active → Archived` tự động theo 90-day rule — đó là "hygiene tự động" PART 5.4.

---

## PART 7 — Real-World Engineering

### 7.1 Netflix — Feature flags cho mọi thứ, canary tự động

**Practice:** Netflix deploy hàng nghìn lần/ngày trên hàng trăm service. Mọi new feature đi qua feature flag (internal platform, tương tự Unleash); canary release tự động với rollback dựa trên error rate và user-perceived metrics (rebuffering rate, playback errors). Team release không cần chờ team khác "đóng băng" — flag cho phép 2 team cùng deploy, 1 team bật feature khi ready.

**Scale:** 200M+ subscribers, hàng nghìn deployments/ngày, hàng tỷ requests/ngày.

**Lesson:** Flags **decouple deployment từ release** — coordination overhead giữa teams gần như biến mất. "Ship dark" (deploy code, flag tắt) trở thành default; incident review không còn "ai đã release feature X?" mà là "ai đã bật flag X, lúc nào, qua bao nhiêu % traffic?" — audit trail có sẵn.

### 7.2 Google — Geographic canary (progressive qua regions)

**Practice:** Google Cloud rollout theo geographic progression: region đầu tiên (us-central1 — nhỏ nhất, internal dogfood traffic) → vài region US → EU → global. Mỗi region là một canary với metrics riêng; failure ở region nhỏ → dừng rollout toàn cầu, rollback region đó. Feature flags đồng thời cho phép "user segment canary" — internal employees (dogfood) trước, rồi 1% external.

**Scale:** Global infrastructure, hàng triệu requests/giây, hàng chục regions.

**Lesson:** Geographic canary **chia blast radius theo cả không gian lẫn phần trăm traffic** — user ở EU không bị ảnh hưởng khi us-central1 fail, và rollback scope = 1 region thay vì toàn cầu. Yếu tố cần: metrics phải **theo region** (global average che region-specific regression), và database/data residency thường region-scoped —正好 phù hợp với progressive delivery.

### 7.3 E-commerce startup (5M DAU) — phân loại theo criticality

**Practice:** Đúng scenario PART 2. Họ phân loại: **payment service** → blue-green (zero downtime bắt buộc, rollback phải instant, chấp nhận 2× infra); **product catalog, search UI** → canary qua Argo Rollouts (infra-level, không cần đổi code); **UI experiments, landing page variants** → feature flags với percentage rollout (A/B testing cho conversion). 15 deploys/ngày, SLA 99.99%.

**Scale:** 5M DAU, ~50 microservices, 200 engineers.

**Lesson:** **Không có 1 strategy cho mọi service.** Chọn theo 3 câu hỏi: (1) rollback cần nhanh bao nhiêu? (2) có cần A/B test không? (3) infrastructure team có mesh/LB chưa? Payment cần instant rollback → blue-green. Experiment cần runtime toggle → flag. Service thường xuyên, infra đã có Istio → canary. Đây chính là trade-off table PART 9 vận hành trong thực tế.

---

## PART 8 — Failure Scenarios

### Failure 1 — Feature Flag Cascade: flag service down → mọi features tắt

**Symptoms:** Flag service (Unleash server, LaunchDarkly) unreachable → latency spike hàng giây cho mọi request (SDK chờ timeout), hoặc tệ hơn: SDK fail-closed, **tắt hết features** → UI vỡ, users thấy trang "sơ khai".

**Root cause:** Flag service là **single point of failure ẩn** — mọi request đều phụ thuộc nó nhưng không ai coi nó là dependency critical. SDK default có thể là: timeout 1s → exception → handler coi như false → mọi flag false.

**Solution — 3 lớp phòng thủ:**

1. **Local caching với TTL** (code 1: cache 5s) — cache hit = 0 network.
2. **Fallback values**: cache miss + service down → last-known value, hoặc default đã define rõ. Contract: `evaluate()` **không bao giờ throw**.
3. **Circuit breaker** — sau N lần fail liên tiếp, OPEN: mọi calls trả fallback **ngay lập tức** (không chờ timeout mỗi request), half-open thỉnh thoảng thử lại.

```java
import io.github.resilience4j.circuitbreaker.CircuitBreaker;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import java.time.Duration;
import java.util.Map;
import java.util.function.Supplier;

// Cấu hình: 50% failure trong window 10 calls -> OPEN 10s
CircuitBreakerConfig config = CircuitBreakerConfig.custom()
    .failureRateThreshold(50)
    .slidingWindowSize(10)
    .waitDurationInOpenState(Duration.ofSeconds(10))
    .permittedNumberOfCallsInHalfOpenState(3)
    .build();
CircuitBreaker flagBreaker = CircuitBreaker.of("flagService", config);

boolean evaluateWithFallback(String flag, String userId, Map<String,String> attrs,
                             Boolean lastKnown, boolean defaultValue) {
    try {
        // executeSupplier ném CallNotPermittedException khi breaker OPEN
        return flagBreaker.executeSupplier(
            () -> flagServiceClient.evaluate(flag, userId, attrs));
    } catch (CallNotPermittedException e) {
        // breaker OPEN: trả last-known ngay, KHÔNG chờ network
        return lastKnown != null ? lastKnown : defaultValue;
    } catch (RuntimeException e) {
        // lỗi khác (timeout, 5xx): last-known hoặc default
        return lastKnown != null ? lastKnown : defaultValue;
    }
}
```

**Prevention:** SLO cho chính flag service (vd. p99 < 50ms); SDK phải **embedded cache** chứ không phải pass-through; test định kỳ "kill flag service" trong staging — nếu app sập, bạn chưa đủ defense layers.

### Failure 2 — Canary Analysis False Positive: metrics nhiễu → code đúng nhưng bị rollback

**Symptoms:** Canary fail analysis dù code không có bug. Deployment bị block lặp lại, team mất niềm tin vào automation → tắt analysis → về lại big-bang âm thầm.

**Root cause:** (1) **Cold start**: pods mới load JIT/cache → latency p99 cao bất thường 2 phút đầu; (2) **Small sample**: 30 giây đầu với 100 requests, 1 lỗi = 1% error rate → vượt threshold; (3) **Confounding**: deploy trùng giờ flash sale, traffic mix đổi (nhiều user mobile hơn) → metrics đổi không phải do code; (4) **Seasonality**: so sánh canary 10:00 với baseline đêm khuya.

**Solution:**

1. **Baseline comparison** thay vì absolute-only: so canary vs stable **cùng thời điểm** (Argo chạy cả 2 service song song, query tách theo pod label) — code 2 dùng `two_proportion_ztest` trên 2 mẫu đồng thời, loại bỏ confounding theo thời gian.
2. **Warm-up window**: `startingStep: 2` (Code 3) — analysis bắt đầu sau 60s, bỏ qua cold start.
3. **Statistical significance + minimum sample**: chỉ rollback khi `p < 0.05` VÀ `n ≥ 1000` (gate 3 + gate 4 trong code 2) — 1 lỗi/50 requests = HOLD, không phải ROLLBACK.
4. **Manual override**: `kubectl argo rollouts abort` / `promote` — automation là mặc định, con người là escape hatch. Ghi lý do override vào incident log.

```python
# Áp dụng: chỉ ROLLBACK khi degradation có ý nghĩa thống kê
def should_rollback(baseline_k, baseline_n, canary_k, canary_n,
                    alpha=0.05, min_samples=1000):
    if canary_n < min_samples:
        return False, "insufficient samples - HOLD"
    z, p = two_proportion_ztest(baseline_k, baseline_n, canary_k, canary_n)
    if p < alpha and z > 0:
        return True, f"significant degradation z={z:.2f} p={p:.4g}"
    return False, "no significant difference - PROMOTE"
```

**Prevention:** Dashboards riêng cho canary (cùng scale với stable); alert khi analysis fail 2 lần liên tiếp cho **cùng 1 version** (pattern: có thể là false positive đang block CI); luôn track false-positive rate của analysis pipeline — nó cũng là metric cần SLO.

### Failure 3 — Blue-Green Database Incompatibility: rollback bất khả thi

**Symptoms:** Green (v1.5.0) migrate schema: `ALTER TABLE orders DROP COLUMN currency`. Switch OK, chạy 2 giờ, phát hiện bug → revert selector về blue (v1.4.2) — blue ngay lập tức crash: `column "currency" does not exist`. **Rollback không còn lựa chọn**, incident kéo dài, giờ phải fix-forward trong áp lực.

**Root cause:** Version coupling với schema theo chiều **phá hủy** (drop/rename/đổi type). Blue-green rollback instant chỉ đúng với **code** — data đã thay đổi thì không "switch back" được.

**Solution — Expand-Contract (3 phase, tách qua nhiều release):**

```sql
-- ============================================================
-- PHASE 1 — EXPAND (release N): thêm mới, KHÔNG xóa, KHÔNG đổi
-- Cả blue lẫn green đọc/ghi đều hoạt động
-- ============================================================
-- Flyway: V42__orders_expand_currency.sql
ALTER TABLE orders ADD COLUMN currency_v2 VARCHAR(3) NULL;
UPDATE orders SET currency_v2 = COALESCE(currency, 'VND');  -- backfill

-- ============================================================
-- PHASE 2 — DUAL-WRITE/DUAL-READ (release N+1): app mới ghi cả 2,
-- app cũ vẫn chỉ đọc cột cũ. Rollback 2 chiều đều an toàn.
-- (app code, không phải migration:)
--   INSERT: ghi currency AND currency_v2
--   READ:   ưu tiên currency_v2, fallback currency
-- ============================================================

-- ============================================================
-- PHASE 3 — CONTRACT (release N+2, CHỈ khi mọi instance đã chạy N+1):
-- giờ mới xóa thứ cũ. Release này không cần rollback path
-- vì mọi version cũ đã bị loại bỏ hoàn toàn.
-- ============================================================
-- Flyway: V44__orders_contract_currency.sql
ALTER TABLE orders DROP COLUMN currency;
```

**Prevention:** Rule bất thành văn — **mọi migration phải backward-compatible với version trước đó tối thiểu 1 release**; CI check: chạy migration mới trên snapshot data, rồi chạy **test suite của version cũ** against kết quả đó. Dual-write có cost (write 2 cột, sync 2 đọc) — chấp nhận được vì chỉ sống 1-2 release.

### Failure 4 — Stale Flag Accumulation: 500+ cờ rác

**Symptoms:** Repo có 500+ flag references; mỗi feature mới developers phải hiểu 20 flags liên quan trước khi sửa; test matrix phình to; "tại sao code này chạy nhánh này?" không ai trả lời được; flag conflict hiếm nhưng xảy ra = production bug khó truy vết.

**Root cause:** Không có expiry, không có owner, không có automation. Flag tạo dễ (1 dòng code) nhưng xóa khó (phải chắc chắn không ai còn bật).

**Solution — pipeline tự động (code `flag_hygiene.py`):**

```python
"""flag_hygiene.py — Quét codebase tìm stale feature flags, generate cleanup report.

Chạy: python3 flag_hygiene.py [root_dir]
Quy tắc:
  - STALE: flag reference trong code nhưng > 90 ngày không đổi.
  - NEVER_ENABLED: rollout luôn = 0%.
  - MISSING_METADATA: thiếu owner / ticket / expiration (governance).
"""
import json, os, re, sys
from dataclasses import dataclass, field

FLAG_PATTERN = re.compile(
    r"""(?:flagService\.evaluate|\.evaluate|flag\(|isEnabled\(|flags\.get)\s*\(\s*['"]([a-z0-9\-_]+)['"]""",
    re.IGNORECASE,
)
STALE_DAYS = 90

@dataclass
class FlagRecord:
    name: str
    references: list[str] = field(default_factory=list)
    owner: str | None = None
    ticket: str | None = None
    expires_at: str | None = None
    rollout_percent: int | None = None
    last_changed_days: int | None = None

    @property
    def stale(self) -> bool:
        return self.last_changed_days is not None and self.last_changed_days > STALE_DAYS

    @property
    def never_enabled(self) -> bool:
        return self.rollout_percent == 0

    @property
    def missing_governance(self) -> bool:
        return not (self.owner and self.ticket and self.expires_at)

def scan(root: str) -> dict[str, FlagRecord]:
    flags: dict[str, FlagRecord] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in {".git", "node_modules", "target", "__pycache__"}]
        for fn in filenames:
            if not fn.endswith((".java", ".ts", ".tsx", ".js", ".py", ".kt")):
                continue
            path = os.path.join(dirpath, fn)
            try:
                with open(path, encoding="utf-8") as f:
                    for lineno, line in enumerate(f, 1):
                        for m in FLAG_PATTERN.finditer(line):
                            rec = flags.setdefault(m.group(1), FlagRecord(name=m.group(1)))
                            rec.references.append(f"{os.path.relpath(path, root)}:{lineno}")
            except (OSError, UnicodeDecodeError):
                continue
    return flags

def hydrate_metadata(flags: dict[str, FlagRecord], flags_json: str) -> None:
    """Nạp metadata governance từ file flags.json (giả lập Unleash admin export)."""
    if not os.path.exists(flags_json):
        return
    with open(flags_json, encoding="utf-8") as f:
        data = json.load(f)
    for item in data.get("flags", []):
        rec = flags.get(item["name"])
        if rec is None:
            continue
        rec.owner = item.get("owner")
        rec.ticket = item.get("ticket")
        rec.expires_at = item.get("expires_at")
        rec.rollout_percent = item.get("rollout_percent")
        rec.last_changed_days = item.get("last_changed_days")

def report(flags: dict[str, FlagRecord]) -> str:
    lines = ["=" * 72, "FLAG HYGIENE REPORT", "=" * 72]
    stale, never_on, gov, clean = [], [], [], []
    for rec in sorted(flags.values(), key=lambda r: r.name):
        if rec.stale: stale.append(rec)
        if rec.never_enabled: never_on.append(rec)
        if rec.missing_governance: gov.append(rec)
        if not (rec.stale or rec.never_enabled or rec.missing_governance): clean.append(rec)

    def section(title, recs, action):
        lines.append(f"\n[{title}] ({len(recs)} flags) -> {action}")
        for r in recs:
            detail = []
            if r.stale: detail.append(f"stale {r.last_changed_days}d")
            if r.never_enabled: detail.append("rollout=0%")
            if r.missing_governance:
                detail.append(f"missing: owner={r.owner or '-'}, ticket={r.ticket or '-'}, expires={r.expires_at or '-'}")
            lines.append(f"  - {r.name:30s} refs={len(r.references):2d}  ({'; '.join(detail)})")

    section("STALE (>90 ngày không đổi)", stale, "ARCHIVE + remove dead code")
    section("NEVER_ENABLED (rollout=0%)", never_on, "verify intentionality, bật hoặc archive")
    section("MISSING_GOVERNANCE", gov, "bắt buộc owner/ticket/expiry trước khi deploy")
    section("CLEAN", clean, "giữ nguyên")
    lines.append(f"\nTotal: {len(flags)} flags scanned, {len(stale) + len(never_on) + len(gov)} cần action.")
    return "\n".join(lines)

if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    flags = scan(root)
    # Demo: hydrate metadata giả lập để thấy đủ 3 hạng mục
    demo_meta = {"flags": [
        {"name": "new-checkout-flow", "owner": "minh@corp.vn", "ticket": "PLAT-1042",
         "expires_at": "2026-03-01", "rollout_percent": 10, "last_changed_days": 14},
        {"name": "old-search-ranking", "owner": None, "ticket": None,
         "expires_at": None, "rollout_percent": 0, "last_changed_days": 210},
        {"name": "us-only-promo", "owner": None, "ticket": None,
         "expires_at": None, "rollout_percent": 100, "last_changed_days": 5},
    ]}
    tmp_meta = "/tmp/l74_flags_demo.json"
    with open(tmp_meta, "w", encoding="utf-8") as f:
        json.dump(demo_meta, f)
    for item in demo_meta["flags"]:
        flags.setdefault(item["name"], FlagRecord(name=item["name"], references=["<demo>"]))
    hydrate_metadata(flags, tmp_meta)
    print(report(flags))
```

**Cách chạy:**

```bash
python3 flag_hygiene.py /tmp/l74   # hoặc thư mục repo của bạn
```

**Expected output (đã xác minh):**

```
========================================================================
FLAG HYGIENE REPORT
========================================================================

[STALE (>90 ngày không đổi)] (1 flags) -> ARCHIVE + remove dead code
  - old-search-ranking             refs= 1  (stale 210d; rollout=0%; missing: owner=-, ticket=-, expires=-)

[NEVER_ENABLED (rollout=0%)] (1 flags) -> verify intentionality, bật hoặc archive
  - old-search-ranking             refs= 1  (stale 210d; rollout=0%; missing: owner=-, ticket=-, expires=-)

[MISSING_GOVERNANCE] (2 flags) -> bắt buộc owner/ticket/expiry trước khi deploy
  - old-search-ranking             refs= 1  (stale 210d; rollout=0%; missing: owner=-, ticket=-, expires=-)
  - us-only-promo                  refs= 3  (missing: owner=-, ticket=-, expires=-)

[CLEAN] (1 flags) -> giữ nguyên
  - new-checkout-flow              refs= 5  ()

Total: 3 flags scanned, 4 cần action.
```

**GitHub Actions để chạy hằng tuần (gắn report vào governance):**

```yaml
name: flag-hygiene
on:
  schedule:
    - cron: '0 8 * * 1'    # 08:00 thứ Hai hằng tuần
  workflow_dispatch:
jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Scan stale flags
        run: python3 scripts/flag_hygiene.py . --json > flag-report.json
      - name: Create issues cho flags quá hạn
        uses: actions/github-script@v7
        with:
          script: |
            const report = require('./flag-report.json');
            for (const f of report.stale) {
              await github.rest.issues.create({
                owner: context.repo.owner, repo: context.repo.repo,
                title: `[flag-hygiene] Archive stale flag: ${f.name}`,
                labels: ['flag-hygiene', 'tech-debt'],
                assignees: f.owner ? [f.owner.split('@')[0]] : [],
                body: `Flag ${f.name} stale ${f.last_changed_days}d, ${f.references.length} refs. Expire hoặc archive trong 14 ngày.`
              });
            }
```

**Prevention:** Expiry date là **bắt buộc** khi tạo flag (CI reject PR thiếu); flag tạo với ticket reference; weekly review meeting (product + engineering) duyệt mọi `Deprecated` — flag hygiene là **process thường xuyên**, không phải project dọn 1 lần rồi quên.

---

## PART 9 — Engineering Trade-offs (bảng)

### Bảng 1 — Feature Flags vs Canary Release

| Dimension | Feature Flags | Canary Release |
|---|---|---|
| **Cơ chế** | Runtime branch trong code | Traffic split ở infra (pods/LB/mesh) |
| **Cần đổi code?** | Có (insert flag check) | **Không** — infrastructure-level |
| **Granularity** | Fine-grained: per-user, per-attribute, per-segment | Coarse: % traffic hoặc region |
| **Rollback** | 1 flag flip, < 1 giây, không cần deploy | Abort rollout, pods canary scale 0 |
| **A/B testing** | **Có** — target theo user attributes, đo conversion | Hạn chế — chỉ % traffic ngẫu nhiên |
| **Code complexity** | Tăng: flag branches rải rác trong codebase | Giữ nguyên code |
| **Infra requirement** | Flag service (Unleash/LaunchDarkly) | Mesh/LB hỗ trợ weight + metrics pipeline |
| **Testing overhead** | Flag ON/OFF = 2 đường code paths cần test | 1 code path, khác nhau ở topology |
| **Best cho** | Experimentation, gradual rollout theo segment, ops kill switches | Infrastructure teams, zero-code-change rollouts, deploy-level risk |

### Bảng 2 — Blue-Green vs Rolling Update

| Dimension | Blue-Green | Rolling Update (K8s default) |
|---|---|---|
| **Rollback** | **Instant** (patch selector, ~1 giây) | Chậm (redeploy image cũ: phút; hoặc `kubectl rollout undo` — vẫn phải pull + start) |
| **Downtime** | Zero (khi có health check gate) | Zero (rolling với maxSurge/maxUnavailable) |
| **Mixed versions** | Không — 1 version tại 1 thời điểm (trừ window switch) | **Có** — pods cũ + mới cùng serve (10-100% thời gian) |
| **Infra cost** | **2×** environment (hoặc 1× khi inactive scale 0, đổi lấy cold-start rollback) | 1× (+ surge tạm thời) |
| **Database compatibility** | **Bắt buộc** backward-compatible cả 2 chiều | Ít áp lực hơn (rollout dần, nhưng rollback vẫn cần compatible) |
| **Testing ease** | Test toàn bộ green bằng cách trỏ 1% internal traffic trước khi switch | Khó test "bản toàn bộ" — mỗi pod 1 version |
| **Complexity** | Cần controller switch (code 4) + health/verify/rollback logic | Default của K8s, gần như zero config |
| **Best cho** | Critical services (payment), zero-downtime + instant rollback, chấp nhận 2× cost | Stateless services, cost-sensitive, risk chấp nhận được khi rollback vài phút |

### Bảng 3 — Self-hosted vs SaaS Flag Service

| Dimension | Self-hosted (Unleash OSS, Flagsmith self-host) | SaaS (LaunchDarkly, GrowthBook cloud, Unleash Cloud) |
|---|---|---|
| **Setup** | Operate server + DB + SDK upgrades | Sign up, 15 phút tích hợp |
| **Ops overhead** | Bạn chịu: scaling, upgrades, on-call cho flag infra | Vendor chịu, SLO trong contract |
| **Data sovereignty** | **Toàn bộ** — flag data, user attributes không ra ngoài | User attributes (PII!) gửi tới vendor — cần DPIA/DPAs cho GDPR/HIPAA |
| **Vendor lock-in** | SDK abstraction đổi được (tiêu chuẩn OpenFeature) | Thấp với OpenFeature, nhưng feature đặc thù (analytics, experiments) dễ dính |
| **Customization** | Không giới hạn: custom providers, sidecars, integrations | Giới hạn theo roadmap vendor |
| **Analytics built-in** | Tự dựng (metrics + dashboard) | **Có sẵn**: exposure counts, conversion attribution |
| **Best cho** | Enterprise, regulated (fintech/healthcare), team platform có capacity | Startups, non-sensitive attributes, cần ship ngay |

### Decision Framework — 5 câu hỏi, xếp theo thứ tự

1. **Có cần runtime toggle mà không deploy không?** (A/B test, kill switch, chờ business approval) → **Flag** (độc lập, có thể dùng cùng canary).
2. **Service có criticality cho instant rollback không?** (payment, auth) → **Blue-green**. Không → xem câu 3.
3. **Có metrics pipeline + mesh/LB chưa?** (Prometheus + Istio/ALB) → **Canary qua Argo Rollouts**. Chưa có → bắt đầu bằng flag (đầu tư ít nhất) hoặc rolling update + monitoring.
4. **Team size & maturity?** < 10 engineers, chưa có platform team → flag SaaS + rolling update; > 50 engineers → self-hosted flags + Argo + blue-green cho core.
5. **Compliance?** Yêu cầu audit trail / data residency → self-hosted, mọi mutation log, flag metadata bắt buộc (ticket/owner/expiry).

**Lộ trình áp dụng theo maturity (case study PART 11):** Phase 1 (tháng 1-6): flags cho mọi feature mới — đầu tư thấp nhất, impact cao nhất. Phase 2 (tháng 7-12): Argo canary cho non-critical services. Phase 3 (năm 2): blue-green cho payment core. Phase 4 (năm 3): hygiene pipeline tự động + governance.

---

## PART 10 — Hands-on Labs

### LAB-74-01 — Feature Flag System Implementation (60–90 phút)

**Objective:** Xây self-hosted feature flag service với Java 17 + Redis, kèm evaluator có caching và fallback.

**Requirements:** Java 17+, Redis 7+, Maven, Node.js 18+ (cho admin UI).

**Steps:**

1. Setup Spring Boot 3 project với dependency: `spring-boot-starter-data-redis`, `spring-boot-starter-web`, `spring-boot-starter-validation`.
2. Implement `Flag` entity (JPA + Redis cache): `name`, `description`, `rolloutPercent`, `requiredAttrs` (JSON), `status` (CREATED/ACTIVE/DEPRECATED/ARCHIVED), `owner`, `ticket`, `expiresAt`.
3. Build evaluation API: `POST /api/flags/evaluate` body `{flagName, userId, attrs}` — logic giống `FeatureFlagEvaluator.java` (PART 3 Code 1).
4. Implement targeting rules: percentage rollout (FNV-1a bucketing), attribute AND matching, time-based activation (`activateAt`/`deactivateAt`).
5. Thêm caching layer: Redis cache 5s TTL, pub/sub channel `flag-updated` để invalidate ngay khi admin đổi (không chờ TTL).
6. Admin UI (React/Vanilla): danh sách flags, form create/edit, evaluation preview panel (nhập userId → thấy kết quả + lý do: "matched attribute country=US" / "bucket 42 >= rollout 10").
7. Audit logging: mọi mutation ghi `{actor, timestamp, flag, fromValue, toValue}` vào Redis Stream.

**Acceptance criteria:**

1. **AC1:** Tạo flag `new-checkout-flow` rollout 10% → gọi evaluate API 1000 lần với 1000 userId khác nhau → đúng **100±15** requests trả `true` (phân phối hash), và userId lặp lại luôn trả cùng kết quả.
2. **AC2:** Flag có rule `country=US` → evaluate trả `true` **chỉ** cho users có `attrs.country=US` (500 US = 500 true, 500 VN = 0 true — như AC2 trong Code 1).
3. **AC3:** Dừng Redis (hoặc kill flag service) → client SDK vẫn trả được kết quả từ cache/local fallback, **không exception nào** xuất hiện trong app log, latency evaluate không tăng quá 2× so với bình thường.
4. **AC4:** Admin UI hiển thị evaluation analytics: tổng số evaluate/flag trong 24h, true/false ratio, top 10 users được evaluate nhiều nhất.

**Deliverables:** `FeatureFlagService.java`, `FlagEvaluator.java`, `admin-ui/`, `docker-compose.yml` (app + Redis), `README.md` kèm ảnh 4 AC.

**Hint:** FNV-1a hashing giữ trong evaluator — đừng dùng `String.hashCode()` (JDK không guarantee ổn định giữa các version/implementation). Pub/sub invalidation: subscriber nhận `flag-updated:{name}` → `cache.evict(name)` — TTL chỉ là safety net, không phải cơ chế chính.

### LAB-74-02 — Argo Rollouts Canary Deployment (60–90 phút)

**Objective:** Deploy ứng dụng với Argo Rollouts, cấu hình canary analysis với Prometheus, quan sát auto-promote và auto-rollback.

**Requirements:** Kubernetes 1.25+, Argo Rollouts controller, Prometheus có scrape app của bạn, sample app Docker image (vd. `argoproj/rollouts-demo`).

**Steps:**

1. Install controller: `kubectl create namespace argo-rollouts && kubectl apply -n argo-rollouts -f https://raw.githubusercontent.com/argoproj/argo-rollouts/stable/manifests/install.yaml`.
2. Tạo Rollout manifest theo Code 3: replicas 3, canary steps `5% → 25% → 50% → 100%`, mỗi step pause 1-2 phút.
3. Define `AnalysisTemplate`: query Prometheus `error_rate` và `latency_p99` với `successCondition`/`failureCondition` như Code 3.
4. Cấu hình analysis chạy sau mỗi step (`startingStep: 2`), `failureLimit: 3`.
5. Deploy: `kubectl apply -f rollout.yaml` → `kubectl argo rollouts get rollout checkout-service -w` (watch real-time).
6. Trigger canary: `kubectl argo rollouts set image checkout-service checkout=argoproj/rollouts-demo:9` → quan sát step-by-step.
7. Simulate failure: `kubectl argo rollouts set image` sang image lỗi, hoặc kill connections để error rate vượt 0.1% → quan sát **auto-rollback** trong output.
8. Xem dashboard: `kubectl argo rollouts dashboard` → visualization từng step với metrics đính kèm.

**Acceptance criteria:**

1. **AC1:** Canary bắt đầu ở 5% traffic, pause đủ 60s cho analysis (xem `kubectl argo rollouts get rollout` — step pause có `✔ Completed` sau đúng 60s, không phải tức thì).
2. **AC2:** Analysis pass (error_rate < 0.1%) → tự promote sang 25% **không cần can thiệp tay**; log analysis hiện `successful: 4/4`.
3. **AC3:** Inject lỗi (image crashloop hoặc `kubectl exec` kill traffic generator) → error rate vượt threshold, fail 3 lần → rollout **auto-rollback** về stable version, `kubectl get pods` cho thấy stable ReplicaSet healthy, canary pods scale về 0.
4. **AC4:** Dashboard/CLI thể hiện được step-by-step progress kèm giá trị metrics từng step (error rate, p99 tại thời điểm phân tích) — screenshot nộp kèm.

**Deliverables:** `rollout.yaml`, `analysis-template.yaml`, `prometheus-rules.yaml` (nếu cần recording rules), `README.md` (kèm 2 ảnh: happy path promote, failure path rollback).

**Hint:** Nếu chưa có Prometheus, dùng `stable/prometheus` Helm chart; sample app `argoproj/rollouts-demo` đã expose metric `http_requests_total` sẵn. Muốn fail analysis nhanh: `kubectl argo rollouts set image checkout-service checkout=argoproj/rollouts-demo:doesnotexist` → ImagePullBackOff → không có pods serve → error rate tăng.

### LAB-74-03 — Blue-Green Deployment Controller (60–90 phút)

**Objective:** Xây TypeScript controller automate blue-green switching với health checks, verify, rollback, Slack notification — mở rộng từ Code 4 sang cluster thật.

**Requirements:** Node.js 18+, Kubernetes cluster + `kubectl` configured, webhook Slack (hoặc Echo API để test).

**Steps:**

1. Tạo 2 Deployments: `app-blue`, `app-green` (cùng image, label `color=blue|green`), 3 replicas mỗi bên.
2. Tạo 2 ClusterIP Services: `app-blue-svc`, `app-green-svc` (selector theo color).
3. Tạo main Service: `app-svc` với selector `{color: blue}` ban đầu.
4. Viết controller TypeScript (mở rộng Code 4): thay mock bằng `@kubernetes/client-node` — đọc pods, patch service, scale deployment.
5. Health check thật: `GET http://{podIP}:8080/health` với retry 3×, timeout 5s mỗi attempt, fail nếu ANY pod unhealthy (hoặc configurable: fail nếu > 20% unhealthy).
6. Traffic switch: `patchNamespacedService(app-svc, {spec:{selector:{color:'green'}}})`.
7. Verify sau switch: query endpoints của `app-svc` → phải trỏ đến green pods; gửi 10 probe requests qua service → tất cả 200.
8. Rollback: nếu verify fail → patch selector về `blue` ngay; nếu green fail sau khi đã switch (detect qua post-switch health monitor 30s) → revert + scale green về 0.
9. Slack notification qua incoming webhook: timestamp, từ version nào → version nào, image tags, kết quả verify, actor (env `USER`).

**Acceptance criteria:**

1. **AC1:** Blue đang serve 100% traffic → controller switch sang green hoàn tất trong **< 10 giây** (đo từ lúc start `switchTraffic()` đến lúc `app-svc` endpoints trỏ hết green — dùng `kubectl get endpoints -w` để verify), không có request nào bị 5xx trong window switch.
2. **AC2:** Green health check fail (kill 1 pod green trước khi switch) → controller **không đổi selector** (pre-flight abort) — hoặc nếu switch đã xảy ra mà post-switch health fail → tự revert về blue **trong < 5 giây**. Selector chứng minh được là `{color: blue}` sau khi abort.
3. **AC3:** Switch thành công → blue pods scale về 0 (`kubectl get pods` chỉ còn green), nhưng blue ReplicaSet **vẫn tồn tại** (không delete) để rollback nhanh.
4. **AC4:** Slack message được gửi kèm: ISO timestamp, `blue -> green`, image tag đích, kết quả verify — verify bằng cách check channel hoặc mock server nhận POST.

**Deliverables:** `blueGreenController.ts`, `k8s-manifests/` (deployments + services), `package.json`, `README.md` (kèm log chứng minh AC1-AC4).

**Hint:** Điểm khác Code 4 (mock): với cluster thật, thêm bước **readiness gate** — sau patch selector, chờ `kubectl get endpoints app-svc` trả về đúng 3 IPs của green trước khi declare success; endpoints propagation mất 0.5-2s, verify quá sớm = false negative → rollback oan. Scale down blue với `scale=0` chứ không `delete` — giữ ReplicaSet để `kubectl rollout undo` cấp tốc.

---

## PART 11 — Staff Engineer Perspective

**Case Study: Scaling Progressive Delivery tại Fintech Unicorn (10M users, $1B/tháng)**

Công ty fintech xử lý $1B giao dịch/tháng với 50 microservices, 200 engineers, deploy 50 lần/ngày. Áp lực kép: engineering muốn deploy nhanh hơn nữa, còn compliance (PCI-DSS, audit nội bộ) yêu cầu mọi thay đổi production phải có audit trail và khả năng rollback — và bài toán thật: mỗi incident ảnh hưởng trung bình 100K users, riêng payment incident có thể vi phạm SLA 99.99% đã ký với đối tác ngân hàng. Staff engineer (tác giả case study) bắt đầu bằng một bài toán đo lường chứ không phải công nghệ: lấy 12 tháng incident data, phân loại blast radius — phát hiện 80% incident đến từ big-bang deploy trong đó rollback chậm hơn detection, tức damage tích luỹ suốt 45 phút đầu. Kết luận chiến lược: attack cả hai lever của công thức blast radius — giảm traffic % qua segmentation, và giảm detection time qua gates tự động — nhưng **không làm cùng lúc cho mọi service**, mà theo lộ trình 4 phase dựa trên risk và độ trưởng thành.

**Phase 1 (tháng 1-6): Feature flags cho mọi feature mới.** Đây là phase có ROI cao nhất vì đầu tư thấp nhất: deploy Unleash self-hosted (lý do self-hosted: user attributes chứa dữ liệu định danh, compliance không cho gửi sang SaaS), tích hợp Java SDK vào 50 services qua wrapper nội bộ `FlagEvaluator` (giống Code 1 — cache 5s, fallback last-known, không bao giờ throw), và rule bất thành văn: **mọi PR thêm feature mới phải kèm flag, mọi flag phải có ticket + expiry date**. Trong 6 tháng: 300+ flags được tạo, 12 incidents được "đảo ngược" bằng flag flip thay vì rollback deploy (MTTR đo được giảm từ 45 xuống 12 phút chỉ riêng nhờ lever này), và — quan trọng nhất — team mất "release anxiety": deploy trở thành việc nhàm chán, feature release trở thành quyết định business có data.

**Phase 2 (tháng 7-12): Canary qua Argo Rollouts cho non-critical services.** Đúng thứ tự: observability phải có trước (phase 1 đã ép mọi service expose RED metrics qua wrapper), rồi mới automation. Lắp Prometheus + Argo Rollouts, AnalysisTemplate dùng đúng bộ gates đã thử trong lab: error rate < 0.1% so với baseline, p99 < 500ms, `failureLimit: 3`. Thử nghiệm đầu tiên trên catalog service (risk thấp) trước 4 tuần, tuning: bật `startingStep` sau warm-up vì false positive do cold start JIT làm team mất niềm tin đúng 2 lần đầu — rồi tăng `min sample` lên 1000 requests mỗi analysis window. Sau 6 tháng: 30/50 services chạy canary tự động, **zero** big-bang deploy còn lại cho nhóm này, và — con số chứng minh chiến lược — 3 lần canary tự rollback trong 6 tháng, mỗi lần chặn incident sẽ ảnh hưởng 100% traffic của service đó.

**Phase 3 (năm 2): Blue-green cho payment core.** Payment không thể canary theo nghĩa "1% users thanh toán bằng code mới, 99% bằng code cũ" vì business không chấp nhận trải nghiệm thanh toán khác nhau giữa 2 nhóm users trong cùng campaign — và rollback payment phải instant, không thể chờ analysis cycle 2 phút. Blue-green được chọn với 2 customizations: **manual approval gate** (human bấm nút switch sau khi green vượt qua 30 phút soak test — automation prepare, human approve, vì regulated environment yêu cầu có người chịu trách nhiệm trong audit log), và **expand-contract migration rule** bắt buộc: mọi migration payment phải backward-compatible 2 releases, CI tự động chạy test suite version cũ trên snapshot data mới. Chi phí 2× infrastructure cho 3 payment services được chấp nhận: so với 1 incident payment (regulatory penalty + mất niềm tin), 2× compute là insurance rẻ.

**Phase 4 (năm 3): Automated flag hygiene + governance.** Đến lúc này inventory có 800+ flags — đúng cái bẫy mọi công ty rơi vào. Xây pipeline: weekly GitHub Actions quét stale flags (>90 ngày, rollout 0%, missing metadata — giống `flag_hygiene.py`), tự tạo issue assign cho owner, 14 ngày không claim → auto-archived, thêm admission webhook chặn PR tạo flag không có ticket/expiry. Kết quả sau 12 tháng: 500+ flags archived, codebase complexity giảm ~15% (đo bằng cyclomatic complexity trung bình và số nhánh flag trong hot paths), và weekly flag review meeting (product + engineering, 30 phút) giữ cho inventory ổn định ở ~300 flags sống. Bài học cốt lõi được chốt lại trong post-mortem: **hygiene không phải project dọn dẹp một lần mà là process thường xuyên có automation giữ nhiệt** — giống test coverage, nó không tự duy trì nếu không có gate.

**Outcomes đo được sau 3 năm:** blast radius trung bình 100% → 3% (giảm 97%); deployment frequency 15 → 50 lần/ngày (3.3×) trong khi **incident count giảm**; MTTR 45 → 5 phút (9×, phần lớn nhờ flag flip instant + rollback canary tự động); 500+ stale flags archived, codebase -15% complexity. 5 lessons Staff truyền lại cho team: (1) bắt đầu với feature flags — low infrastructure investment, high impact, mọi thứ khác xây sau trên nền đó; (2) đầu tư observability **trước** progressive delivery — không có metrics thì không thể automate gates, chỉ có big-bang với dashboard đẹp; (3) flag hygiene là continuous process có automation, không phải one-time cleanup; (4) blue-green **chỉ** cho critical services — 2× infra cost là thật, dùng nó như insurance chứ không như default; (5) automate mọi thứ có thể — manual process không scale tới 50 deploys/ngày, nhưng giữ manual gate ở đúng chỗ compliance yêu cầu (payment switch). Quyết định Staff tự hào nhất không phải technology nào được chọn, mà là **thứ tự**: flags → observability → canary → blue-green → hygiene — mỗi phase chứng minh được bằng metric trước khi phase sau bắt đầu.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. Chiến lược Progressive Delivery nào PHÙ HỢP NHẤT cho zero-downtime deployment của payment service với SLA nghiêm ngặt?
   - A. Feature flags
   - B. Canary release
   - C. Blue-green deployment
   - D. Rolling update

2. MỤC ĐÍCH CHÍNH của flag hygiene trong progressive delivery system là gì?
   - A. Cải thiện performance của application khi evaluate flag
   - B. Giảm code complexity và maintenance burden
   - C. Tăng tốc độ evaluate feature flag
   - D. Cho phép A/B testing

3. Trong Argo Rollouts, điều gì kích hoạt automatic rollback trong canary deployment?
   - A. Manual approval bị reject
   - B. Analysis template failure (metrics vượt ngưỡng / failureLimit)
   - C. Timeout chờ pods start
   - D. Cluster hết resources

4. Chiến lược evaluate feature flag nào cho LATENCY thấp nhất cho end users?
   - A. Server-side evaluation với Redis cache
   - B. Client-side evaluation với rules bundle sẵn
   - C. Edge evaluation tại CDN
   - D. Database query mỗi request

5. Nhược điểm CHÍNH của blue-green deployment so với canary release?
   - A. Rollback chậm hơn
   - B. Infrastructure cost cao hơn (2× resources)
   - C. Không xử lý được database migrations
   - D. Bắt buộc có service mesh

### 3 câu ngắn (trả lời 3-5 câu)

6. Giải thích expand-contract pattern cho database migrations trong blue-green deployment. Tại sao pattern này bắt buộc, và điều gì xảy ra nếu bỏ qua nó?

7. Kể 3 kịch bản feature flags PHÙ HỢP HƠN canary release. Cố vấn lý do cho từng lựa chọn.

8. Thiết kế một flag hygiene pipeline để tự động detect và archive stale flags. Bạn dùng metrics nào để quyết định một flag là "stale", và pipeline xử lý thế nào với flag mà owner cho là còn cần?

### 2 câu mở (phân tích)

9. Service của bạn có 3 tiers: (a) payment processing, (b) recommendation engine, (c) internal admin dashboard. Thiết kế progressive delivery strategy cho từng tier — chiến lược nào, gates nào, rollback procedure nào — và giải thích tại sao cùng 1 chiến lược cho cả 3 là sai.

10. Hệ thống healthcare SaaS (1M users, HIPAA compliance, 99.99% SLA) — trong feature flags có thể chứa PHI (Protected Health Information)? Thiết kế audit trail requirements cho mọi thay đổi flag, và procedura rollback cho regulated data. Balance giữa "instant rollback" và "mọi thay đổi phải có approval" như thế nào?

### 1 câu luận (essay)

11. Thiết kế progressive delivery strategy đầy đủ cho healthcare SaaS platform (1M users, HIPAA, 99.99% SLA), trả lời: (1) chiến lược nào cho từng loại service; (2) cách xử lý PHI trong feature flags; (3) yêu cầu audit trail; (4) rollback procedures cho regulated data; (5) cost optimization. Mỗi quyết định phải kèm trade-off analysis — tại sao lựa chọn thay vì alternative.

---

## PART 13 — Flashcards (≥5)

1. **Q:** 4 chiến lược Progressive Delivery chính là gì?
   **A:** (1) Feature Flags — kiểm soát visibility của feature ở runtime; (2) Canary Release — dịch chuyển traffic dần 1% → 100%; (3) Blue-Green Deployment — 2 environment giống nhau, switch instant; (4) Rolling Update — thay pods dần theo batch.

2. **Q:** Blast radius là gì? Công thức và mục tiêu?
   **A:** Phạm vi users/systems bị ảnh hưởng bởi 1 failure. Công thức: `Blast Radius = (Traffic % × Severity) / Detection Time`. Mục tiêu: giảm từ 100% xuống < 5% — làm được bằng cách giảm Traffic % (segmentation) và Detection Time (automated gates).

3. **Q:** Deployment khác Release ở điểm nào? Flag kết nối 2 khái niệm ra sao?
   **A:** Deployment = code đang chạy trong production (infrastructure-level). Release = users thấy feature (business-level). Flag decouple: deploy nhiều lần/ngày, release controlled bởi flag state — bật/tắt feature không cần deploy lại.

4. **Q:** 4 loại feature flags và thời gian sống?
   **A:** (1) Release flags — tạm, xóa sau khi rollout xong + 2 tuần; (2) Experiment flags — A/B testing, sống theo experiment (tuần-tháng); (3) Ops flags — circuit breaker/kill switch, sống vĩnh viễn; (4) Permission flags — tiered features theo gói user, sống vĩnh viễn tied to billing.

5. **Q:** Flag hygiene là gì và tại sao quan trọng?
   **A:** Quá trình dọn stale/unused flags. Quan trọng vì: (1) giảm code complexity — mỗi flag là 1 branch phải maintain; (2) giảm cognitive load khi review; (3) giảm test matrix; (4) tránh flag conflicts. Quy tắc chuẩn: auto-archive flag inactive > 90 ngày; bắt buộc owner/ticket/expiry.

6. **Q:** Expand-contract pattern là gì? Các phase?
   **A:** Pattern cho zero-downtime migration: **Expand** — thêm schema mới (column/table), cả old/new code đọc được; **Migrate** — dual-write/dual-read, backfill data; **Contract** — xóa schema cũ, chỉ khi mọi instance đã upgrade. Cho phép rollback 2 chiều trong suốt transition.

7. **Q:** Khi nào dùng blue-green, khi nào dùng canary?
   **A:** Blue-green: critical services (payment), cần zero-downtime + instant rollback, chấp nhận 2× infra cost, business không cho phép trộn 2 version. Canary: non-critical, cost-sensitive, có metrics pipeline + mesh/LB, muốn automated rollback theo metrics, chấp nhận gradual exposure.

8. **Q:** Thứ tự 4 gates trong canary analysis và tại sao cần cả 4?
   **A:** (1) Absolute threshold — chặn lỗi hiển nhiên ngay; (2) Latency — chặn regression chất lượng; (3) Statistical significance — chặn "slow leak" nhỏ nhưng thật (p < α); (4) Sample size — chặn promote khi chưa đủ dữ liệu (n = 0 lỗi/400 requests = chưa biết gì). Mỗi gate chặn 1 loại false-negative khác nhau.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

Progressive delivery giảm blast radius từ 100% xuống < 5% bằng **traffic segmentation có gates tự động**. 4 chiến lược: **Feature flags** (runtime toggle, decouple deploy/release, đầu tư thấp nhất — bắt đầu từ đây); **Canary qua Argo Rollouts** (traffic split 5→25→50→100%, analysis gates: threshold → significance → sample size, auto-promote/auto-rollback); **Blue-green** (2 environment, switch = patch selector ~1 giây, bắt buộc expand-contract cho DB, 2× cost — chỉ cho critical services); **Rolling update** (default K8s, rẻ nhưng rollback chậm). **Flag hygiene** là continuous process: scan stale (>90 ngày), never-enabled, missing governance → auto-ticket → auto-archive. Lộ trình theo maturity: flags → observability → canary → blue-green cho core → hygiene automation. Quy tắc xuyên suốt: mọi gate phải đo được và tự rollback; mọi flag phải có owner/ticket/expiry; deployment ≠ release.

### Completion checklist (localStorage)

- [ ] Phân biệt được 4 chiến lược theo blast radius, rollback time, infra cost, code complexity (bảng PART 9)
- [ ] Chạy được `FeatureFlagEvaluator.java`, giải thích được 4 output AC1-AC3 + tại sao cache key phải fingerprint attributes
- [ ] Chạy được `canary_analysis.py`, gọi tên đúng 4 gates và giải thích từng gate chặn loại false-negative nào
- [ ] Đọc và giải thích được `canary-rollout.yaml`: setWeight steps, startingStep, failureLimit hoạt động thế nào
- [ ] Chạy được `blueGreenSwitch.ts`, giải thích tại sao pre-flight và verify là 2 cửa khác nhau
- [ ] Viết được expand-contract migration 3 phase cho 1 schema change mẫu
- [ ] Chạy được `flag_hygiene.py`, giải thích 3 hạng mục report và cách GitHub Actions automation nối vào
- [ ] Trả lời được 5+3+2+1 câu assessment (tự chấm, không đáp án)
- [ ] Kể lại được case study fintech 4 phase kèm số liệu outcomes (PART 11) mà không nhìn tài liệu
- [ ] Lập được progressive delivery roadmap cho 1 service team cụ thể của bạn theo 5 câu hỏi decision framework

**Bài tiếp theo:** Lesson 75 — Multi-tenancy & SaaS Architecture: thiết kế hệ thống phục vụ nhiều customers trên cùng infrastructure, data isolation strategies (database-per-tenant vs shared schema vs row-level security), và resource allocation.
