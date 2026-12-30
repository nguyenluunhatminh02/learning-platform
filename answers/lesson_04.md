# Answer Key — Lesson 4: Phân tích Độ phức tạp Big O

> Nguồn: `lessons/stage-01/lesson_04.html` (Stage 01 — Computer Science Fundamentals).
> File này KHÔNG sửa HTML — chỉ dùng để chấm / đối chiếu.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. Câu hỏi hiểu biết (5 câu)

**Câu 1. Big O / Omega / Theta — tại sao industry hầu như chỉ dùng Big O?**
- **Big O — O(g(n))**: cận **trên** (upper bound) — tồn tại c > 0, n₀: f(n) ≤ c·g(n) ∀ n ≥ n₀. Trả lời "tệ nhất có thể tệ tới đâu".
- **Big Omega — Ω(g(n))**: cận **dưới** (lower bound) — f(n) ≥ c·g(n) ∀ n ≥ n₀. Trả lời "tốt nhất được bao nhiêu".
- **Big Theta — Θ(g(n))**: cận **chặt cả hai** — f(n) = O(g(n)) VÀ f(n) = Ω(g(n)).
- **Lý do industry dùng Big O**: SLA / capacity planning bán được phải cam kết **worst-case upper bound** ("hệ thống không bao giờ chậm hơn X"). Cam kết best-case vô nghĩa vì trường hợp xấu (attacker, traffic spike) luôn tồn tại. Hơn nữa O là duy nhất trong 3 loại cho phép nói "đủ nhanh" (đủ chặt trên) mà không cần biết hằng số chính xác.
- *Pass nếu có ≥3 ý: định nghĩa O/Ω/Θ + tại sao worst-case + ví dụ SLA.*

**Câu 2. T(n) = 3n² + 100n + 500 → Big O?**
- **Đáp án: O(n²)**.
- **Rules áp dụng từng bước:**
  1. **Bỏ hằng số**: hệ số 3 trước n² → bỏ (phụ thuộc hardware, CPU 3GHz vs 1GHz).
  2. **Bỏ hạng tử bậc thấp**: 100n (bậc 1) và 500 (bậc 0) bị `n²` áp đảo khi n → ∞ (với n = 10⁹ thì n² = 10¹⁸ ≫ 100n = 10¹¹).
  3. Còn lại hạng cao nhất: **n² → O(n²)**.
- *Pass: nêu đúng O(n²) + nêu được 2 rules (bỏ hằng số, bỏ hạng tử thấp) + giải thích "bị át khi n lớn".*

**Câu 3. Binary search cần sort? Tổng chi phí? Bao nhiêu search "hoàn vốn"? (n = 10⁶)**
- **Tại sao cần sort**: mỗi bước binary search **cắt đôi** dải tìm kiếm dựa trên thứ tự `a[mid] < target` → chỉ đúng khi mảng đã sort. Không sort → so sánh mất nghĩa → sai kết quả.
- **Tổng chi phí**: sort một lần **O(n log n)** + m lần search **O(log n)** mỗi lần → **Tổng = O(n log n + m·log n)**.
- **So sánh với linear search**: m lần × **O(n)** = **O(m·n)**.
- **"Hoàn vốn"**: tìm m search sao cho `n log n + m·log n < m·n`. Với n = 10⁶ (log₂ n ≈ 20):
  - Sort: 10⁶ × 20 ≈ 2×10⁷ phép.
  - Linear mỗi lần: 10⁶ phép → break-even: 2×10⁷ + 20m < 10⁶·m → m > ~20.2, tức **m ≥ 21 lần search là hoàn vốn** (m ≈ n/log n ≈ 50.000 nếu tính cả chi phí chính xác hơn — với phép xấp xỉ n/log₂n: 10⁶/20 = 50.000).
  - Câu trả lời chuẩn trong bài: **sort + binary search thắng linear search khi số lần search m > n/log₂n ≈ 50.000 lần** (với n = 10⁶). Nếu sort "miễn phí" (data đã sort sẵn) thì search thứ 1 đã thắng.
