# Answer Key — Lesson 3: Sorting and Searching Algorithms

---

## PART 12 — Knowledge Assessment Answers

### A. Hiểu biết (5 câu)

**A1. Tại sao Merge Sort ổn định (stable) còn Quick Sort thì không?**

Merge Sort: khi merge, điều kiện `if (a[i] <= a[j])` lấy từ nửa trái (index nhỏ hơn) trước khi bằng nhau → equal elements giữ nguyên relative order → stable.

Quick Sort: partition swap đẩy equal elements qua lại vị trí tùy theo pivot → relative order giữa các phần tử bằng nhau bị phá → không stable.

Insertion Sort: `while (a[j] > key)` chỉ dịch khi **lớn hơn strict**, equal elements không bị vượt qua → stable.

---

**A2. Invariant của binary search là gì? Chứng minh invariant được duy trì.**

**Invariant**: "Nếu target tồn tại trong mảng thì nó nằm trong `[lo, hi]`".

**Chứng minh**:
- Ban đầu: `lo=0, hi=n-1` → `[0, n-1]` chứa mọi phần tử → invariant đúng.
- Giả sử `a[mid] < target`: vì mảng sorted, mọi `a[lo..mid] ≤ a[mid] < target` → không thể là target → loại `[lo, mid]` bằng `lo = mid+1`. Đoạn `[mid+1, hi]` vẫn chứa target nếu có → invariant giữ.
- Tương tự cho `a[mid] > target`: loại `[mid, hi]` bằng `hi = mid-1`, `[lo, mid-1]` vẫn chứa target nếu có.

Mỗi bước chỉ loại phần tử đã chắc chắn không phải đáp án → invariant duy trì đến khi `lo > hi` (không còn ứng viên) hoặc tìm thấy.

---

**A3. Case nào Insertion Sort beat Merge Sort?**

Insertion beat Merge khi:
1. **n nhỏ (~<50)**: overhead đệ quy + allocate buffer O(n) của Merge vượt lợi ích asymptotic.
2. **Data gần sorted**: Insertion best case O(n), mỗi phần tử chỉ 1-2 so sánh.

**Số liệu thực tế** (từ Part 3):
- Nearly-sorted n=1000: Insertion 16,189 so sánh vs Merge 6,879 so sánh (Merge ít hơn!) nhưng Insertion **162us vs Merge 784us** — fewer comparisons ≠ faster khi cache locality + overhead dominate.
- Random n=10000: Insertion 25M so sánh thua Merge 120k áp đảo → Insertion chỉ thắng khi data có cấu trúc tốt hoặc n rất nhỏ.

---

**A4. Tại sao `mid = (lo + hi) / 2` có thể overflow? Viết biểu thức an toàn.**

`lo + hi` có thể > `Integer.MAX_VALUE` (2^31 - 1) → overflow thành số âm → `/2` cho kết quả sai.

**Ví dụ**: `lo=2, hi=Integer.MAX_VALUE` → `lo+hi = 2147483649` > MAX_VALUE → tràn thành `-2147483647` → `/2 = -1073741823` (sai hoàn toàn).

**Fix**: `lo + (hi - lo) / 2`

**Tại sao không overflow**: 
- `hi - lo ≥ 0` (vì `lo ≤ hi`)
- `hi - lo ≤ hi ≤ MAX_VALUE`
- `lo + (hi-lo)/2 ≤ lo + hi/2 ≤ MAX_VALUE` (với `lo ≤ hi ≤ MAX_VALUE`)

---

**A5. TimSort tận dụng điều gì ở dữ liệu thực tế?**

TimSort tận dụng **natural runs**: dữ liệu thực tế (log, catalog, DB) thường gần sorted theo từng đoạn:
- Log append theo thời gian → gần sorted theo timestamp
- Catalog insert theo batch → từng đoạn sorted
- DB index scan → sequential access pattern

TimSort phát hiện run tăng/giảm tự nhiên, chỉ sort phần ngắn, dùng **galloping merge** khi 1 run chứa phần lớn data → adaptive với cấu trúc thực tế.

Merge/Quick cơ bản chia đệ quy bất kể cấu trúc → bỏ lỡ optimization này.

**Số liệu**: nearly-sorted n=1000, `Arrays.sort` (TimSort) **96us** vs Quick **589us** (6× nhanh hơn).

---

### B. Phân tích tình huống (3 câu)

