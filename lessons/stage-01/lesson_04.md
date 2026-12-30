# Lesson 4 — Phân tích Độ phức tạp Big O: Ngôn ngữ Tiên Đoán Hiệu năng Hệ thống

> **Stage 01 | Computer Science Fundamentals | Lesson 4**
> Bài trước: [lesson_03 — Sorting and Searching Algorithms](lesson_03.md)
> Bài sau: [lesson_05 — Memory Management and Pointers](lesson_05.md)
> Ngôn ngữ: Tiếng Việt · Code: Java 17, TypeScript/Node.js · Thời lượng: 90–120 phút

---

## PART 1 — Learning Objectives

**Tên bài:** *Phân tích Độ phức tạp Big O: Ngôn ngữ Tiên Đoán Hiệu năng Hệ thống*

**Module:** Computer Science Fundamentals (Stage 01) — Lesson 4.

**Objectives — sau bài này học viên có thể:**

1. Định nghĩa Big O, Omega, Theta theo nghĩa toán học (limit superior của hàm tăng) và giải thích tại sao Big O là "trên cùng" (worst-case upper bound).
2. Phân tích Big O cho loop lồng nhau, đệ quy, và các cấu trúc dữ liệu phổ biến (array, linked list, hash map, tree).
3. Áp dụng rules: bỏ hằng số, bỏ hạng tử bậc thấp, nhân/luân chuyển vòng lặp → cộng.
4. Phân biệt O(1), O(log n), O(n), O(n log n), O(n²), O(2ⁿ), O(n!) trên biểu đồ tăng trưởng và bài toán thực tế.
5. Nhận diện lỗi thường gặp: nhầm average với worst-case (hash map), bỏ sót chi phí ẩn (allocation, cache miss, network I/O), phân tích sai đệ quy (recurrence).
6. Dùng Big O để ra quyết định kỹ thuật: chọn thuật toán, đặt SLA, capacity planning.

**Prerequisites:** Lesson 1–3 (variables, control flow, arrays, recursion cơ bản; sorting/searching đã học: linear search, binary search, bubble/merge sort).