- *Pass: nêu O(n log n + m log n) vs O(mn) + break-even m > n/log n + con số với n=10⁶.*

**Câu 4. "HashMap là O(1)" — tại sao vẫn có thể sai trong production?**
- **Average vs worst**: O(1) chỉ là **average-case** khi hash phân bố đều. **Worst-case = O(n)** khi mọi key collision vào cùng 1 bucket → mỗi lookup quét bucket dài n.
- **Adversarial input**: attacker chọn key có hash collide (hash-flooding, Crosby &amp; Wallach USENIX 2003) → ép hệ thống vào worst-case có chủ đích → CPU 100%, DoS.
- **Mitigation nhưng chưa loại bỏ**: JDK 8+ treeify bucket khi &gt; 8 phần tử (javadoc `java.util.HashMap`) → worst-case còn **O(log n)** nhưng vẫn cần randomized hashing cho attack thật; comment code ghi "O(1)" mà không nói *average* là gây hiểu lầm.
- **Production**: endpoint tra key critical (payment idempotency) phải nêu rõ worst-case hoặc dùng cấu trúc có bound chặt.
- *Pass: average vs worst + adversarial/hash-flooding + 1 chi tiết production (treeify 8 / CPU 100%).*

**Câu 5. Loop lồng: vòng ngoài n, vòng trong j = 0..i (i = 0..n-1) — tổng so sánh? Bậc?**
- Tổng số phép so sánh = **1 + 2 + 3 + ... + n = n(n+1)/2 = (n² + n)/2**.
- **Bậc: O(n²)** — bậc cao nhất còn lại sau khi bỏ hằng số 1/2 và hạng tử n.
- *Pass: đúng tổng n(n+1)/2 + kết luận O(n²).*

### B. Phân tích tình huống (3 câu)

**Câu 6. (Incident) API p99 tăng khi user ×5, code không đổi — phân tích & kế hoạch điều tra**
- **Hàm có thể gây ra**:
  - Hidden **O(n)** với n = số kết nối/user online (duyệt list session/kết nối mỗi request, `list.contains`, `for` trên `List<Connection>`).
  - **O(n²)** với số message trong batch (so cặp message, `filter + includes` lồng, quadratic dedupe).
  - **N+1 query**: mỗi user 1 round-trip network (PART 7 Case 3) — O(n) network call ×5ms.
  - **Chi phí ẩn khác**: allocation GC khi object per-connection tăng, lock contention O(n) giữ lock qua vòng dài.
- **Kế hoạch điều tra (runbook)**:
  1. **Metric**: p50/p99 latency theo endpoint, số kết nối active, QPS, GC pause, CPU%. So sánh trước/sau incident và với version trước (code không đổi → so traffic dimensions).
  2. **Log/traces**: distributed trace 1 sample chậm → xem span nào chiếm time (CPU loop? DB? network?).
  3. **Profile**: thread dump (nhiều BLOCKED?), JMH/async-profiler flame graph tìm hotspot loop lồng.
  4. **So sánh**: chạy lại benchmark với n = 5× traffic ảo — nếu latency phình ~5× (O(n)) hay ~25× (O(n²)) thì xác định bậc.
  5. **Xác nhận**: tìm code path có complexity phụ thuộc "số user/message" mà không đổi khi code không đổi.
- *Pass: metric + rủi ro + runbook (đủ 3 thành phần theo rubric bài).*

**Câu 7. (Review) PR `filter + List.contains` → O(n·m) — review & 3 phương án**
- **Nhận xét review**: tổng **O(n·m)** với n = orders, m = recentIds — với n,m ~10⁴ thì 10⁸ phép so sánh → timeout. Nên **request changes**.
- **3 phương án + trade-off:**
  1. **Đổi `recentIds` sang `Set<Long>`** (`HashSet`): tổng **O(n + m)** (build Set O(m) + filter O(n) lookup O(1) avg). *Trade-off: +O(m) bộ nhớ, worst-case hash vẫn O(n) nhưng hiếm; thay đổi nhỏ nhất.*
  2. **Precompute map / inverted structure**: build `Map<id, Order>` hoặc pre-filter một lần rồi reuse. *Trade-off: preprocessing O(n), chỉ thắng khi query lặp lại nhiều lần (Lesson 3: preprocess once, query many).*
  3. **Đổi data flow**: sort cả hai rồi merge-join O(n log n + m log n), hoặc đẩy filter xuống DB `WHERE id IN (...)` với index. *Trade-off: sort có chi phí khi data thay đổi liên tục; push-down cần index DB và đổi layer.*