**B1. Service sort mỗi request — đề xuất tối ưu kèm rủi ro cache invalidation**

**Phương án 1 — Pre-sort + cache**:
- Sort 1 lần khi service start hoặc batch rebuild
- Binary search/range query mỗi request → O(log n)
- **Rủi ro**: stale cache khi write (user thấy giá cũ), cache invalidation phức tạp
- **Đúng khi**: read-heavy, ghi ít, chấp nhận stale vài trăm ms

**Phương án 2 — Sort-on-request**:
- Luôn sort mỗi request → O(n log n)
- Strong consistency (luôn đúng)
- **Rủi ro**: CPU spike khi traffic cao, p99 latency cao
- **Đúng khi**: ghi liên tục + cần read-your-writes, hoặc data nhỏ (<1k)

**Measurement**: so sánh p99 latency 2 phương án + % stale reads + CPU utilization. Acceptance: p99 < 50ms, stale < 1% (đàm phán với product team).

---

**B2. Log timestamp duplicate — range query trả sai**

**Root cause**: dùng `upper_bound` với `<` thay vì `<=` (hoặc `lower_bound` cho cả 2 phía) → bỏ sót entry có `ts == to`, hoặc dùng `>` thay vì `>=` ở lower → bỏ sót `ts == from`.

**Test case bắt lỗi**:
```java
@Test
void range_inclusiveBothEnds_withDuplicates() {
    Instant t = Instant.parse("2024-01-01T00:00:00Z");
    index.ingest(new LogEntry(t, "log1"));
    index.ingest(new LogEntry(t, "log2"));
    index.ingest(new LogEntry(t, "log3"));
    
    List<LogEntry> result = index.range(t, t);
    assertEquals(3, result.size()); // phải trả TẤT CẢ entries có ts == t
}

@Test
void range_allEqualTimestamps_inRange() {
    // 5 entries cùng timestamp, query [t-1, t+1] → trả tất cả 5
}
```

**Fix**: `lowerBound` dùng `<` (tìm first `>= from`), `upperBound` dùng `<=` (tìm first `> to`) → slice `[lower, upper)` bao trọn tất cả duplicates.

---

**B3. Quick Sort worst-case O(n²) trên production**

**(a) Tại sao**:
- Pivot = last element + input đã sorted → mỗi partition chỉ tách 1 phần tử (pivot là max)
- Recursion depth = n thay vì log n → O(n²) comparisons + StackOverflowError risk

**(b) 3 cách fix**:
1. **Random pivot**: chọn pivot ngẫu nhiên → worst case unlikely (probability rất thấp)
2. **Median-of-3**: chọn median của `a[lo], a[mid], a[hi]` → tránh worst case với sorted/reversed
3. **Introsort fallback**: theo dõi recursion depth, nếu > 2·log(n) → chuyển sang HeapSort (guaranteed O(n log n))

**(c) Phát hiện sớm**:
- Log recursion depth hoặc `comparisons/n` ratio
- Metric "sort duration p99 theo input pattern"
- Alert khi `comparisons > c·n·log(n)` (ví dụ c=2)
- Production crash log: `StackOverflowError` với stack trace dọc 1 nhánh Quick

---

### C. Thiết kế hệ thống (2 câu)

**C1. Leaderboard 10M user realtime**

**3 approaches**:

1. **Sort toàn bộ mỗi update**: O(n log n) = quá chậm cho 10M user × realtime
2. **Heap top-k**: duy trì min-heap size k, mỗi update O(log k) — tốt cho top-k display, nhưng "find rank của user X" cần scan → O(n)
3. **Bucket**: score range → buckets, update O(1), rank = sum bucket sizes + offset — O(range) memory, tốt cho cả rank query và top-k

**Chọn**: Bucket cho rank query + heap/array cho top-k display, hoặc **Redis ZSET** (skip list, O(log n) cả insert và rank).

**Data flow khi user update score**:
1. User score++ → update bucket counter (atomic increment)
2. Push event vào queue
3. Top-k recompute lazy khi đọc (debounce 100ms)
4. Rank query: `sum(buckets[0..score-1]) + offset_in_bucket` → O(range) hoặc O(log n) với Fenwick tree

---

**C2. Full-text/prefix search cho 50k product**

**Prefix `q=ipho`**:
- **Sorted array + binary search**: `lowerBound("ipho")` → iterate while `startsWith("ipho")` → O(log n + k)
- **Inverted index**: token "ipho" → posting list → O(1) lookup nhưng cần tokenization + prefix tree (trie)