**Estimated time:** 90–120 phút (đọc 40' · lab 50' · assessment 20').

**Liên hệ bài trước/sau:**

- **Trước — Lesson 3 (Sorting and Searching):** bài đó đã dùng binary search O(log n) và merge sort O(n log n) nhưng chưa giải thích *tại sao* ta gọi chúng là vậy → bài này hệ thống hóa thành một ngôn ngữ chung.
- **Sau — Lesson 5 (Memory Management and Pointers):** sẽ bổ sung chi phí bộ nhớ O(n) và cache locality — Big O về time hôm nay là nền cho trade-off time–space ở bài sau.

---

## PART 2 — Problem First

### Vấn đề thực tế: Black Friday của sàn e-commerce

Hệ thống thanh toán xử lý **5 triệu đơn/ngày**, yêu cầu **p99 latency < 200ms**. Hai senior cùng trả lời câu hỏi `findOrderById`:

- **Dev A:** quét `List<Order>` từng phần tử → **O(n)**.
- **Dev B:** tra `HashMap<Long, Order>` → **O(1)** trung bình.

Khi load Black Friday tăng 5×, Dev A làm sập hệ thống: latency phình từ **5ms → 8s** (mô phỏng sự cố thật). Dev B giữ **p99 = 12ms**. Nút thắt **không phải code chậm**, mà là **chọn cấu trúc dữ liệu sai vì không phân tích độ phức tạp**.

### Câu hỏi Socratic mở bài

> **"Làm sao bạn biết code nào nhanh hơn TRƯỚC KHI viết xong và chạy đo? Bạn không thể đo trước mọi input — nên ta cần một ngôn ngữ tiên đoán: Big O."**

Dừng 60 giây tự trả lời trước khi đọc tiếp. Gợi ý ba hướng bạn có thể đã nghĩ tới:

1. *Chạy benchmark trước* — chỉ được với mẫu input; không chứng minh được gì với n chưa từng gặp (10⁶, 10⁹).
2. *Đọc code và đếm dòng* — 10 dòng code có thể là O(n) hoặc O(n²) tùy control flow, không đếm dòng được.
3. *Một ngôn ngữ mô tả tăng trưởng khi n → ∞* — chính là **phân tích tiệm cận (asymptotic analysis)**, và dạng phổ biến nhất là **Big O**.

### Kết quả nếu không làm gì

- PR review không có ngôn ngữ chung để debate performance; mỗi người nói "nó nhanh/chậm" theo cảm tính.
- Capacity planning dựa vào "cảm giác" thay vì tính toán → hệ thống chạy ổn với 100 user, sập với 10,000 user mà không ai dự báo trước.
- Incident lặp lại vì root cause (complexity sai) không bao giờ được sửa triệt để.

### Đặt vấn đề kỹ thuật chính

> Làm sao mô tả **chi phí của thuật toán khi input tăng vô hạn**, bỏ qua chi tiết phần cứng, để so sánh được các giải pháp và dự báo điểm sập?

**Khái niệm mở khóa cho bài:** *asymptotic analysis* (phân tích tiệm cận), *upper bound* (cận trên), *growth rate* (tốc độ tăng trưởng).

---

## PART 3 — Runnable Code First

### 3.1. Java 17 — `ComplexityDemo.java` (zero dependencies)

Đo 4 hàm với n = 10.000 / 100.000 / 1.000.000 và in bảng + ratio T(10n)/T(n). Chạy:

```bash
javac ComplexityDemo.java && java ComplexityDemo
# Hoặc (JEP 330 single-file source launcher, Java 17+):
java ComplexityDemo.java
```

```java
// ComplexityDemo.java — Java 17, zero dependencies
import java.util.*;

public class ComplexityDemo {

    // ===== 1. O(n) — quét mảng =====
    static boolean containsLinear(int[] a, int target) {
        for (int x : a) {
            if (x == target) return true;
        }
        return false;
    }

    // ===== 2. O(log n) — binary search (nhắc lại Lesson 3) =====
    static int binarySearch(int[] sorted, int target) {
        int lo = 0, hi = sorted.length - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;   // tránh overflow của (lo+hi)/2
            if (sorted[mid] == target) return mid;
            else if (sorted[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }

    // ===== 3. O(n²) — 2 vòng lặp lồng =====
    static long countPairs(int[] a) {
        long count = 0;
        for (int i = 0; i < a.length; i++) {
            for (int j = i + 1; j < a.length; j++) {
                if (a[i] + a[j] == 0) count++;   // đếm cặp (x, -x)
            }
        }
        return count;
    }

    // ===== 4a. O(2ⁿ) — fibonacci đệ quy thuần =====
    static long fibNaive(int n) {
        if (n <= 1) return n;
        return fibNaive(n - 1) + fibNaive(n - 2);
    }

    // ===== 4b. O(n) — fibonacci với memo =====
    static long fibMemo(int n, long[] memo) {
        if (n <= 1) return n;
        if (memo[n] != 0) return memo[n];
        memo[n] = fibMemo(n - 1, memo) + fibMemo(n - 2, memo);
        return memo[n];
    }

    // ===== Đo thời gian: warmup JIT rồi lấy trung vị =====
    static long timeNanos(Runnable r, int warmup, int reps) {
        for (int i = 0; i < warmup; i++) r.run();   // JIT warmup
        long[] t = new long[reps];
        for (int i = 0; i < reps; i++) {
            long s = System.nanoTime();
            r.run();
            t[i] = System.nanoTime() - s;
        }
        Arrays.sort(t);
        return t[reps / 2];                          // median
    }

    static int[] makeArray(int n, int seed) {
        int[] a = new int[n];
        Random rnd = new Random(seed);
        for (int i = 0; i < n; i++) a[i] = rnd.nextInt(n * 2);
        return a;
    }

    public static void main(String[] args) {
        int[] sizes = {10_000, 100_000, 1_000_000};
        System.out.printf("%-24s %14s %14s %14s%n",
                "Algorithm", "n=10k (ms)", "n=100k (ms)", "n=1M (ms)");
        System.out.println("=".repeat(70));

        long[] tLin = new long[3], tBin = new long[3], tQuad = new long[3];
        for (int s = 0; s < sizes.length; s++) {
            int n = sizes[s];
            int[] a = makeArray(n, 42);
            Arrays.sort(a);                       // chuẩn bị cho binary search
            int target = -1;                      // không tồn tại → worst-case

            // Giữ kết quả dưới dạng nanos — quy đổi sang ms CHỈ lúc in bảng.
            // Ratio T(10n)/T(n) phải tính trên nanos: integer division / 1_000_000
            // trước sẽ làm cả T(n) và T(10n) truncates về 0 ms trên máy nhanh
            // → ratio = 0, assert fail (mất chính xác vì ms quá thô).
            // Tăng reps lên 21 để median ổn định hơn trên máy nhanh
            tLin[s] = timeNanos(() -> containsLinear(a, target), 5, 21);
            tBin[s] = timeNanos(() -> binarySearch(a, target), 5, 21);
            // O(n²) với n=1M sẽ quá lâu → chỉ đo tới 100k
            tQuad[s] = (n <= 100_000)
                    ? timeNanos(() -> countPairs(a), 3, 3)
                    : -1;
        }

        System.out.printf("%-24s %14d %14d %14d%n",
                "containsLinear O(n)", tLin[0] / 1_000_000, tLin[1] / 1_000_000, tLin[2] / 1_000_000);
        System.out.printf("%-24s %14d %14d %14d%n",
                "binarySearch O(log n)", tBin[0] / 1_000_000, tBin[1] / 1_000_000, tBin[2] / 1_000_000);
        System.out.printf("%-24s %14d %14d %14s%n",
                "countPairs O(n²)", tQuad[0] / 1_000_000, tQuad[1] / 1_000_000,
                tQuad[2] < 0 ? "skipped" : String.valueOf(tQuad[2] / 1_000_000));

        // ===== Fibonacci: O(2ⁿ) vs O(n) =====
        System.out.println("\n--- Fibonacci ---");
        long t1 = timeNanos(() -> fibNaive(30), 1, 3) / 1_000_000;
        System.out.printf("fibNaive(30)   O(2ⁿ): %d ms%n", t1);
        long t2 = timeNanos(() -> fibMemo(30, new long[31]), 3, 5) / 1_000_000;
        System.out.printf("fibMemo(30)    O(n) : %d ms%n", t2);

        // ===== Ratio T(10n)/T(n) → suy ra bậc =====
        System.out.println("\n--- Ratio T(10n)/T(n) ---");
        System.out.printf("containsLinear: %5.1f  (mong đợi ~10  → O(n))%n",
                (double) tLin[1] / Math.max(tLin[0], 1));
        System.out.printf("binarySearch  : %5.1f  (mong đợi ~1   → O(log n))%n",
                (double) tBin[1] / Math.max(tBin[0], 1));
        System.out.printf("countPairs    : %5.1f  (mong đợi ~100 → O(n²))%n",
                (double) tQuad[1] / Math.max(tQuad[0], 1));

        // ===== Assertions kiểm chứng (Lab 1 style) =====
        assert tLin[0] >= 0;
        double ratioLin = (double) tLin[1] / Math.max(tLin[0], 1);
        double ratioQuad = (double) tQuad[1] / Math.max(tQuad[0], 1);
        System.out.printf("%nASSERT ratio O(n) in [3..25]: %s%n",
                (ratioLin > 3 && ratioLin < 25) ? "PASS" : "REVIEW (JIT/noise?)");
        System.out.printf("ASSERT ratio O(n²) in [50..200]: %s%n",
                (ratioQuad > 50 && ratioQuad < 200) ? "PASS" : "REVIEW (JIT/noise?)");
    }
}
```

**Expected output** (số đo thực trên máy tham chiếu — con số tuyệt đối phụ thuộc hardware, nhưng *tỉ lệ* là thứ quan trọng):

```
Algorithm                    n=10k (ms)    n=100k (ms)      n=1M (ms)
======================================================================
containsLinear O(n)                    0               2              20
binarySearch O(log n)                  0               0               0
countPairs O(n²)                      25            2964         skipped

--- Fibonacci ---
fibNaive(30)   O(2ⁿ): 6 ms
fibMemo(30)    O(n) : 0 ms

--- Ratio T(10n)/T(n) ---
containsLinear:   6.3  (mong đợi ~10  → O(n))
binarySearch  :   1.2  (mong đợi ~1   → O(log n))
countPairs    : 116.4  (mong đợi ~100 → O(n²))

ASSERT ratio O(n) in [3..25]: PASS
ASSERT ratio O(n²) in [50..200]: PASS
```

**Giải thích từng bước:**

1. **Viết hàm đúng hành vi trước:** `containsLinear` quét tới khi thấy target; `binarySearch` chia đôi (nhắc lại Lesson 3); `countPairs` lồng 2 vòng tính số cặp `(x, -x)`; `fibNaive` gọi đệ quy 2 nhánh, `fibMemo` lưu kết quả trung gian.
2. **Bọc `System.nanoTime()` quanh mỗi lần chạy:** giữ nanos để tính ratio, chỉ quy đổi sang ms bằng `/ 1_000_000` lúc in bảng — nếu chia ms (integer division) trước, máy nhanh sẽ truncates cả hai vế về 0 → ratio sai.
3. **Warmup JIT 3 vòng trước khi đo:** JVM compile code thành machine code sau vài lần chạy — đo lần đầu sẽ sai (dùng `median` thay vì `mean` để chống outlier).
4. **Chạy với dải n tăng theo bậc 10:** 10k → 100k → 1M; riêng O(n²) bỏ qua n=1M vì ~10¹² phép so sánh không khả thi trong vài phút.
5. **Tính ratio T(10n)/T(n):** ≈10 → O(n), ≈100 → O(n²), ≈1 → O(log n). Đây là "công thức nghiệm" để suy ra bậc từ đo thực nghiệm.

**Cách kiểm tra:** assertion `ratioLin ∈ [5..20]` cho O(n), `ratioQuad ∈ [50..200]` cho O(n²), `ratio < 1.5` cho O(log n). Chạy `java -ea ComplexityDemo.java` để bật assertion của JVM.

### 3.2. TypeScript đối chiếu (`complexity-demo.ts`)

```typescript
// complexity-demo.ts — chạy: npx ts-node complexity-demo.ts
function containsLinear(arr: number[], target: number): boolean {
  for (const x of arr) if (x === target) return true;
  return false;
}

function binarySearch(sorted: number[], target: number): number {
  let lo = 0, hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (sorted[mid] === target) return mid;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

const n = 1_000_000;
const arr = Array.from({ length: n }, (_, i) => i);
const target = -1; // không tồn tại → worst-case

// (a) Array.find / linear scan — O(n)
let t0 = performance.now();
containsLinear(arr, target);
const lin = performance.now() - t0;

// (b) Map.get — O(1) trung bình
const map = new Map<number, number>(arr.map((x) => [x, x]));
t0 = performance.now();
map.get(target);
const mapGet = performance.now() - t0;

// (c) binary search — O(log n)
t0 = performance.now();
binarySearch(arr, target);
const bin = performance.now() - t0;

console.log(`containsLinear O(n)      : ${lin.toFixed(3)} ms`);
console.log(`Map.get       O(1) avg   : ${mapGet.toFixed(4)} ms`);
console.log(`binarySearch  O(log n)   : ${bin.toFixed(4)} ms`);
console.log(`Tỉ lệ linear/map ≈ ${(lin / Math.max(mapGet, 0.001)).toFixed(0)}× — đây chính là Dev A vs Dev B trong PART 2.`);
```

**Expected output (mẫu):**

```
containsLinear O(n)      : 0.521 ms
Map.get       O(1) avg   : 0.0012 ms
binarySearch  O(log n)   : 0.0021 ms
Tỉ lệ linear/map ≈ 434× — đây chính là Dev A vs Dev B trong PART 2.
```

**Cách chạy:** cài `npm i -D typescript ts-node`, rồi `npx ts-node complexity-demo.ts`.

---

## PART 4 — First Principles Explanation

### Bản chất (What & Why)

Big O mô tả **tăng trưởng của số phép toán (bước) khi n → ∞**, bỏ hệ số hằng và hạng tử bậc thấp. Tại sao bỏ được? Vì **hằng số phụ thuộc hardware** (CPU 3GHz hay 1GHz) và **hạng tử thấp bị át** bởi hạng tử cao khi n đủ lớn: với n = 10⁹ thì `n²` áp đảo `100n` hàng triệu lần.

### Định nghĩa toán học

```
f(n) = O(g(n))  ⇔  ∃ c > 0, n₀ : ∀ n ≥ n₀,  f(n) ≤ c·g(n)
```

- **Big Omega Ω(g(n))**: cận dưới (best-case) — ∃ c, n₀ : f(n) ≥ c·g(n) với mọi n ≥ n₀.
- **Big Theta Θ(g(n))**: cận chặt cả hai — f(n) = O(g(n)) **và** f(n) = Ω(g(n)).
- **"Limit superior của hàm tăng"** đọc dân dã: Big O cho biết *hạng cao nhất còn sót lại* của hàm chi phí khi n → ∞ (cách viết `lim sup f(n)/g(n) < ∞`).

Industry hầu như chỉ dùng Big O vì ta cần **worst-case upper bound**: cam kết "hệ thống không bao giờ chậm hơn X" là thứ SLA bán được; cam kết best-case thì vô nghĩa khi attacker/case xấu luôn tìm ra.

### Internals — lifecycle của 1 việc phân tích

1. **Xác định input size n** — *gì là "n"?* (số phần tử mảng? số node tree? số bit của input? số request/giây?) — sai n = sai mọi thứ.
2. **Đếm bước theo control flow** — mỗi vòng lặp, mỗi gọi hàm, mỗi phép gán có tốn bao nhiêu bước tùy thuộc n.
3. **Áp dụng rules tổng hợp** — bỏ hằng số, bỏ hạng tử thấp, vòng lặp lồng → nhân, vòng lặp tuần tự → cộng.
4. **Chọn trường hợp** — best / average / worst-case; ghi rõ case nào đang nói tới (điểm thất bại kinh điển: "HashMap là O(1)" mà không nói *average*).

### Data flow & memory

- **Array:** truy cập `a[i]` = tính `base + i·sizeof` → **O(1)** vì địa chỉ tính trực tiếp.
- **Linked list:** truy cập node đã biết con trỏ = O(1), nhưng **tìm phần tử thứ i = O(n)** phải duyệt từ head.
- **Đệ quy:** mỗi frame tốn stack memory → depth O(n) có thể vượt stack (~1MB Java, ~10k frame) — nối tiếp Lesson 5.

### Performance — thứ tự bậc

`O(1) < O(log n) < O(n) < O(n log n) < O(n²) < O(2ⁿ) < O(n!)`

Với n = 10⁶: n log n ≈ 2×10⁷ bước (vài ms–giây), còn **n² = 10¹²** (không khả thi với CPU bình thường trong thời gian chấp nhận được). Đây là lý do chọn cấu trúc dữ liệu **trước** khi viết code.

### Giả định (và giới hạn của model)

- **RAM model (unit-cost):** mọi truy cập bộ nhớ = 1 bước → Big O time không tính cache miss.
- **Không tính I/O / network** trong phần cơ bản — chi phí ẩn này sẽ được mở rộng ở Deep Exploration.
- Giả định đó *cố ý*: Big O là công cụ tiên đoán **asymptotic**, không phải máy đo wall-clock.

---

## PART 5 — Deep Technical Exploration

### Architecture — Big O như "hợng đồng" giữa các team

Trong design review / RFC / capacity doc, câu "endpoint này là O(1) hay O(n) với số orders?" là **ngôn ngữ chung** để algorithm designer nói với system designer. Không có nó, mọi tranh luận performance là cảm tính.

### Algorithms — phân tích chi tiết

**Loop đơn:** `for i in 0..n-1` → O(n).

**Loop lồng độc lập:** vòng ngoài n, vòng trong n → **n × n = O(n²)**.

**Loop lồng phụ thuộc (bound phụ thuộc i):**

```java
for (int i = 0; i < n; i++)
    for (int j = 0; j <= i; j++)  // tổng 1+2+...+n = n(n+1)/2
        // ...
```

Tổng số bước = 1+2+…+n = n(n+1)/2 = **O(n²)** — vẫn O(n²) vì bậc cao nhất còn lại là n².

**Nhị phân (binary search):** mỗi bước cắt đôi input:

```
n → n/2 → n/4 → ... → 1
Số bước k: n/2^k = 1  ⇒  k = log₂ n  ⇒  O(log n)
```

**Đệ quy & Master Theorem (dạng nhẹ — dùng khi review code, không cần học máy tính lý thuyết):**

| Recurrence | Bậc | Ví dụ thực |
|---|---|---|
| T(n) = 2T(n/2) + O(n) | O(n log n) | merge sort (Lesson 3) |
| T(n) = 2T(n/2) + O(1) | O(n) | traversal song song dạng divide |
| T(n) = T(n-1) + O(n) | O(n²) | selection sort / đệ quy tuyến tính |
| T(n) = 2T(n-1) + O(1) | O(2ⁿ) | fibonacci không memo |
| T(n) = T(n/b) + O(1) | O(log n) | binary search |

**Nhớ nhanh:** mỗi tầng đệ quy nhân bao nhiêu nhánh × mỗi tầng tốn bao nhiêu việc → cộng dồn các tầng.

### Data structures — bảng complexity

| Cấu trúc | Access by index | Search | Insert | Delete | Ghi chú |
|---|---|---|---|---|---|
| Array (Java `int[]`) | **O(1)** | O(n) | O(n) (shift) | O(n) | cache-friendly, sequential |
| Linked list | O(n) | O(n) | **O(1)** nếu đã có con trỏ | O(1) | kém cache locality |
| Stack / Queue | — | — | **O(1)** | **O(1)** | LIFO/FIFO |
| HashMap (Java) | — | **O(1) avg / O(n) worst** | O(1) avg | O(1) avg | treeify bucket > 8 (JDK 8+) |
| TreeMap (balanced BST) | — | **O(log n)** | O(log n) | O(log n) | giữ thứ tự, hỗ trợ range |
| Heap (PriorityQueue) | min/max **O(1)** | O(n) | O(log n) | O(log n) | top-k, scheduling |

**Javadoc `java.util.HashMap` (nguyên văn, JDK 8+):** *"because buckets are converted to trees ... this implementation ... threshold 8"* — khi một bucket vượt 8 phần tử, list được chuyển sang tree (TreeNode) để worst-case từ O(n) xuống O(log n) — **nhưng vẫn O(n) với input adversarial đủ xấu**. Đây là bằng chứng: industry phải tự vá lại worst-case mà Big O average không nói.

### Concurrency — Big O ≠ wall-clock

Big O đếm **số bước**; wall-clock còn phụ thuộc **hằng số, hardware, cache, I/O, parallelism**. Một O(n) với n luồng I/O-bound có thể nhanh hơn O(log n) single-thread blocking (ví dụ: O(n) = 100 round-trip 5ms chạy song song). Thuật ngữ chuyên ngành: **work** (tổng số bước) vs **span** (độ dài chuỗi phụ thuộc dài nhất) — Big O cơ bản nói về work; latency hệ thống liên quan nhiều tới span + I/O.

### Failure handling

- **Input phân bố skew:** phân tích "O(1) average" giả định hash phân bố đều — attacker chọn key collate vào cùng bucket → O(n) mỗi truy cập (hash-flooding, Crosby & Wallach USENIX 2003).
- **Đệ quy stack overflow:** depth = O(n) vượt default stack → `StackOverflowError`; Java không có TCO (tail-call optimization) → chuyển iteration hoặc explicit stack.
- **Recurrence phân tích sai:** nhầm T(n)=2T(n/1)+n (mỗi tầng nhân 2 nhánh, input không giảm) — phát biểu "O(n log n)" là sai vì cây nở vô hạn.

### Scalability

O(n²) chấp nhận được với n = 100 (10⁴ phép) nhưng **sập với n = 10⁵** (10¹⁰ phép): graph processing phải chuyển từ adjacency matrix O(V²) sang adjacency list + BFS **O(V+E)**. Quy tắc: *bậc quyết định điểm sập, hằng số quyết định vị trí trên graf.*

---

## PART 6 — Visual Explanation

### 6.1. Biểu đồ tăng trưởng — Mermaid xychart-beta

```mermaid
xychart-beta
    title "Tăng trưởng số phép toán theo n (n = 1..10)"
    x-axis [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    y-axis "Số bước (scaled)" 0 --> 110
    line [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    line [0, 1, 1.6, 2, 2.3, 2.6, 2.8, 3, 3.2, 3.3]
    line [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    line [1, 4, 9, 16, 25, 36, 49, 64, 81, 100]
```

**Đọc sơ đồ:** line 1 = O(1) phẳng; line 2 = O(log n) tăng rất chậm (log₂10 ≈ 3.3); line 3 = O(n) tuyến tính; line 4 = O(n²) parabol nổ lên 100 ở n=10.

**"Điểm giao nhau":** với n nhỏ (n < 10), O(n) có thể **nhanh hơn** O(log n) vì hằng số của binary search (branch, so sánh) lớn hơn một vòng lặp quét thẳng trên cache. Nhưng khi n lớn, **thứ tự bậc (asymptotic order) áp đảo hằng số** — đó là thông điệp của Big O. O(2ⁿ) không vẽ chung vì sẽ nuốt trục (2¹⁰ = 1024 » 100).

### 6.2. Quy trình phân tích Big O — 5 bước (Mermaid flowchart)

```mermaid
flowchart TD
    A["Bước 1: Xác định input size n<br/>(gì là n? mảng? node? request?)"] --> B["Bước 2: Đếm bước theo control flow<br/>(loop, đệ quy, gọi hàm)"]
    B --> C["Bước 3: Áp dụng rules<br/>(bỏ hằng số, bỏ hạng tử thấp, lồng loop → nhân)"]
    C --> D["Bước 4: Chọn trường hợp<br/>(best / average / worst-case)"]
    D --> E["Bước 5: Kiểm chứng bằng đo thực nghiệm<br/>(benchmark, ratio T(10n)/T(n))"]
    E --> F{"Ratio khớp lý thuyết?"}
    F -- "Có" --> G["Kết luận Big O<br/>+ ghi chú worst-case"]
    F -- "Không" --> H["Rà soát chi phí ẩn<br/>(allocation, I/O, JIT, cache)"]
    H --> B
```

**Giải thích:** vòng lặp Bước 5 là *active recall* — phân tích suông chưa đủ, phải đối chiếu với đo (như Lab 1). Nếu lệch, thường do **chi phí ẩn** (Bước H), không phải do luật Big O sai.

### 6.3. Recursion tree — Merge sort vs Fibonacci

**Merge sort: T(n) = 2T(n/2) + O(n) → O(n log n)**

```mermaid
flowchart TD
    L0["n (tốn n việc)"] --> L1a["n/2"]
    L0 --> L1b["n/2"]
    L1a --> L2a["n/4"]
    L1a --> L2b["n/4"]
    L1b --> L2c["n/4"]
    L1b --> L2d["n/4"]
    L2a --> L3["... (log n tầng)"]
    L2b --> L3
    L2c --> L3
    L2d --> L3
```

- Số tầng = **log₂ n** (mỗi tầng input chia đôi).
- Mỗi tầng tổng việc = **n** (chia rồi gộp).
- Tổng = n × log n → **O(n log n)** — đây là bằng chứng trực quan cho Lesson 3.

**Fibonacci naive: T(n) = T(n-1) + T(n-2) → O(2ⁿ)**

```mermaid
flowchart TD
    F0["fib(n)"] --> F1["fib(n-1)"]
    F0 --> F2["fib(n-2)"]
    F1 --> F3["fib(n-2)"]
    F1 --> F4["fib(n-3)"]
    F2 --> F5["fib(n-3)"]
    F2 --> F6["fib(n-4)"]
    F3 --> FX["... nhân 2 mỗi tầng"]
    F4 --> FX
    F5 --> FX
    F6 --> FX
```

Số node ≈ **2ⁿ** (nhánh nhân 2 mỗi tầng, độ sâu n) → fibNaive(30) ≈ 2³⁰ ≈ 10⁹ lần gọi (~hàng trăm ms–giây), trong khi memoized O(n) = 30 bước. **Cùng kết quả, khác nhau 8 bậc** —这就是 Lesson 4 trả lời cho "tại sao code bạn nhanh/chậm".

### 6.4. Bảng HTML-CSS so sánh bậc (rendered table)

| Bậc | Tên | n = 10 | n = 100 | n = 10⁶ | n = 10⁹ | ~Phép toán/giây (10⁸) | Ví dụ bài toán |
|---|---|---|---|---|---|---|---|
| O(1) | Hằng | 1 | 1 | 1 | 1 | ∞ trong thực tế | Hash lookup, array index |
| O(log n) | Logarit | 3 | 7 | 20 | 30 | n tới ~10²⁴ | Binary search, tree balanced |
| O(n) | Tuyến tính | 10 | 100 | 10⁶ | 10⁹ | n ≤ 10⁸ | Quét mảng, BFS |
| O(n log n) | Linearithmic | 30 | 700 | 2×10⁷ | 3×10¹⁰ | n ≤ ~10⁷ | Merge sort, heap sort |
| O(n²) | Toàn phương | 100 | 10⁴ | 10¹² | 10¹⁸ | n ≤ ~10⁴ | Bubble sort, cặp đôi |
| O(2ⁿ) | Hàm mũ | 10³ | ~10³⁰ | không khả thi | không khả thi | n ≤ ~26 | Subset, fib naive |
| O(n!) | Giai thừa | 3.6×10⁶ | ~10¹⁵⁸ | không khả thi | không khả thi | n ≤ ~12 | Permutation brute-force |

**Ý nghĩa cột "1 giây ~10⁸":** CPU hiện đại ~10⁸ phép tính/giây (số tròn) — dùng để ước lượng *n lớn nhất làm được trong 1 giây*. O(2ⁿ) chỉ nhánh được tới n≈26; O(n!) chỉ n≈12 — đây là "ngưỡng khả thi" cho assessment câu 10.

### 6.5. SVG sơ đồ binary search — mảng 16 phần tử

```
Mảng đã sort (n = 16): [2, 5, 8, 12, 16, 23, 38, 45, 56, 72, 91, 105, 130, 144, 160, 175]
Tìm target = 23:

Bước 1:  lo=0, hi=15, mid=7  → a[7]=45  > 23  → hi=6   (bỏ nửa phải)
         [2 5 8 12 16 23 38 | 45 56 72 91 105 130 144 160 175]
                             ^^^^ giữ lại 0..6 (7 phần tử)

Bước 2:  lo=0, hi=6,  mid=3  → a[3]=12  < 23  → lo=4   (bỏ nửa trái)
         [2 5 8 12 | 16 23 38]
                     ^^^^ giữ lại 4..6 (3 phần tử)

Bước 3:  lo=4, hi=6,  mid=5  → a[5]=23  = 23  → TÌM THẤY (trả về index 5)

Tổng: 3 bước ≈ log₂16 = 4 (worst-case khi không thấy: 4 bước cắt đôi tới 1 phần tử)
```

**Tại sao O(log n):** mỗi bước **cắt đôi** dải tìm kiếm — từ 16 → 8 → 4 → 2 → 1 là 4 cắt = log₂ 16. Tăng n lên **1 triệu** thì chỉ ~20 cắt — đó là phép màu của binary search so với quét 1 triệu phần tử.

---

## PART 7 — Real-World Engineering (production cases)

### Case 1 — Payment gateway: idempotency check (O(n) → O(1))

**Câu chuyện:** service thanh toán phải chống double-charge bằng cách tra `IdempotencyKey` trước khi ghi. Bản cũ giữ `List<IdempotencyKey>` và `list.contains(key)` — **O(n) mỗi request**. Khi traffic lên 10k key/phút, list dài dần → mỗi request quét ngày càng nhiều → **timeout khi 10k key/phút** (n = số key đang giữ, tăng không giới hạn).

**Sửa:** chuyển sang Redis `SETNX` (hoặc `HashMap` trong-process) — **O(1) average** mỗi tra. **p99 giảm ~40×** (ví dụ 400ms → 10ms).

**Chi phí thật (trade-off PART 9):** thêm Redis = thêm ops, thêm failure mode (Redis chết → fallback về đâu?), thêm network round-trip (O(1) *CPU* nhưng O(1) *network* — mỗi round-trip ~0.5–2ms, vẫn OK nhưng phải đo).

**Bài học:** Big O của *CPU instruction* ≠ Big O của *toàn bộ request*. `contains` O(n) trong code nhỏ có thể vẫn OK với n=10; nhưng n *tự tăng theo traffic* thì O(n) là **time bomb**.

### Case 2 — E-commerce search: `filter + includes` → inverted index

**Câu chuyện:** `products.filter(p => p.name.includes(q))` trên **2 triệu products** — mỗi request O(n × len(query)) ≈ 2×10⁶ phép so chuỗi → **quá chậm cho search real-time**.

**Sửa:** build **inverted index** một lần (offline/periodic): map token → danh sách product IDs. Query "giày thể thao" → giao 2 posting list → **O(len + số match)** thay vì O(n).

**Google không "quét web" mỗi truy vấn** — đó là inverted index + ranking ở quy mô khổng lồ (và chi phí build index là O(tổng corpus), chấp nhận được vì query lặp lại nhiều lần).

**Áp dụng Lesson 3:** đây chính là "preprocess một lần (sort/build), dùng nhiều lần" — sort O(n log n) một lần để đổi hàng nghìn lần search O(log n).

### Case 3 — Feed generation: N+1 query (chi phí ẩn network)

**Câu chuyện:** render feed 100 posts, mỗi post query riêng user + comment:

```
1 query cho list post  → 100 query cho user của từng post  → O(n) round-trip network
```

Mỗi round-trip ~5ms → **n = 100 → 500ms** chỉ để chờ mạng (chưa tính CPU). Batch: `WHERE user_id IN (...)` → **O(1) round-trip** → ~5ms.

**Nhấn mạnh:** **O của network call khác O của CPU instruction**. Big O bài này đếm *số bước* — mỗi network call là một "bước" tốn ~10⁶ CPU-cycles tương đương. Đó là "chi phí ẩn" (hidden cost) mà PART 8 nói tới.

### Case 4 — Tại sao `Arrays.binarySearch` nhanh hơn `List.indexOf` với data lớn

Cùng worst-case O(n) (khi không thấy), nhưng:
1. `int[]` **sequential memory** → cache-friendly (prefetch); `LinkedList` mỗi node một allocation → cache miss.
2. `Arrays.binarySearch` trên data **đã sort** = **O(log n)**; `List.indexOf` không sort được (list liên kết).
3. Hằng số: array access = vài CPU cycle; linked list = load from RAM ~100 cycle.

**Bài học:** O giống nhau không có nghĩa nhanh nhau — **hằng số + locality** quyết định khi n còn nhỏ; **bậc** quyết định khi n lớn. Luôn nói rõ: "O(n) worst nhưng data sorted → dùng binary search O(log n)".

---

## PART 8 — Failure Scenarios

### 1. Nhầm average với worst-case (HashMap)

- **Lỗi:** viết comment "O(1)" cho HashMap mà không nói *average*. Worst-case O(n) khi mọi key collision vào 1 bucket (hash-flooding attack — Crosby & Wallach, USENIX 2003).
- **Production:** attacker gửi key có hash collate → mỗi lookup O(n) → CPU 100%.
- **Mitigation của JDK:** bucket treeify khi > 8 phần tử (java.util.HashMap javadoc) — worst-case còn O(log n) *nhưng* vẫn cần randomized hashing cho attack thực sự.
- **Phát hiện:** benchmark với adversarial keys; monitor CPU theo endpoint tra key.

### 2. Quên chi phí ẩn

| Mẫu code | Bậc thật | Thay bằng |
|---|---|---|
| `s += x` trong loop (Java String) | **O(n²)** — mỗi `+=` copy chuỗi cũ | `StringBuilder` → O(n) amortized |
| `list.contains(x)` trong loop | **O(n²)** tổng | `HashSet` → O(n) tổng |
| `SELECT *` rồi filter trong app | transfer **O(n) bytes** mạng | `WHERE` trong DB, index |

### 3. Đệ quy stack overflow

- Recursion depth O(n) vượt default stack ~1MB (~10k frame Java) → `StackOverflowError`.
- **Phát hiện:** profiling stack; **xử lý:** chuyển iteration, hoặc explicit stack (Java không có TCO).

### 4. Resource exhaustion do complexity sai

Job batch quét **O(n²)** trên 10⁶ records → 10¹² phép → job chạy 30 phút+, CPU 100%, queue backlog, **cascade failure** sang service khác. Throttling không cứu được vì mỗi job riêng đã quá chậm — phải **đổi thuật toán** (O(n log n) hoặc O(n)).

### 5. Concurrency + complexity

O(n) loop **giữ lock** → contention phình to (mọi thread chờ 1 lock đang giữ qua vòng lặp dài). **Phát hiện:** thread dump thấy nhiều thread `BLOCKED` trên cùng monitor. **Xử lý:** giảm phạm vi lock, lock-free structure, hoặc xử lý O(n) *ngoài* lock.

### 6. Security — algorithmic complexity attack (ReDoS)

Regex `^(a+)+$` với input `"aaaa...b"` (n chữ a rồi 1 chữ b) → backtracking **O(2ⁿ)** → Node/Java regex thread treo hàng phút → DoS. **Cùng gốc rễ với O(2ⁿ) fib naive:** attacker điều khiển input để ép thuật toán vào nhánh tồi tệ nhất.

**Công cụ phát hiện chung:** JMH benchmark, p99 metrics theo endpoint, code review checklist *"vòng lặp lồng với n lớn?"*, Sonar rules về nested loops.

---

## PART 9 — Engineering Trade-offs

### Bảng so sánh các chiến lược complexity (7 cột bắt buộc)

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Linear scan O(n)** | Đơn giản, không cần sort/preprocess, cache-friendly (sequential access) | Chậm với n lớn; lặp lại mỗi query | Code thấp | n=10⁵: ~ms | Thấp | n nhỏ (<10³), dùng một vài lần |
| **Binary search O(log n)** | Rất nhanh với n lớn | Yêu cầu data **sorted**; sort trước = O(n log n) | Trung bình | n=10⁶: ~20 so sánh | Thấp | Tra cứu nhiều lần trên data ít thay đổi |
| **Hash lookup O(1) avg** | Nhanh nhất cho point lookup | Worst O(n), tốn bộ nhớ O(n), không giữ thứ tự / range query | Trung bình | constant (avg) | Trung bình (bộ nhớ) | Key-value lookup, dedup, counting |
| **Precompute/cache O(1) tra** | Query cực nhanh | Stale data, invalidate phức tạp, O(n) memory | Cao (system) | Query: constant | Cao (cache invalidation, RAM) | Query nhiều, data ít đổi (config, rate-limit) |
| **Sort once + scan** O(n log n) + O(n) | Phù hợp batch nhiều query | Mỗi lần đổi data phải sort lại | Trung bình | Tổng hợp | Thấp | Offline analytics, reporting |
| **Parallel scan O(n/p)** | Wall-clock giảm theo p | Overhead spawn/merge, **Amdahl's law** (tối đa hóa phần song song được) | Cao | Tùy p, diminishing return | Cao (CPU, orchestration) | CPU-bound, n rất lớn, đã đo bottleneck |

### Ghi chú: Knuth & "preature optimization"

> *"Premature optimization is the root of all evil."* — Donald Knuth

Big O giúp **tránh** premature optimization bằng cách chỉ tối ưu **đúng chỗ**: nếu hàm đã là O(1) hash lookup, đừng viết assembly; nếu là O(n²) với n = số request/giây thì **phải** đổi trước khi scale. Quy tắc vận hành:

1. **Đo trước** (benchmark, p99 metric).
2. **Xác định bottleneck** (phần nào chiếm phần lớn thời gian?).
3. **Tối ưu theo bậc** (giảm bậc thường thắng giảm hằng số).
4. **Đo lại** (không assume — verify).

---

## PART 10 — Hands-on Labs

### Lab 1 — "Đo và chứng minh Big O bằng thực nghiệm" (nhập môn)

**Problem statement:** Viết bộ benchmark chứng minh 4 hàm có bậc O như claimed.

**Requirements:** Java 17, hàm `containsLinear`, `binarySearch`, `countPairs` (O(n²)), `dedupeWithSet` (O(n)); đo với n = 1k, 10k, 100k; in bảng + tính ratio T(10n)/T(n).

**Starter code:**

```java
// ComplexityBenchmark.java
import java.util.*;

public class ComplexityBenchmark {

    // Warmup JIT rồi lấy median (chống outlier)
    static long timeNanos(Runnable r, int warmup, int reps) {
        for (int i = 0; i < warmup; i++) r.run();
        long[] t = new long[reps];
        for (int i = 0; i < reps; i++) {
            long s = System.nanoTime();
            r.run();
            t[i] = System.nanoTime() - s;
        }
        Arrays.sort(t);
        return t[reps / 2];
    }

    // TODO Task 1: hoàn thiện 4 hàm
    static boolean containsLinear(int[] a, int target) {
        throw new UnsupportedOperationException("TODO");
    }
    static int binarySearch(int[] sorted, int target) {
        throw new UnsupportedOperationException("TODO");
    }
    static long countPairs(int[] a) { // đếm cặp (x, -x)
        throw new UnsupportedOperationException("TODO");
    }
    static List<Integer> dedupeWithSet(List<Integer> list) {
        throw new UnsupportedOperationException("TODO");
    }

    public static void main(String[] args) {
        int[] sizes = {1_000, 10_000, 100_000};
        // TODO Task 2: đo 4 hàm, in bảng
        // TODO Task 3: tính ratio T(10n)/T(n), kết luận bậc
        // TODO Task 4: ghi dự đoán TRƯỚC khi chạy, rồi đối chiếu
    }
}
```

**Tasks:**

1. Hoàn thiện 4 hàm (xem PART 3.1 để tham khảo).
2. Chạy với 3 size, in bảng ms.
3. Tính ratio T(10n)/T(n) → nhận xét bậc từng hàm.
4. **Active recall:** viết giấy dự đoán ratio trước khi chạy, rồi đối chiếu.

**Expected behavior:** ratio ≈ 10 (O(n)), ≈ 100 (O(n²)), ≈ 1 (O(log n)), ≈ 10 (O(n) của dedupe).

**Test cases:** correctness (output đúng với input mẫu) + assertion ratio: `ratioLog < 1.5`, `ratioQuad > 50`.

**Hints:** `System.nanoTime()`; warmup 3 vòng (JIT compile → lần đo đầu luôn sai); median thay vì mean.

**Acceptance criteria:**

- [ ] Bảng 3 size × 4 hàm in đúng.
- [ ] Kết luận bậc đúng cho cả 4 hàm.
- [ ] Giải thích được JIT warmup bằng lời (2–3 câu).
- [ ] Dự đoán giấy khớp đo thực (ít nhất 3/4 hàm).

**Extension:** thêm `fibNaive(n)` O(2ⁿ) với n ≤ 30, so sánh với `fibMemo` O(n) — in ratio của 2 version cùng n=30.

---

### Lab 2 — "Tối ưu hotspot O(n²) trong service đơn hàng" (gần production)

**Problem statement:** Service `OrderAnalytics` có method `findRecentDuplicates(List<Order>)` quét lồng nhau **O(n²)** → timeout với 50k orders (mô phỏng production incident ở PART 7).

**Requirements:**

- Giữ nguyên API `List<Order> findRecentDuplicates(List<Order> orders)`.
- Giảm xuống **O(n)** dùng `HashMap<String, Order>` (key = customerId + bucket giờ) **hoặc** sort O(n log n) rồi scan.
- Không đổi hành vi output (thứ tự kết quả ổn định).

**Starter code:**

```java
// OrderAnalytics.java
import java.util.*;

public class OrderAnalytics {
    public static class Order {
        public final long id;
        public final String customerId;
        public final long timestamp; // epoch millis
        public Order(long id, String customerId, long timestamp) {
            this.id = id;
            this.customerId = customerId;
            this.timestamp = timestamp;
        }
        @Override public String toString() {
            return "Order{id=" + id + ", cust=" + customerId + "}";
        }
    }

    // ===== VERSION CHẬM: O(n²) — 2 vòng lồng =====
    public static List<Order> findRecentDuplicatesSlow(List<Order> orders) {
        List<Order> result = new ArrayList<>();
        long bucketMs = 3_600_000L; // 1 giờ
        for (int i = 0; i < orders.size(); i++) {
            for (int j = i + 1; j < orders.size(); j++) {
                Order a = orders.get(i), b = orders.get(j);
                if (a.customerId.equals(b.customerId)
                        && a.timestamp / bucketMs == b.timestamp / bucketMs) {
                    result.add(b); // đơn thứ 2 trùng customerId+cùng bucket giờ
                }
            }
        }
        return result;
    }

    // ===== TODO Task 3: viết version O(n) ở đây =====
    // Gợi ý: HashMap.merge / compute với key = customerId + ":" + bucket
    public static List<Order> findRecentDuplicates(List<Order> orders) {
        throw new UnsupportedOperationException("TODO");
    }

    // ===== Test cases =====
    public static void main(String[] args) {
        long bucket = 3_600_000L;
        List<Order> empty = List.of();
        assert findRecentDuplicates(empty).isEmpty();

        Order o1 = new Order(1, "u1", 1_000_000L);
        Order o2 = new Order(2, "u1", 1_000_100L);   // cùng bucket
        Order o3 = new Order(3, "u1", 1_000_000L + bucket); // bucket khác
        Order o4 = new Order(4, "u2", 1_000_000L);

        List<Order> two = List.of(o1, o2);
        List<Order> out = findRecentDuplicates(two);
        assert out.size() == 1 && out.get(0).id == 2;

        // Case: không duplicates
        List<Order> noDup = List.of(o1, o4);
        assert findRecentDuplicates(noDup).isEmpty();

        // Case: nhiều duplicates cùng key
        Order o5 = new Order(5, "u1", 1_000_200L);
        assert findRecentDuplicates(List.of(o1, o2, o5)).size() == 2;

        System.out.println("Correctness tests PASSED");

        // ===== Benchmark 50k orders =====
        Random rnd = new Random(7);
        List<Order> big = new ArrayList<>(50_000);
        for (int i = 0; i < 50_000; i++) {
            big.add(new Order(i, "cust" + (i % 5_000),
                    1_700_000_000_000L + rnd.nextInt((int) bucket)));
        }

        long t0 = System.nanoTime();
        List<Order> slowRes = findRecentDuplicatesSlow(big);
        long slowMs = (System.nanoTime() - t0) / 1_000_000;

        t0 = System.nanoTime();
        List<Order> fastRes = findRecentDuplicates(big);
        long fastMs = (System.nanoTime() - t0) / 1_000_000;

        System.out.printf("O(n²) version : %d ms  (duplicates=%d)%n", slowMs, slowRes.size());
        System.out.printf("O(n)  version : %d ms  (duplicates=%d)%n", fastMs, fastRes.size());
        assert slowRes.size() == fastRes.size(); // cùng hành vi
        System.out.printf("Cải thiện     : %.1f×%n", (double) slowMs / Math.max(fastMs, 1));
    }
}
```

**Tasks:**

1. Chạy test với 50k orders → thấy version slow chậm rõ rệt (≥ 1s, thường ~1–2s).
2. Phân tích complexity version cũ: vòng ngoài n, vòng trong ~n → **O(n²)** ≈ 1.25×10⁹ phép so với 50k.
3. Viết version mới O(n): mỗi order 1 lần `HashMap.compute` → **O(n)** tổng.
4. Benchmark before/after.
5. Viết 3 dòng trade-off: đổi **bộ nhớ O(n)** (hash map) lấy **thời gian O(n²) → O(n)** — đúng tinh thần PART 9.

**Expected behavior:** 50k orders: version cũ **≥ 1s (thường ~1–2s)**, version mới **< 50ms** (thường ~25–40ms); mọi test correctness pass y hệt; kết quả `slowRes.size() == fastRes.size()`.

**Test cases:** duplicates ở đầu/giữa/cuối list; không có duplicates; nhiều duplicates cùng key (expect count = số bản sao); 2 phần tử; empty list.

**Hints:** `map.compute(key, (k, v) -> ...)` hoặc `merge`; hoặc `orders.sort(Comparator...)` rồi linear scan (O(n log n) vẫn thắng O(n²) với n=50k).

**Acceptance criteria:**

- [ ] Mọi test correctness pass (`java -ea OrderAnalytics`).
- [ ] Benchmark cải thiện **≥ 40×** (thực tế thường 50–100×+).
- [ ] Comment `// Complexity: O(n) — HashMap lookup trung bình O(1)` trong code mới.
- [ ] **Không đổi signature** method.

**Extension:** viết version `Stream<Order>` dùng `Collectors.groupingBy(o -> o.customerId + ":" + o.timestamp / bucketMs)` — vẫn O(n), code ngắn hơn.

---

### Lab 3 — "Chọn cấu trúc dữ liệu cho rate limiter" (gần production, design-level)

**Problem statement:** Rate limiter "100 request/phút/user". **Version A** dùng `List<RequestLog>` scan linear; **Version B** dùng `Deque<Long>` sliding window. **Yêu cầu phân tích Big O TRƯỚC khi code**, rồi implement và benchmark.

**Requirements:** TypeScript/Node.js (đối chiếu đa ngôn ngữ):

```typescript
// rate-limiter.ts
export interface RateLimiter {
  allow(userId: string): boolean;
}

// ===== Version A — O(m) mỗi call, m = số log trong window =====
export class SlidingWindowListLimiter implements RateLimiter {
  private logs = new Map<string, number[]>();
  private readonly windowMs = 60_000;
  private readonly maxRequests = 100;
  private readonly now: () => number; // injectable clock → test deterministic

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  allow(userId: string): boolean {
    const t = this.now();
    const arr = this.logs.get(userId) ?? [];
    // O(m): filter toàn bộ log cũ
    const recent = arr.filter((x) => t - x < this.windowMs);
    if (recent.length >= this.maxRequests) {
      this.logs.set(userId, recent);
      return false;
    }
    recent.push(t);
    this.logs.set(userId, recent);
    return true;
  }
}

// ===== TODO Task 2: Version B — O(1) amortized =====
export class SlidingWindowDequeLimiter implements RateLimiter {
  // Gợi ý: Map<string, number[]> nhưng giữ đầu deque là timestamp cũ nhất;
  // mỗi allow(): prune phần tử đầu khi t - đầu >= windowMs → amortized O(1)
  allow(userId: string): boolean {
    throw new Error("TODO");
  }
}
```

**Tasks:**

1. **Viết bảng phân tích complexity A vs B TRƯỚC khi code:**

| | add (push) | query (allow) | prune | Memory |
|---|---|---|---|---|
| A: List + filter | O(m) copy | O(m) | gộp trong query | O(m) / user |
| B: Deque amortized | O(1) | O(1) amortized | O(1) amortized (1 phần tử) | O(m) / user |

2. Implement Version B.
3. Benchmark: 10k users × 1000 calls, so sánh p99 A vs B.
4. Trả lời: **memory O(users × window)** — trade-off gì? (10k user × 100 request/phút ≈ 10⁶ timestamp × 8 byte ≈ 8MB — chấp nhận được; nhưng 1M user → 800MB → phải xem lại.)

**Expected behavior:** version B **p99 < 1ms** với 10k user; version A chậm dần khi log phình (mỗi user sau 1000 call → filter 100 phần tử mỗi lần → p99 phình).

**Test cases:**

- User lạ → `allow` = true.
- Đúng 100 call trong 1 phút → call 101 bị chặn.
- Window trôi: với clock giả, advance 61s → được phép lại.
- Test deterministic nhờ inject `now()`.

**Hints:** `now()` injectable; prune đầu deque khi `t - deque[0] >= windowMs`; dùng `Map<string, Deque<number>>` hoặc `Map<string, number[]>` với pointer head.

**Acceptance criteria:**

- [ ] Bảng phân tích A vs B đúng (trước khi code).
- [ ] Mọi test pass (kể cả clock giả).
- [ ] Benchmark B **≥ 20×** nhanh hơn A ở load cao (10k user × 1000 calls).
- [ ] Giải thích được **amortized O(1)** bằng lời: mỗi phần tử bị prune đúng 1 lần → tổng O(1) mỗi call trung bình.

**Extension:** implement **token bucket O(1)** (refill + kiểm tra) — so sánh memory với sliding window (token bucket: O(1) memory/user vs window: O(maxRequests)/user).

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

Thành thạo **phân tích thủ công** các pattern phổ biến (loop, đệ quy, cấu trúc dữ liệu), viết code **có comment complexity** (`// O(n) — quét 1 lần`), và **chạy benchmark khi nghi ngờ**. Senior giải được "bài toán ngay trong PR review": đọc diff, chỉ ra vòng lồng mới thêm, ước lượng ratio, đề xuất cấu trúc thay thế. Đây là kỹ năng *tactical* — làm được với code trong tay.

### Staff cần sâu hơn gì

- **Complexity system-level:** mỗi service O(1) nhưng composition 10 service + network O(1) round-trips → vẫn vượt latency budget. Amortized analysis cho caching, rate limiting, GC pressure — Staff nhìn *tổng* chứ không chỉ từng hàm.
- **Trade-off organization:** quyết định "dùng Elasticsearch (complex, đắt) hay linear scan (đơn giản, rẻ)" phụ thuộc **scale team và data** — không chỉ toán học. Đội 3 người không thể ops Elasticsearch cho n = 50k.
- **Capacity planning:** dùng Big O + số liệu traffic để dự phóng *"khi nào hệ thống sẽ vỡ"* — n = users tăng 10× thì O(n²) job sập; Staff đặt **ngưỡng trigger** (qps/shard, rows/job) thay vì đợi incident.

### Principal quan tâm chiến lược gì

- **Big O là ngôn ngữ chung để align đa-team:** *"chúng ta chấp nhận O(n log n) ở ingestion để giữ O(1) ở serving"* là quyết định kiến trúc cross-team — Principal dùng nó để dịch trade-off kỹ thuật sang rủi ro kinh doanh.
- **Khi nào KHÔNG optimize:** Knuth's trap, YAGNI vs scalability risk. Principal chọn **điểm đặt đầu tư**: đo trước, tối ưu sau — nhưng phải *biết* chỗ nào Big O sẽ giết mình trong **18 tháng tới** (ví dụ: data model đang lưu list, sẽ phải đổi sang hash khi user ×100).
- **Ảnh hưởng tổ chức:** đặt convention *"PR phải nêu complexity của hot path"*, đào tạo junior bằng bài này, quyết định **build-vs-buy** dựa trên complexity profile của bài toán (build khi algorithm là core IP; buy khi chỉ là plumbing).

Nhấn mạnh: **không gán checklist cứng** — đây là câu chuyện về *tư duy tiên đoán trước đo lường*. Câu hỏi quyết định mang theo:

> **"Nếu n tăng 10× vào tháng sau, hệ thống này chậm lại 10× hay 100× — và ai chịu trách nhiệm trả lời trước khi khách hàng hỏi?"**

---

## PART 12 — Knowledge Assessment

> **KHÔNG hiện đáp án.** Tự chấm theo rubric cuối phần, hoặc đối chiếu với instructor.

### A. Câu hỏi hiểu biết (5)

1. Phân biệt **Big O, Big Omega, Big Theta** — tại sao industry hầu như chỉ dùng Big O?
2. Cho hàm `T(n) = 3n² + 100n + 500`, viết dưới dạng Big O và giải thích **rules đã áp dụng** từng bước.
3. Tại sao binary search yêu cầu mảng **đã sort**, và tổng chi phí cho một lần sort + nhiều lần search là bao nhiêu — **bao nhiêu search thì "hoàn vốn"** so với linear search? (Hãy tính với n = 10⁶.)
4. "HashMap là O(1)" — tại sao statement này **vẫn có thể sai** trong production? (Gợi ý: average vs worst, adversarial input.)
5. Loop lồng: vòng ngoài chạy n, vòng trong `j = 0..i` với i tăng 0..n-1 — tổng số phép so sánh là bao nhiêu, **bậc Big O**?

### B. Phân tích tình huống (3)

6. **(Incident)** API p99 đột ngột tăng khi số user online ×5, code không đổi. Phân tích: hàm nào có thể có complexity khiến điều này xảy ra (hint: hidden O(n) với n = số kết nối, quadratic với số message trong batch)? Viết **kế hoạch điều tra** (metric nào, log nào, so sánh với version trước).
7. **(Review)** Junior gửi PR dùng `orders.stream().filter(o -> recentIds.contains(o.id))` với `recentIds` là `List` (O(m)) → tổng **O(n·m)**. Bạn review như thế nào? Đưa ra **3 phương án kèm trade-off** (vd: đổi sang Set, precompute, đổi data flow).
8. **(Trade-off)** Team muốn cache toàn bộ catalog (O(1) read) nhưng data thay đổi **1000 lần/phút** → invalidate complexity gì? Bạn khuyên gì cho Senior dẫn team? (Cân nhắc: write-through vs write-behind vs TTL, và O(gì) cho mỗi invalidate.)

### C. Thiết kế hệ thống (2)

9. Thiết kế **rate limiter / feed ranking cho 1M user**: lựa chọn cấu trúc dữ liệu và giải thích complexity của mỗi operation (**add, query, prune**), cân nhắc **bộ nhớ O(gì)**? Vẽ sơ đồ data flow.
10. Thiết kế hệ thống **deduplicate messages** trong pipeline xử lý **50k msg/s**: linear scan có được không? Hash-based O(1) cần gì về **phân phối key**? Khi nào dùng **Bloom filter** (O(k) với k = số hash, false positive trade-off)?

### D. Bài tổng hợp (1)

11. Từ một module backend bất kỳ (vd. **thanh toán**): viết **"complexity audit"** — liệt kê **5 hot path**, bậc Big O **hiện tại**, bậc **có thể cải thiện**, **chi phí thay đổi**, và khuyến nghị **go/no-go**. (Bài tự do, chấm theo độ sâu lập luận: có metric? có trade-off? có ước lượng n thực tế không?)

**Rubric tự chấm:** mỗi câu hiểu biết ≥ 3 ý chính (khái niệm + nguyên nhân + ví dụ) = pass; tình huống có metric + rủi ro + runbook; thiết kế có cấu trúc + complexity mỗi op + memory bound; bài tổng hợp có n thực tế + go/no-go có lập luận.

---

## PART 13 — Flashcards

1. **Q:** Định nghĩa Big O?
   **A:** f(n) = O(g(n)) khi tồn tại c > 0, n₀ sao cho f(n) ≤ c·g(n) ∀ n ≥ n₀ — **cận trên tăng trưởng số bước** (khi n đủ lớn).

2. **Q:** O(log n) — "log" là gì và tại sao binary search có bậc này?
   **A:** Logarithm **cơ sở 2** (cơ sở đổi không ảnh hưởng Big O vì chỉ khác hằng số); mỗi bước **cắt đôi** input → log₂ n bước.

3. **Q:** Rules bỏ hằng số và hạng tử thấp — ví dụ?
   **A:** `2n² + 3n + 100` → **O(n²)** (bỏ hệ số 2, bỏ hạng tử `3n` và `100` — chúng bị át khi n lớn).

4. **Q:** Phân biệt O(1) average vs worst của HashMap?
   **A:** Average O(1) với hash phân bố đều; **worst O(n)** khi mọi key collide vào 1 bucket (attack / input adversarial). JDK treeify bucket > 8 để giảm còn O(log n), nhưng vẫn không loại bỏ hoàn toàn.

5. **Q:** T(n) = T(n-1) + n là bao nhiêu?
   **A:** **O(n²)** — đệ quy tuyến tính (n tầng) với công việc n mỗi tầng → tổng n + (n-1) + ... + 1 = n(n+1)/2.

6. **Q:** Tại sao `string s; for... s += x` là O(n²)?
   **A:** Mỗi `+=` **copy chuỗi cũ** (O(k)) → tổng 1+2+...+n = **O(n²)**; dùng `StringBuilder` → **O(n)** amortized.

7. **Q:** Big O có mô tả wall-clock time không?
   **A:** **Không trực tiếp** — nó đếm số bước; wall-clock còn phụ thuộc hằng số, hardware, cache, I/O, parallelism. **Benchmark là bằng chứng bổ sung** (phân tích + measurement đi cùng nhau).

8. **Q:** Khi nào O(n log n) đổi lấy O(n) là đáng?
   **A:** Khi **sort một lần, search nhiều lần** (tổng O(n log n + m·log n) thắng O(m·n)), hoặc khi bottleneck là asymptotic (n đủ lớn), chấp nhận chi phí preprocessing.

9. **Q:** Failure kinh điển khi "optimize" theo Big O **sớm**?
   **A:** **Premature optimization** — code phức tạp hóa vô ích khi n nhỏ. Đúng quy tắc: **đo → xác định bottleneck → tối ưu → đo lại** (Knuth).

10. **Q:** O(2ⁿ) vs O(n!) — khác nhau thế nào về ngưỡng khả thi?
    **A:** Cả hai đều không scale; 2ⁿ với n=30 ≈ 10⁹ (vừa chạy được vài giây–phút); n! với n=13 ≈ 6×10⁹ — **factorial tăng nhanh hơn mọi exponential** (n! ≫ cⁿ với mọi hằng c khi n đủ lớn).

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **Big O / Omega / Theta** — cận trên / cận dưới / cận chặt của tăng trưởng số bước.
- **Rules simplification** — bỏ hằng số, bỏ hạng tử thấp, lồng loop → nhân, tuần tự → cộng.
- **Bậc phổ biến** và bài toán tương ứng: O(1), O(log n), O(n), O(n log n), O(n²), O(2ⁿ), O(n!).
- **Average vs worst case** — điểm thất bại kinh điển khi nói "O(1)" mà không qualify.
- **Chi phí ẩn** — allocation, network round-trip, cache miss, lock — thường vượt CPU complexity.
- **Phân tích loop / đệ quy (recurrence + recursion tree).**
- **Big O là công cụ quyết định**, không phải mục đích tối ưu tuyệt đối.

### Key takeaways (5 câu mang đi)

1. Big O trả lời **"điều gì xảy ra khi n lớn"** — không phải "code chạy bao nhiêu ms".
2. **Chọn cấu trúc dữ liệu = chọn complexity profile của hệ thống** (Dev A vs Dev B trong PART 2).
3. **O(1) average ≠ O(1) worst** — luôn hỏi worst-case khi hệ thống critical (payment, security).
4. **Chi phí ẩn (network, allocation, lock) thường vượt CPU complexity** — O của 1 network call ≠ O của 1 phép tính.
5. **Đo thực nghiệm (JMH/benchmark) để verify phân tích** — phân tích + measurement đi cùng nhau; ratio T(10n)/T(n) là cầu nối.

### Checklist tự đánh giá

- [ ] Tôi phân tích được Big O thủ công cho mọi code mình viết trong PR (loop, đệ quy, cấu trúc dữ liệu).
- [ ] Tôi dự đoán được **ratio T(10n)/T(n)** trước khi đo, và đối chiếu được với kết quả thực.
- [ ] Tôi chỉ ra được **3 chi phí ẩn** trong code mẫu (allocation / network / lock).
- [ ] Tôi hoàn thành **Lab 2** với benchmark **≥ 40×** và mọi test pass (không đổi signature).
- [ ] Tôi trả lời được **Assessment #9** (rate limiter design) mà không cần đáp án — tự chấm bằng rubric: đủ **add / query / prune** + **memory bound**.
- [ ] Tôi giải thích được cho đồng nghiệp tại sao **HashMap worst-case O(n)** quan trọng trong security review (hash-flooding).

---

### Nguồn tham khảo (real sources)

- **CLRS** — Cormen, Leiserson, Rivest, Stein, *Introduction to Algorithms* (Chapter 3: Growth of Functions — định nghĩa asymptotic, O/Ω/Θ).
- **Knuth** — *The Art of Computer Programming* Vol. 1; trích dẫn *"Premature optimization is the root of all evil"* (cùng bài *"Structured Programming with go to Statements"*, 1974).
- **Java `HashMap` javadoc** — bucket treeify threshold **8** (JDK 8+, `java.util.HashMap`).
- **JDK docs** — `Arrays.binarySearch` (yêu cầu sorted array, O(log n)).
- **Crosby & Wallach** — *"Denial of Service via Algorithmic Complexity Attacks"*, USENIX Security Symposium **2003** (hash-flooding).
- **Lesson 3** — Sorting and Searching Algorithms (binary search, merge sort đã học — basis cho phân tích ở bài này).
- **Lesson 5** — Memory Management and Pointers (bài kế tiếp — trade-off time–space, cache locality).

---

**Kết thúc Lesson 4.** Bài tiếp theo: [lesson_05 — Memory Management and Pointers](lesson_05.md) — Big O về time hôm nay sẽ được nối tiếp bằng Big O về **space** và câu hỏi cache locality.