- *Pass: chỉ ra O(n·m) + ≥3 phương án có trade-off rõ (bộ nhớ / preprocessing / data flow).*

**Câu 8. (Trade-off) Cache catalog O(1) read nhưng data đổi 1000 lần/phút — invalidate?**
- **Complexity invalidate**: mỗi thay đổi phải **xóa/cập nhật entry cache** — nếu invalidate toàn bộ → **O(size of catalog)** mỗi lần → 1000 × O(|C|) có thể vượt chi phí đọc. Invalidate theo key → **O(1)** mỗi key nhưng phải track dependencies.
- **3 chiến lược:**
  1. **Write-through**: ghi DB + update cache ngay → **O(1)** per write (update 1 key), luôn đúng, nhưng write latency +1 round-trip; 1000 write/phút ≈ 17 write/giây → OK.
  2. **Write-behind**: ghi cache trước, batch flush DB → write O(1), nhưng risk mất data / stale khi crash; invalidate vẫn O(1) per key.
  3. **TTL**: cache tự hết hạn sau X giây → **O(1)** không cần invalidate chủ động, nhưng data stale tối đa X và1000 đổi/phút → TTL ngắn sẽ hit rate thấp (tính toán: nếu catalog đổi 1000 lần/phút và TTL = 60s thì gần như luôn stale).
- **Khuyên Senior**: dùng **write-through + invalidate per-key O(1)** nếu catalog nhỏ và consistent requirement cao; nếu catalog lớn, **TTL ngắn + version number** (check version O(1) trước khi serve) để tránh stampede. Đo hit-rate trước khi quyết định — nếu hit rate < 50% thì cache không đáng.
- *Pass: nêu O(invalidate) + ≥2 chiến lược write-through/TTL + khuyến nghị có lập luận.*

### C. Thiết kế hệ thống (2 câu)

**Câu 9. Rate limiter / feed ranking cho 1M user — cấu trúc + complexity + memory**
- **Cấu trúc đề xuất**: `Map<String userId, Deque<Long> timestamps>` (sliding window) — như Lab 3 Version B.
- **Complexity mỗi operation:**
  - **add (push timestamp)**: **O(1)** amortized (push tail deque).
  - **query (allow)**: **O(1) amortized** — prune phần tử đầu khi `t - head >= windowMs`, mỗi phần tử bị prune đúng 1 lần → tổng O(1) mỗi call trung bình.
  - **prune**: **O(1) amortized** mỗi call (thường chỉ xóa 0–1 phần tử đầu).
- **Memory bound**: **O(users × maxRequests)** — 1M user × 100 req/phút × 8 byte ≈ **800MB** → phải xem lại (thay bằng token bucket **O(1)/user** = 8MB, hoặc approximate algorithm Count-Min Sketch).
- **Sơ đồ data flow**: `Request → allow(userId) → Map lookup O(1) → prune deque đầu O(1) → nếu size < max → push O(1) → ALLOW; else DENY`.
- *Pass: đủ add/query/prune + memory bound O(users×window) + đề xuất thay thế khi1M user.*