**Full-text `q=phone case`**:
- **Sorted array**: KHÔNG support "2 từ cách nhau" → phải scan toàn bộ → O(n)
- **Inverted index**: AND/OR 2 posting lists ("phone" ∩ "case") → O(posting_list_size) → wins hoàn toàn

**Kết luận**:
- Prefix/range → sorted array đủ (đơn giản, cache-friendly)
- Full-text + ranking + typo → inverted index/Elasticsearch
- **Hybrid**: sorted array cho autocomplete prefix, inverted index cho full-text search

---

### D. Bài tổng hợp (1 câu)

**D1. Chẩn đoán + tối ưu API endpoint chậm (p99 800ms → 45ms)**

**(1) Profiling**:
- APM (Datadog/New Relic) → xem breakdown endpoint: sort time? serialization? DB query? network?
- Flame graph: CPU profile xem hàm nào hot
- Benchmark isolated component: sort 50k products bao nhiêu ms? (thường <10ms với TimSort)
- Log p50/p95/p99 cho từng step: deserialize → sort → search → serialize

**(2) Chọn chiến lược**:
- **Pre-sort price index** + binary search range (nếu read-heavy)
- Invalidate batch (debounce 500ms) thay vì mỗi write
- Keyword → inverted index hoặc DB FTS (Full-Text Search)
- Tách 2 query pattern: price range (sorted index) vs keyword (inverted index)

**(3) Đo lường trước/sau**:
- Dataset snapshot: 50k products (production-like distribution)
- Warmup JIT: 5 vòng chạy trước khi measure
- 1000 requests mỗi pattern (random, sorted, nearly-sorted)
- Metrics: p99 latency, CPU utilization, stale-read rate, cache hit rate
- Acceptance: p99 < 50ms, stale < 1%, CPU < 60%

---

## PART 10 — Hands-on Labs: Hints, Answers & Rubrics

### Lab 1 — "Fix the Search Bug" (LogIndex)

**Time estimate**: 45–60 phút

**Starter code hints**:
```java
public class SortedLogIndex implements LogIndex {
    private final ArrayList<LogEntry> entries = new ArrayList<>();

    @Override
    public void ingest(LogEntry entry) {
        // OPTION 1: Binary search để tìm vị trí chèn, rồi insert (O(n) shift)
        int pos = lowerBound(entry.timestamp());
        entries.add(pos, entry);
        
        // OPTION 2 (better cho batch): buffer 1000 entries, sort 1 lần, merge
    }

    @Override
    public List<LogEntry> range(Instant from, Instant to) {
        if (from.isAfter(to)) return List.of();
        int left = lowerBound(from);   // first >= from
        int right = upperBound(to);    // first > to
        return entries.subList(left, right);
    }

    private int lowerBound(Instant target) {
        int lo = 0, hi = entries.size();
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            if (entries.get(mid).timestamp().compareTo(target) < 0) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    private int upperBound(Instant target) {
        int lo = 0, hi = entries.size();
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            if (entries.get(mid).timestamp().compareTo(target) <= 0) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }
}
```

**Rubric chấm**:

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Functional** | Tất cả 8 test cases xanh | Thiếu edge case (empty, duplicate, from>to) |
| **Performance** | p99 < 10ms trên 1M entries | p99 > 50ms (do linear scan hoặc shift quá nhiều) |
| **Code quality** | Comment giải thích invariant, dùng `compareTo` đúng | Không comment, so sánh sai (dùng `==` cho Instant) |
| **Brute-force equivalence** | Pass test 10k random logs | Fail > 1% cases |

**Acceptance criteria**:
- ✅ Tất cả edge-case tests xanh
- ✅ Brute-force equivalence test xanh (10k random logs)
- ✅ Benchmark p99 < 10ms (kèm screenshot/log)
- ✅ Code có comment giải thích invariant của lower/upper bound

---

### Lab 2 — "Sort-Off Showdown"

**Time estimate**: 60–90 phút

**Starter code hints**:
```java
public class SortOff {
    public static int[] genRandom(int n, long seed) {
        Random rnd = new Random(seed);
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = rnd.nextInt(1_000_000);
        return a;
    }

    public static int[] genSorted(int n) {
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = i;
        return a;
    }

    public static int[] genReversed(int n) {
        int[] a = new int[n];
        for (int i = 0; i < n; i++) a[i] = n - 1 - i;
        return a;
    }

    public static int[] genNearlySorted(int n, double swapRatio, long seed) {
        int[] a = genSorted(n);
        Random rnd = new Random(seed);
        int swaps = (int)(n * swapRatio);
        for (int i = 0; i < swaps; i++) {
            int x = rnd.nextInt(n), y = rnd.nextInt(n);
            int t = a[x]; a[x] = a[y]; a[y] = t;
        }
        return a;
    }

    // Instrument comparisons: dùng static counter hoặc wrapper class
    static int comparisons;
    
    public static void mergeSort(int[] a) {
        comparisons = 0;
        mergeSort(a, 0, a.length - 1);
    }
    // ... (như Part 3.1)
}
```

**Phân tích root-cause (≥150 từ)**:

**TimSort thắng trên nearly-sorted** vì:
- Phát hiện natural runs (chuỗi tăng tự nhiên) → chỉ sort phần ngắn
- Galloping merge: khi 1 run chứa phần lớn data, nhân đôi bước nhảy để tìm boundary → giảm comparisons
- Số liệu: nearly-sorted n=1000, TimSort 96us vs Quick 589us (6×)

**Quick worst trên sorted** vì:
- Pivot = last element → luôn là max → partition lệch 1 phần tử
- Recursion depth = n thay vì log n → O(n²)
- Số liệu: sorted n=1000, Quick có thể stack overflow hoặc rất chậm

**Insertion best trên nearly-sorted** vì:
- Best case O(n): mỗi phần tử chỉ 1-2 so sánh (đã gần đúng vị trí)
- Cache locality tốt (access tuần tự)
- Số liệu: nearly-sorted n=1000, Insertion 162us vs Merge 784us (4.8×)

**Cải tiến cho Quick**:
- Random pivot: tránh worst case với probability rất cao
- Median-of-3: chọn median của first/middle/last → tránh sorted/reversed
- Dự đoán: sorted input sẽ chạy O(n log n) thay vì O(n²)

**Rubric chấm**:

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Bảng số liệu** | Đầy đủ 3 algo × 4 input × 3 n | Thiếu 1 combo |
| **Phân tích root-cause** | ≥150 từ, trích số liệu cụ thể | <100 từ hoặc không trích số liệu |
| **Đề xuất cải tiến** | Random pivot/median-of-3 + dự đoán ảnh hưởng | Không đề xuất hoặc đề xuất sai |
| **Correctness** | Kết quả trùng `Arrays.sort` (oracle) | Sai kết quả > 1% cases |

---

### Lab 3 — "Ranking Engine" (Leaderboard)

**Time estimate**: 60–90 phút

**Starter code hints**:
```java
public class LeaderboardService {
    record Player(String id, double score, Instant at, long seq) {}

    private final List<Player> players = new ArrayList<>();
    private long seqCounter = 0;

    private static final Comparator<Player> RANK_ORDER =
        Comparator.comparingDouble(Player::score).reversed()  // score DESC
                  .thenComparing(Player::at)                   // timestamp ASC
                  .thenComparingLong(Player::seq);             // insertion order ASC (stable fallback)

    public void submit(String id, double score, Instant at) {
        players.add(new Player(id, score, at, seqCounter++));
    }

    public List<Player> topK(int k) {
        // OPTION A: Sort toàn bộ, slice [0, k) — O(n log n)
        List<Player> sorted = new ArrayList<>(players);
        sorted.sort(RANK_ORDER);
        return sorted.subList(0, Math.min(k, sorted.size()));

        // OPTION B: PriorityQueue min-heap size k — O(n log k)
        // PriorityQueue<Player> pq = new PriorityQueue<>(RANK_ORDER.reversed());
        // for (Player p : players) {
        //     pq.offer(p);
        //     if (pq.size() > k) pq.poll();
        // }
        // return new ArrayList<>(pq); // reverse để được DESC order
    }

    public int rank(String playerId) {
        List<Player> sorted = new ArrayList<>(players);
        sorted.sort(RANK_ORDER);
        for (int i = 0; i < sorted.size(); i++) {
            if (sorted.get(i).id().equals(playerId)) return i + 1; // 1-based
        }
        return -1; // not found
    }
}
```