**Câu 10. Deduplicate messages 50k msg/s — linear? Hash key distribution? Bloom filter?**
- **Linear scan có được không?**: **KHÔNG** — 50k msg/s × O(n) với n = số message trong window (ví dụ 1s window = 50k) → 2.5×10⁹ phép/giây mỗi giây tích lũy → vượt CPU; với dedupe window dài hơn thì n lớn hơn nữa. Phải dùng **hash-based O(1)**.
- **Hash-based O(1) cần gì về phân phối key**: key (message ID / content hash) phải **phân bố đều** → mỗi bucket ~n/size. Nếu key skew (một group ID lặp lại nhiều) → collision concentration. **Randomized hashing / good hash function** (xxhash, murmur) chống hash-flooding; worst-case vẫn O(n) nếu adversarial → cần bound bucket (treeify như HashMap) hoặc rate-limit theo key.
- **Khi nào dùng Bloom filter (O(k), k = số hash)**:
  - Khi **chỉ cần trả lời "có thể đã thấy"** (probabilistic), **không cần xóa / không cần giá trị**.
  - Trade-off: **false positive** (bảo "đã thấy" nhưng chưa) — chấp nhận được khi sau đó có 1 check chính xác (double-check với DB/Set), hoặc khi false positive chỉ gây dedupe nhầm 1 message hiếm (idempotent retry).
  - Thích hợp: memory **O(bits)** ≈ 10× số phần tử cho FP 1%, thay vì Set O(n) exact — với 50k msg/s × 1 giờ window ≈ 1.8×10⁸ ID → Set RAM khổng lồ, Bloom ~200MB-1GB tùy FP.
- *Pass: linear không được + phân phối key/randomized hash + điều kiện Bloom (probabilistic, FP trade-off, khi không cần xóa).*

### D. Bài tổng hợp (1 câu)

**Câu 11. Complexity audit module thanh toán — 5 hot path**
*Bài tự do — chấm theo độ sâu: có metric? có trade-off? có ước lượng n thực tế?*

**Mẫu đáp án (tham khảo — module thanh toán):**

| # | Hot path | Big O hiện tại | Cải thiện được | Chi phí thay đổi | Go/No-Go |
|---|----------|----------------|----------------|-------------------|----------|
| 1 | `findOrderById` quét List | O(n), n = số đơn trong bộ nhớ (10⁵–10⁶) | O(1) HashMap / O(log n) TreeMap | Thêm index structure, +O(n) memory, sync khi write | **GO** — n tăng theo traffic, time bomb (PART 2 Dev A) |
| 2 | Idempotency check `list.contains` | O(k), k = số key/phút (10⁴) | O(1) Redis SETNX / HashSet | +Redis ops, +failure mode, +network 0.5–2ms | **GO** với fallback plan — đã có case thật PART 7 |
| 3 | Fraud rule check (loop rules × transactions) | O(r × t), r=rules (~50), t=giao dịch/giây (~100) | O(t) với compiled rules / DFA | Complexity cao hơn khi build rules | **GO** nếu r tăng theo config |
| 4 | Reconcile batch so khớp bank statement | O(n²) so cặp n = 10⁵ | O(n log n) sort + merge, hoặc hash O(n) | Rewrite module, test lại | **GO** — 10¹² phép không khả thi |
| 5 | Render receipt PDF (string += trong loop) | O(n²) (mỗi += copy) | O(n) StringBuilder | Thay 1 dòng, gần như free | **GO** ngay |
| — | *(Ví dụ NO-GO)* Precompute tất cả báo cáo | O(1) read nhưng invalidate O(n) mỗi đổi | Giữ on-demand O(n log n) | — | **NO-GO** — n nhỏ, đổi liên tục, YAGNI |

- *Pass: đủ 5 hot path + bậc hiện tại + cải thiện + chi phí + go/no-go **có lập luận** (metric n thực tế, trade-off). Đạt "điều kiện pass rubric": có n thực tế (10⁵, 50k/s...) + lý do go/no-go không chỉ "nhanh hơn".*

---

## 2. Đáp án / gợi ý chi tiết các lab PART 10 + Rubric chấm

### Lab 1 — "Đo và chứng minh Big O bằng thực nghiệm" (nhập môn)