**Test cases bắt buộc**:
```java
@Test
void twoPlayers_sameScore_differentTimestamp() {
    service.submit("A", 100, Instant.parse("2024-01-01T00:00:00Z"));
    service.submit("B", 100, Instant.parse("2024-01-01T00:00:01Z"));
    assertEquals(1, service.rank("A")); // A nhận điểm sớm hơn → đứng trên
    assertEquals(2, service.rank("B"));
}

@Test
void twoPlayers_sameScore_sameTimestamp_stableOrder() {
    Instant t = Instant.now();
    service.submit("A", 100, t);
    service.submit("B", 100, t);
    assertEquals(1, service.rank("A")); // insertion order giữ nguyên
    assertEquals(2, service.rank("B"));
}

@Test
void topK_priorityQueue_vs_sort_sameResult() {
    // so sánh 2 cách cho cùng kết quả
}
```

**Rubric chấm**:

| Tiêu chí | Đạt | Không đạt |
|----------|-----|-----------|
| **Comparator đúng business rule** | Score DESC, timestamp ASC, seq ASC | Sai thứ tự hoặc thiếu tie-break |
| **Không dùng float subtraction** | Dùng `Double.compare` hoặc `Comparator.comparingDouble` | Dùng `a.score - b.score` (overflow/precision) |
| **2 cách top-K giống nhau** | PriorityQueue vs sort cho cùng kết quả | Kết quả khác nhau > 1% |
| **Comment trade-off** | Giải thích O(n log k) vs O(n log n) + khi nào chọn | Không comment hoặc giải thích sai |

---

## Self-Check Questions (trong bài)

### Part 3.1 — SortingShowcase

**Q: Tại sao Bubble Sort không chạy ở n=10000?**

A: O(n²) → 100M comparisons → quá chậm (hàng giây), trong khi Merge/Quick chỉ ~1-4ms.

**Q: Tại sao Insertion nearly-sorted nhanh hơn Quick?**

A: Insertion best case O(n) khi gần sorted (mỗi phần tử 1-2 so sánh), Quick vẫn O(n log n) dù nearly-sorted (không có adaptive mechanism).

---

### Part 3.2 — BinarySearchLab

**Q: Tại sao `lowerBound` dùng `<` còn `upperBound` dùng `<=`?**

A: 
- `lowerBound`: tìm first `>= target` → loại `a[mid] < target` bằng `lo = mid+1`
- `upperBound`: tìm first `> target` → loại `a[mid] <= target` bằng `lo = mid+1`
- Slice `[lowerBound, upperBound)` bao trọn tất cả duplicates

**Q: Overflow demo — tại sao `lo=2, hi=MAX_VALUE` tràn?**

A: `lo+hi = 2 + 2147483647 = 2147483649` > MAX_VALUE (2147483647) → tràn thành số âm → `/2` sai.

---

### Part 8 — Failure Scenarios

**Q: Comparator violate transitivity — tại sao nguy hiểm?**

A: Sort trả kết quả không xác định, KHÔNG throw exception (hoặc thỉnh thoảng TimSort throw). Program vẫn chạy — sai lặng lẽ. Phát hiện bằng property-based test.

**Q: Binary search trên mảng chưa sort — bug im lặng?**

A: O(log n) "nhanh" tạo cảm giác đúng; kết quả sai hoàn toàn nhưng program vẫn chạy. Fix: assert `isSorted(data)` trước search (chỉ trong test/dev), hoặc bọc trong type `SortedArray<T>`.

---

## Time Estimates Summary

| Lab | Estimated Time | Difficulty |
|-----|---------------|------------|
| Lab 1 (LogIndex) | 45–60 phút | Medium |
| Lab 2 (Sort-Off) | 60–90 phút | Medium-Hard |
| Lab 3 (Leaderboard) | 60–90 phút | Medium-Hard |
| **Total** | **3–4 giờ** | — |

**Notes**:
- Lab 1: focus vào correct binary search + edge cases
- Lab 2: focus vào benchmark methodology + root-cause analysis
- Lab 3: focus vào multi-key comparator + stability

---

## Quick Reference: Algorithm Selection Guide

```
n < 50                          → Insertion Sort
Cần stable + memory OK          → Merge / TimSort (Arrays.sort)
Memory tight + cần worst-case   → Heap Sort
Tìm kiếm range/prefix           → sorted array + binary search
Tìm exact, không cần thứ tự     → HashMap
Input gần sorted (thường)       → TimSort / Insertion
General purpose production      → Arrays.sort / std::sort
```

---

*Answer key generated for Lesson 3: Sorting and Searching Algorithms*
*Stage 1 · Module: Computer Science Fundamentals*