**Ước lượng thời gian: 40–50 phút** (đọc starter 5', viết 4 hàm 15', chạy benchmark 10', tính ratio + dự đoán giấy 10', giải thích JIT 5').

**Gợi ý / đáp án chi tiết:**

**Task 1 — 4 hàm:**
```java
static boolean containsLinear(int[] a, int target) {
    for (int x : a) if (x == target) return true;   // O(n)
    return false;
}
static int binarySearch(int[] sorted, int target) {
    int lo = 0, hi = sorted.length - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;
        if (sorted[mid] == target) return mid;
        else if (sorted[mid] < target) lo = mid + 1;
        else hi = mid - 1;
    }
    return -1;                                       // O(log n)
}
static long countPairs(int[] a) { // đếm cặp (x, -x)
    long count = 0;
    for (int i = 0; i < a.length; i++)
        for (int j = i + 1; j < a.length; j++)
            if (a[i] + a[j] == 0) count++;           // O(n²)
    return count;
}
static List<Integer> dedupeWithSet(List<Integer> list) {
    Set<Integer> seen = new LinkedHashSet<>(list);   // O(n) — giữ thứ tự
    return new ArrayList<>(seen);                    // O(n)
}
```

**Task 2 — Bảng đo (n = 1k, 10k, 100k):** dùng `timeNanos` có sẵn (warmup JIT + median). In ms. `countPairs` với n=100k ≈ 5×10⁹ phép so sánh → có thể vài giây, chấp nhận được (khác Lab PART 3 bỏ qua 1M).

**Task 3 — Ratio T(10n)/T(n) mong đợi:**

| Hàm | Bậc | Ratio mong đợi | Ghi chú |
|-----|-----|----------------|---------|
| containsLinear | O(n) | **≈ 10** | chấp nhận [5..20] |
| binarySearch | O(log n) | **≈ 1** (log(10k)/log(1k) ≈ 4/3 ≈ 1.33) | chấp nhận < 1.5 |
| countPairs | O(n²) | **≈ 100** | chấp nhận [50..200] |
| dedupeWithSet | O(n) | **≈ 10** | build + copy |

**Task 4 — Active recall:** viết giấy: "linear ~10, log ~1.3, quad ~100, dedupe ~10" rồi đối chiếu.

**JIT warmup (giải thích 2–3 câu mẫu):** "JVM compile bytecode thành machine code sau vài lần chạy (JIT). Đo lần đầu sẽ đo interpreted code → sai (quá chậm). Warmup 3 vòng ép JIT compile, rồi lấy **median** thay vì mean để loại outlier do GC/scheduler."

**Test cases:**
- Correctness: `containsLinear` tìm thấy/không thấy; `binarySearch` on sorted array; `countPairs` với mảng mẫu biết trước; `dedupeWithSet` giữ phần tử đầu tiên.
- Assertion: `ratioLog < 1.5`, `ratioQuad > 50`.

**Extension:** `fibNaive(30)` ~2³⁰ ≈ 10⁹ calls (hàng trăm ms–giây) vs `fibMemo(30)` = 30 bước (~0ms) — ratio >> 1000×.

**Rubric chấm Lab 1:**

| Tiêu chí | Điểm | Đạt khi |
|----------|------|---------|
| **Functional** | 40 | 4 hàm chạy đúng (correctness pass); bảng 3 size × 4 hàm in đúng; ratio tính trên nanos (không chia ms integer trước → tránh ratio=0). |
| **Performance (measurement)** | 30 | Ratio khớp bậc mong đợi (log < 1.5, quad ∈ [50..200], linear ∈ [5..20]); giải thích JIT warmup + median đúng 2–3 câu; dự đoán giấy khớp ≥ 3/4 hàm. |
| **Code quality** | 30 | Warmup + median đúng pattern; tách hiển thị ms vs tính ratio nanos; comment complexity mỗi hàm (`// O(n)`...); code đọc được, không hardcode kết quả. |

**Điểm pass: ≥ 6/10 tổng hợp, mỗi nhóm không bị 0.**

---

### Lab 2 — "Tối ưu hotspot O(n²) trong service đơn hàng" (gần production)

**Ước lượng thời gian: 50–60 phút** (chạy slow version 10', phân tích 10', viết O(n) 15', test + benchmark 15', trade-off 5').

**Gợi ý / đáp án chi tiết:**

**Phân tích version cũ:** vòng ngoài j = 1..n-1, vòng trong i = 0..j-1 → tổng ~n(n-1)/2 = **O(n²)**. Với n=50k → ~1.25×10⁹ phép so sánh + `equals` → ~1–2s.

**Task 3 — Version O(n) (đáp án mẫu):**
```java
public static List<Order> findRecentDuplicates(List<Order> orders) {
    // Complexity: O(n) — HashMap lookup trung bình O(1)
    Map<String, Order> seen = new HashMap<>();
    List<Order> result = new ArrayList<>();
    long bucketMs = 3_600_000L;
    for (Order b : orders) {
        String key = b.customerId + ":" + (b.timestamp / bucketMs);
        Order prev = seen.putIfAbsent(key, b); // O(1) avg
        if (prev != null) {
            result.add(b); // b trùng với ít nhất một đơn trước đó
        }
    }
    return result;
}
```
- Giữ nguyên **hành vi**: mỗi đơn trùng (không phải đơn đầu tiên của key) được thêm đúng 1 lần, theo thứ tự xuất hiện → `slowRes.size() == fastRes.size()` và thứ tự ổn định (vì duyệt cùng thứ tự input).
- **Alternative (sort):** `orders.sort(Comparator.comparing(o -> o.customerId + ":" + o.timestamp/bucketMs))` rồi scan O(n log n) — vẫn thắng O(n²) với n=50k nhưng phải sort lại theo thứ tự gốc nếu cần output ổn định → HashMap đơn giản hơn.

**Extension (Stream):**
```java
return orders.stream()
    .collect(Collectors.groupingBy(o -> o.customerId + ":" + o.timestamp / bucketMs,
             LinkedHashMap::new, Collectors.toList()))
    .values().stream()
    .filter(l -> l.size() > 1)
    .flatMap(List::stream)
    .filter(o -> /* không phải phần tử đầu của group */ ...)
```
(cần bỏ phần tử đầu mỗi group — chú ý giữ hành vi y hệt version slow).

**Expected:** 50k orders: slow **≥ 1s (thường 1–2s)**, fast **< 50ms (thường 25–40ms)** → cải thiện thường **50–100×** (yêu cầu ≥ 40×).

**Test cases:** empty; 2 phần tử cùng bucket (expect 1); không duplicates; nhiều duplicates cùng key (count = số bản sao); duplicates ở đầu/giữa/cuối; bucket khác nhau.

**Trade-off 3 dòng (Task 5 mẫu):** "Đổi bộ nhớ O(n) (HashMap giữ seen keys) lấy thời gian O(n²) → O(n). Cái giá: +RAM cho map (50k entry ~ vài MB) và worst-case hash O(n) hiếm. Chấp nhận được vì time bomb O(n²) nguy hiểm hơn nhiều." — đúng tinh thần PART 9.

**Rubric chấm Lab 2:**

| Tiêu chí | Điểm | Đạt khi |
|----------|------|---------|
| **Functional** | 40 | Mọi test pass `java -ea OrderAnalytics` (empty, 2 phần tử, nhiều duplicates, khác bucket...); `slowRes.size() == fastRes.size()`; **không đổi signature** `List<Order> findRecentDuplicates(List<Order>)`. |
| **Performance** | 30 | Benchmark **≥ 40×** cải thiện (thường 50–100×); slow ≥ 1s với 50k, fast < 50ms; comment `// Complexity: O(n) — HashMap lookup trung bình O(1)` có mặt. |
| **Code quality** | 30 | Dùng `putIfAbsent`/`compute`/`merge` chuẩn (không quét lại map); logic key `customerId + ":" + bucket` đúng; output thứ tự ổn định; trade-off 3 dòng nêu rõ memory O(n) đổi time. |

**Pass: ≥ 6/10, Functional không dưới 24/40.**

---

### Lab 3 — "Chọn cấu trúc dữ liệu cho rate limiter" (design-level)

**Ước lượng thời gian: 60–70 phút** (bảng phân tích trước code 15', implement Version B 20', test clock giả 10', benchmark 10', trả lời memory 5').

**Gợi ý / đáp án chi tiết:**

**Task 1 — Bảng phân tích A vs B (viết TRƯỚC khi code):**

| | add (push) | query (allow) | prune | Memory |
|---|---|---|---|---|
| **A: List + filter** | O(m) copy (filter tạo mảng mới) | O(m) — filter toàn bộ log mỗi call | gộp trong query | O(m)/user |
| **B: Deque amortized** | O(1) | **O(1) amortized** | **O(1) amortized** (thường 0–1 phần tử đầu) | O(m)/user |

**Task 2 — Version B (đáp án mẫu):**
```typescript
export class SlidingWindowDequeLimiter implements RateLimiter {
  private logs = new Map<string, number[]>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 100;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  allow(userId: string): boolean {
    const t = this.now();
    let arr = this.logs.get(userId);
    if (!arr) { arr = []; this.logs.set(userId, arr); }

    // Prune phần tử đầu khi hết window — mỗi phần tử bị xóa đúng 1 lần
    // → tổng O(n) trên n call → amortized O(1) mỗi call
    let head = 0;
    while (head < arr.length && t - arr[head] >= this.windowMs) head++;
    if (head > 0) arr.splice(0, head); // hoặc giữ pointer head để O(1) thật

    if (arr.length >= this.maxRequests) return false;
    arr.push(t); // O(1)
    return true;
  }
}
```
- *Lưu ý:* `splice(0, head)` trên array vẫn copy phần còn lại → O(m) worst. Để **thật sự O(1) amortized** dùng **pointer head** (index) không xóa vật lý, hoặc `Deque` (doubly-linked). Chấp nhận được với m ≤ maxRequests = 100 (bound hằng số) — giải thích được điều này là điểm cộng.

**Task 3 — Benchmark:** 10k users × 1000 calls. Version A: mỗi user sau 1000 call → filter 100 phần tử mỗi lần → p99 phình. Version B: **p99 < 1ms**. Yêu cầu **B ≥ 20× nhanh hơn A** ở load cao.

**Task 4 — Memory trade-off (đáp án mẫu):** `O(users × window)` = 10k × 100 × 8 byte ≈ **8MB — OK**. Nhưng 1M user → **800MB — phải xem lại**: chuyển token bucket **O(1)/user** (2 số: tokens + lastRefill) ≈ 16MB, hoặc approximate counting (Count-Min Sketch) trade false-positive rate.

**Test cases:**
- User lạ → `allow = true`.
- Đúng 100 call trong 1 phút → call 101 bị chặn (`false`).
- Window trôi: clock giả advance 61s → `allow = true` lại.
- Deterministic nhờ inject `now()`.

**Giải thích amortized O(1) (mẫu):** "Mỗi timestamp được push 1 lần (O(1)) và bị prune đúng 1 lần khi hết window. Tổng chi phí trên m phần tử = O(m) → trung bình O(1) mỗi call, dù call đơn lẻ có thể tốn O(m) khi prune nhiều — đây là amortized, không phải worst-case mỗi call."

**Extension:** Token bucket O(1): `tokens += elapsed * rate; if (tokens >= 1) { tokens--; return true }` — memory **O(1)/user** vs sliding window **O(maxRequests)/user**.

**Rubric chấm Lab 3:**

| Tiêu chí | Điểm | Đạt khi |
|----------|------|---------|
| **Functional** | 40 | Bảng phân tích A vs B **đúng và viết trước khi code**; mọi test pass kể cả clock giả (user lạ, đúng 100 chặn 101, advance 61s được lại); interface `RateLimiter` đúng. |
| **Performance** | 30 | Benchmark B **≥ 20×** nhanh hơn A ở 10k user × 1000 calls; B p99 < 1ms; giải thích **amortized O(1)** bằng lời đúng (mỗi phần tử prune 1 lần → tổng O(1)/call trung bình). |
| **Code quality** | 30 | Inject `now()` giữ tính deterministic; prune logic đúng (`t - head >= windowMs`); cấu trúc `Map<userId, deque>` rõ ràng; nêu memory bound O(users×window) + phương án 1M user (token bucket). |

**Pass: ≥ 6/10. Điểm cộng: chỉ ra `splice` có thể không O(1) thật và đề xuất pointer head.**

---

## 3. Bảng tổng hợp ước lượng thời gian từng lab

| Lab | Độ khó | Ước lượng | Phần lớn thời gian |
|-----|--------|-----------|---------------------|
| **Lab 1** — Đo & chứng minh Big O | Nhập môn | **40–50 phút** | Viết 4 hàm + giải thích JIT/ratio |
| **Lab 2** — Tối ưu O(n²) OrderAnalytics | Gần production | **50–60 phút** | Viết version O(n) giữ đúng hành vi + benchmark ≥ 40× |
| **Lab 3** — Rate limiter A vs B | Design-level | **60–70 phút** | Bảng phân tích trước code + amortized reasoning + clock giả |
| **Tổng PART 10** | — | **2.5–3 giờ** | (Bài ước tính 90–120' tổng — lab chiếm phần lớn nếu làm đủ) |

---

## 4. Đáp án nhanh — Flashcards tự kiểm (PART 13)

1. **Định nghĩa Big O?** — ∃ c > 0, n₀: f(n) ≤ c·g(n) ∀ n ≥ n₀ — **cận trên** tăng trưởng số bước.
2. **O(log n) — log gì? Tại sao binary search?** — Log **cơ sở 2** (cơ sở đổi chỉ khác hằng số); mỗi bước **cắt đôi** input → log₂ n bước.
3. **Rules bỏ hằng số/hạng tử thấp — ví dụ?** — `2n² + 3n + 100` → **O(n²)** (bỏ 2, bỏ 3n và 100 — bị át khi n lớn).
4. **HashMap O(1) average vs worst?** — Average O(1) hash đều; **worst O(n)** khi collide 1 bucket (attack). JDK treeify > 8 → còn O(log n) nhưng chưa loại bỏ hoàn toàn.
5. **T(n) = T(n-1) + n = ?** — **O(n²)** — n tầng × công việc n → n(n+1)/2.
6. **`s += x` trong loop là O(n²)?** — Mỗi `+=` **copy chuỗi cũ** → 1+2+...+n = **O(n²)**; `StringBuilder` → **O(n)** amortized.
7. **Big O mô tả wall-clock?** — **Không trực tiếp** — đếm số bước; wall-clock còn phụ thuộc hằng số, hardware, cache, I/O, parallelism. Benchmark là bằng chứng bổ sung.
8. **Khi nào O(n log n) đổi lấy O(n) đáng?** — **Sort một lần, search nhiều lần** (tổng O(n log n + m log n) thắng O(m·n)), hoặc bottleneck asymptotic với n đủ lớn.
9. **Failure kinh điển khi optimize sớm?** — **Premature optimization** — đúng quy tắc: **đo → bottleneck → tối ưu → đo lại** (Knuth).
10. **O(2ⁿ) vs O(n!) — ngưỡng khả thi?** — 2³⁰ ≈ 10⁹ (vừa chạy vài giây–phút); 13! ≈ 6×10⁹ — **n! tăng nhanh hơn mọi exponential** (n! ≫ cⁿ). Theo bảng PART 6: O(2ⁿ) chạy được tới **n≈26** trong 1 giây (10⁸ phép), O(n!) chỉ **n≈11**.

---

## Rubric tổng (PART 12 — tự chấm, từ bài)

- **Câu hiểu biết (1–5):** mỗi câu ≥ **3 ý chính** (khái niệm + nguyên nhân + ví dụ) = pass.
- **Tình huống (6–8):** có **metric + rủi ro + runbook**.
- **Thiết kế (9–10):** có **cấu trúc + complexity mỗi op (add/query/prune) + memory bound**.
- **Tổng hợp (11):** có **n thực tế + go/no-go có lập luận** (không chỉ "nhanh hơn").

**Ngưỡng pass Lesson 4:** ≥ 8/11 câu đạt rubric tương ứng, đồng thời Lab 2 hoàn thành với benchmark ≥ 40× và mọi test pass (theo checklist PART 14).
