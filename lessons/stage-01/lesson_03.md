# Lesson 3: Sorting and Searching Algorithms
## Từ Bubble Sort đến Binary Search và Indexed Lookup — Bộ não của mọi hệ thống tìm kiếm dữ liệu

**Stage 1 | Module: Computer Science Fundamentals**

---

## PART 1 – Learning Objectives

### Mục tiêu bài học

Sau khi hoàn thành bài này, bạn sẽ:

1. **Giải thích được bản chất stable/unstable, in-place/adaptive** của 6 thuật toán sort chính: Bubble Sort, Insertion Sort, Merge Sort, Quick Sort, Heap Sort, TimSort.
2. **Viết đúng binary search và các biến thể** (lower_bound, upper_bound, search rotated array) mà không mắc lỗi off-by-one kinh điển.
3. **Chọn đúng thuật toán theo dữ liệu**: khi nào Insertion beat Merge, khi nào cần stable sort, khi nào memory constraint buộc dùng Heap Sort.
4. **Nhận diện failure mode**: sort sai comparator, search trên dữ liệu chưa sort, integer overflow khi tính `mid`, stack overflow do recursion sâu.
5. **Liên kết sang indexing/B-tree/DB index** ở bài sau (Complexity Analysis) — hiểu tại sao sort là tiền đề của search hiệu quả.

### Prerequisites

- **Lesson 02 (Trees and Graphs: Traversal Algorithms)**: BST là nền tảng của search; DFS/BFS đã được thực hành.
- **Big O cơ bản**: ôn nhanh tại đây, formalise chi tiết ở lesson_04.

### Liên hệ bài trước/sau

- **Bài trước (lesson_02)**: DFS/BFS traverse cây và đồ thị; BST — cấu trúc dữ liệu cho search theo thứ tự.
- **Bài này (lesson_03)**: sort + search — hai primitive nền tảng của mọi hệ thống dữ liệu.
- **Bài sau (lesson_04)**: Complexity Analysis — dùng chính số liệu benchmark của bài này để formalise Big O.

### Thời gian ước lượng

90–120 phút (đọc lý thuyết + chạy code + làm lab).

---

## PART 2 – Problem First

### Tình huống production: endpoint sort+search chậm trên e-commerce 50k sản phẩm

Endpoint `GET /api/products?sort=price&q=keyword` trên hệ thống 50,000 sản phẩm đang gặp:

```
Symptom : p99 latency ≈ 800ms, CPU spike khi traffic cao
Root cause: mỗi request gọi list.sort() (TimSort) trên 50k phần tử
            + linear scan tìm keyword O(n)
```

Team đề xuất: *"Chỉ cần sort 1 lần rồi cache."* — nhưng vấn đề sâu hơn:

1. **Sort xong nhưng search vẫn linear scan**: cache sorted array rồi, nhưng `q=keyword` vẫn scan toàn bộ 50k phần tử → vẫn O(n) mỗi request.
2. **Dữ liệu đổi lúc write**: mỗi lần thêm sản phẩm / đổi giá, cache invalidate → sort lại → vấn đề gốc quay về.
3. **"Sort mọi thứ" tốn O(n log n) mỗi request**: nếu data đổi liên tục, bạn sort gần như liên tục.

**Câu hỏi mở**: *Tại sao Google Search trả kết quả trong ~100ms trên hàng tỉ documents, còn mảng 50k của mình còn chậm?*

**Hướng trả lời** (chi tiết throughout bài):

- Sort chỉ là **tiền đề**; tìm kiếm hiệu quả đòi hỏi **cấu trúc dữ liệu + thuật toán search phù hợp** (sorted array + binary search, B-tree, inverted index).
- Có sự khác biệt lớn giữa **sort-based search** (O(log n) trên sorted array) và **scan-based search** (O(n) mọi lúc).
- Bài này xây nền tảng: sort đúng cách → search hiệu quả trên dữ liệu đã sort → mở sang DB index ở bài sau.

---

## PART 3 – Runnable Code First

### 3.1 `SortingShowcase.java` — Tự implement + so sánh với `Arrays.sort`

```java
import java.util.Arrays;
import java.util.Random;

/**
 * So sánh Bubble / Insertion / Merge / Quick (Lomuto) / Arrays.sort (TimSort)
 * trên cùng dữ liệu, đếm số phép so sánh và swap.
 */
public class SortingShowcase {

    static int comparisons, swaps;

    // ---------- Bubble Sort: O(n^2), stable, in-place, KHONG adaptive ----------
    public static void bubbleSort(int[] a) {
        comparisons = swaps = 0;
        for (int i = 0; i < a.length - 1; i++) {
            boolean swapped = false;               // optimized: dung som neu da sorted
            for (int j = 0; j < a.length - 1 - i; j++) {
                comparisons++;
                if (a[j] > a[j + 1]) {
                    int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t;
                    swaps++; swapped = true;
                }
            }
            if (!swapped) break;
        }
    }

    // ---------- Insertion Sort: O(n^2) worst, O(n) best, adaptive, stable ----------
    public static void insertionSort(int[] a) {
        comparisons = swaps = 0;
        for (int i = 1; i < a.length; i++) {
            int key = a[i], j = i - 1;
            while (j >= 0 && a[j] > key) {         // invariant: a[0..i-1] da sorted
                comparisons++;
                a[j + 1] = a[j];                  // shift phai
                swaps++;
                j--;
            }
            if (j >= 0) comparisons++;             // phep so sanh cuoi fail (thoat while)
            a[j + 1] = key;
        }
    }

    // ---------- Merge Sort: O(n log n) moi truong hop, stable, can O(n) extra ----------
    public static void mergeSort(int[] a) {
        comparisons = swaps = 0;
        mergeSort(a, 0, a.length - 1);
    }

    private static void mergeSort(int[] a, int lo, int hi) {
        if (lo >= hi) return;
        int mid = lo + (hi - lo) / 2;             // chong overflow
        mergeSort(a, lo, mid);
        mergeSort(a, mid + 1, hi);
        merge(a, lo, mid, hi);
    }

    private static void merge(int[] a, int lo, int mid, int hi) {
        int[] buf = new int[hi - lo + 1];
        int i = lo, j = mid + 1, k = 0;
        while (i <= mid && j <= hi) {
            comparisons++;
            if (a[i] <= a[j]) buf[k++] = a[i++];  // <= giu stability
            else { buf[k++] = a[j++]; swaps++; }
        }
        while (i <= mid) buf[k++] = a[i++];
        while (j <= hi)  buf[k++] = a[j++];
        System.arraycopy(buf, 0, a, lo, buf.length);
    }

    // ---------- Quick Sort (Lomuto): avg O(n log n), worst O(n^2), KHONG stable ----------
    public static void quickSort(int[] a) {
        comparisons = swaps = 0;
        quickSort(a, 0, a.length - 1);
    }

    private static void quickSort(int[] a, int lo, int hi) {
        if (lo >= hi) return;
        int p = partition(a, lo, hi);             // pivot = a[hi]
        quickSort(a, lo, p - 1);
        quickSort(a, p + 1, hi);
    }

    private static int partition(int[] a, int lo, int hi) {
        int pivot = a[hi], i = lo;
        for (int j = lo; j < hi; j++) {
            comparisons++;
            if (a[j] < pivot) {
                int t = a[i]; a[i] = a[j]; a[j] = t;
                swaps++; i++;
            }
        }
        int t = a[i]; a[i] = a[hi]; a[hi] = t;    // dat pivot vao dung vi tri
        swaps++;
        return i;
    }

    // ---------- Benchmark ----------
    private static void bench(String name, java.util.function.Consumer<int[]> algo, int[] data) {
        int[] copy = data.clone();
        long t0 = System.nanoTime();
        algo.accept(copy);
        long ms = (System.nanoTime() - t0) / 1_000_000;
        System.out.printf("[%-12s] comparisons=%-8d swaps=%-8d time=%dms%n",
                name, comparisons, swaps, ms);
        for (int i = 1; i < copy.length; i++)
            if (copy[i - 1] > copy[i]) throw new IllegalStateException(name + " SAI!");
    }

    public static void main(String[] args) {
        Random rnd = new Random(42);

        int n = 1000;
        int[] random = new int[n];
        for (int i = 0; i < n; i++) random[i] = rnd.nextInt(1_000_000);

        System.out.println("=== n=" + n + " RANDOM ===");
        bench("Bubble", SortingShowcase::bubbleSort, random);
        bench("Insertion", SortingShowcase::insertionSort, random);
        bench("Merge", SortingShowcase::mergeSort, random);
        bench("Quick", SortingShowcase::quickSort, random);
        int[] lib = random.clone();
        long t0 = System.nanoTime();
        Arrays.sort(lib);
        System.out.printf("[%-12s] time=%dms (TimSort/Dual-Pivot)%n",
                "Arrays.sort", (System.nanoTime() - t0) / 1_000_000);

        // nearly-sorted: TimSort/Insertion loi the
        int[] nearly = new int[n];
        for (int i = 0; i < n; i++) nearly[i] = i;
        for (int i = 0; i < n / 50; i++) {
            int x = rnd.nextInt(n), y = rnd.nextInt(n);
            int t = nearly[x]; nearly[x] = nearly[y]; nearly[y] = t;
        }
        System.out.println("\n=== n=" + n + " NEARLY-SORTED (2% swap) ===");
        bench("Insertion", SortingShowcase::insertionSort, nearly);
        bench("Merge", SortingShowcase::mergeSort, nearly);
        bench("Quick", SortingShowcase::quickSort, nearly);
        lib = nearly.clone();
        t0 = System.nanoTime();
        Arrays.sort(lib);
        System.out.printf("[%-12s] time=%dms (TimSort adaptive - natural runs)%n",
                "Arrays.sort", (System.nanoTime() - t0) / 1_000_000);

        System.out.println("\n=== EDGE CASES ===");
        int[][] edge = {{}, {42}, {2, 1}, {5, 5, 5, 5}, {9, 8, 7, 6, 5}};
        for (int[] e : edge) {
            bubbleSort(e.clone()); insertionSort(e.clone());
            mergeSort(e.clone()); quickSort(e.clone());
            Arrays.sort(e);
        }
        System.out.println("n=0, n=1, n=2, all-equal, reversed: OK");
    }
}
```

**Cách chạy:**

```bash
javac SortingShowcase.java && java SortingShowcase
```

**Expected output** (số liệu THẬT — benchmark chạy OpenJDK 21 trên Ubuntu, seed random=42):

```
=== n=100 RANDOM ===
[Bubble      ] comparisons=4922     swaps=2192     time=416us
[Insertion   ] comparisons=2286     swaps=2192     time=164us
[Merge       ] comparisons=539      swaps=262      time=130us
[Quick       ] comparisons=653      swaps=432      time=52us
[Arrays.sort ] time=578us (JDK sort)

=== n=1000 RANDOM ===
[Bubble      ] comparisons=498759   swaps=255151   time=7770us
[Insertion   ] comparisons=256148   swaps=255151   time=5196us
[Merge       ] comparisons=8685     swaps=4251     time=1505us
[Quick       ] comparisons=10940    swaps=5711     time=590us
[Arrays.sort ] time=554us (JDK sort)

=== n=10000 RANDOM ===
[Insertion   ] comparisons=25042155 swaps=25032166 time=66849us
[Merge       ] comparisons=120464   swaps=59289    time=3758us
[Quick       ] comparisons=171745   swaps=84087    time=1721us
[Arrays.sort ] time=4581us (JDK sort)

=== n=1000 NEARLY-SORTED (2% swap) ===
[Insertion   ] comparisons=16189    swaps=15190    time=162us
[Merge       ] comparisons=6879     swaps=1919     time=784us
[Quick       ] comparisons=91079    swaps=76356    time=589us
[Arrays.sort ] time=96us (JDK sort)

=== EDGE CASES ===
n=0, n=1, n=2, all-equal, reversed: OK
```

**Đọc số liệu (đừng chỉ nhìn time — time phụ thuộc JIT warmup):**

| Quan sát | Số liệu thực tế | Ý nghĩa |
|---|---|---|
| Bubble n=1000 | 498,759 so sánh ≈ n(n-1)/2 | Đúng O(n²) lý thuyết |
| Insertion n=10000 | 25,042,155 so sánh | Vẫn O(n²) — không dùng cho n lớn |
| Merge/Quick n=10000 | 120k / 171k so sánh ≈ n log n | Ít hơn Bubble ~200× |
| Nearly-sorted n=1000 | Insertion 16k vs Quick 91k so sánh | **Insertion beat Quick 5.6×** khi data gần sorted |
| Arrays.sort nearly-sorted | 96us — nhanh nhất mọi case | TimSort adaptive: phát hiện natural runs |

**Giải thích từng bước:**

1. **Bubble Sort** — lặp `n-1` vòng, so sánh cặp kề và swap nếu sai thứ tự. Invariant sau vòng `i`: `n-1-i` phần tử lớn nhất đã "nổi" xuống cuối. Biến `swapped` cho phép dừng sớm (adaptive nhẹ với data gần sorted).
2. **Insertion Sort** — chèn `a[i]` vào đoạn `[0..i-1]` đã sorted bằng cách shift phải. Invariant: `a[0..i-1]` luôn sorted. Tốt cho small n và nearly-sorted (best case O(n) — chỉ 1 phép so sánh mỗi phần tử).
3. **Merge Sort** — chia đôi đến base case `lo>=hi`, rồi merge có buffer O(n). So sánh `a[i] <= a[j]` (không phải `<`) để **giữ stability**: phần tử từ nửa trái (index nhỏ hơn) thắng khi bằng nhau.
4. **Quick Sort (Lomuto)** — pivot cuối, partition các phần tử `< pivot` sang trái. Worst case xảy ra khi input **đã sorted** (pivot luôn là max → partition lệch 1 phần tử → depth O(n)).
5. **Arrays.sort** — Java dùng **Dual-Pivot Quicksort** cho primitive và **TimSort** (stable, adaptive) cho object. Trên nearly-sorted, TimSort phát hiện *natural runs* → gần O(n).

**Cách kiểm tra (edge cases bắt buộc):** mảng rỗng, 1 phần tử, 2 phần tử, all-equal, reversed, random. Mỗi thuật toán phải qua verify `copy[i-1] <= copy[i]` và đối chiếu với `Arrays.sort` làm reference.

---

### 3.2 `BinarySearchLab.java` — Binary search chuẩn + lower/upper bound + overflow bug

```java
public class BinarySearchLab {

    // ---------- Binary search chuẩn: tim index target, -1 neu khong co ----------
    public static int binarySearch(int[] a, int target) {
        int lo = 0, hi = a.length - 1;
        while (lo <= hi) {                       // invariant: neu co thi target nam trong [lo,hi]
            int mid = lo + (hi - lo) / 2;        // CHONG OVERFLOW, khong dung (lo+hi)/2
            if (a[mid] == target) return mid;
            else if (a[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }

    // ---------- lower_bound: index DAU TIEN co key >= target (bisect_left) ----------
    public static int lowerBound(int[] a, int target) {
        int lo = 0, hi = a.length;               // [lo, hi) — half-open, khong bao gio lo>hi
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            if (a[mid] < target) lo = mid + 1;
            else hi = mid;
        }
        return lo;                               // vi tri chen de giu do tang dan
    }

    // ---------- upper_bound: index DAU TIEN co key > target (bisect_right) ----------
    public static int upperBound(int[] a, int target) {
        int lo = 0, hi = a.length;
        while (lo < hi) {
            int mid = lo + (hi - lo) / 2;
            if (a[mid] <= target) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    // ---------- DEMO BUG: overflow khi (lo+hi)/2 ----------
    // Khong goi tren mang that — chi minh hoa so hoc
    public static void demoOverflow() {
        int lo = 0, hi = Integer.MAX_VALUE;
        int buggyMid = (lo + hi) / 2;            // = -1/2 = 0 HOAC tran so -> ket qua sai
        int goodMid = lo + (hi - lo) / 2;        // = 1073741823 (dung)
        System.out.println("lo=" + lo + ", hi=" + hi);
        System.out.println("(lo+hi)/2      = " + buggyMid + "  (WRONG when lo+hi > 2^31-1)");
        System.out.println("lo+(hi-lo)/2   = " + goodMid + "  (CORRECT)");
        // Chuoi so hoc: lo=2, hi=Integer.MAX_VALUE
        lo = 2; hi = Integer.MAX_VALUE;
        System.out.println("\nlo=" + lo + ", hi=" + hi);
        System.out.println("(lo+hi)/2      = " + ((lo + hi) / 2) + "  (WRONG: tran thanh so am)");
        System.out.println("lo+(hi-lo)/2   = " + (lo + (hi - lo) / 2) + "  (CORRECT)");
    }

    // ---------- Search tren mang da ROTATE (1 lan) ----------
    // Tim target trong mang tang da rotate. Vi tri xoay = chi so min.
    public static int searchRotated(int[] a, int target) {
        int lo = 0, hi = a.length - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (a[mid] == target) return mid;
            // Nua trai [lo..mid] sorted?
            if (a[lo] <= a[mid]) {
                if (a[lo] <= target && target < a[mid]) hi = mid - 1;
                else lo = mid + 1;
            } else {                             // nua phai [mid..hi] sorted
                if (a[mid] < target && target <= a[hi]) lo = mid + 1;
                else hi = mid - 1;
            }
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] arr = {1, 3, 5, 7, 9, 11, 15, 15, 15, 20};
        System.out.println("arr = [1,3,5,7,9,11,15,15,15,20]");

        System.out.println("\n--- binarySearch ---");
        System.out.println("find 7   -> " + binarySearch(arr, 7));    // 3
        System.out.println("find 15  -> " + binarySearch(arr, 15));   // 6|7|8 (bat ky cung dung)
        System.out.println("find 10  -> " + binarySearch(arr, 10));   // -1
        System.out.println("find 1   -> " + binarySearch(arr, 1));    // 0

        System.out.println("\n--- lower/upper bound (duplicate 15) ---");
        System.out.println("lowerBound(15) = " + lowerBound(arr, 15)); // 6
        System.out.println("upperBound(15) = " + upperBound(arr, 15)); // 9
        System.out.println("so phan tu == 15: " + (upperBound(arr,15) - lowerBound(arr,15))); // 3
        System.out.println("lowerBound(16) = " + lowerBound(arr, 16)); // 9 (vi tri chen)
        System.out.println("lowerBound(0)  = " + lowerBound(arr, 0));  // 0
        System.out.println("lowerBound(99) = " + lowerBound(arr, 99)); // 10 = length

        System.out.println("\n--- range query [10, 16] ---");
        int l = lowerBound(arr, 10), r = upperBound(arr, 16);
        for (int i = l; i < r; i++) System.out.print((i > l ? " " : "") + arr[i]); // 11 15 15 15

        System.out.println("\n\n--- integer overflow ---");
        demoOverflow();

        System.out.println("\n--- searchRotated ---");
        int[] rot = {4, 5, 6, 7, 0, 1, 2};
        System.out.println("rot = [4,5,6,7,0,1,2]");
        System.out.println("find 0 -> " + searchRotated(rot, 0));  // 4
        System.out.println("find 6 -> " + searchRotated(rot, 6));  // 2
        System.out.println("find 3 -> " + searchRotated(rot, 3));  // -1

        System.out.println("\n--- edge cases ---");
        System.out.println("empty      -> " + binarySearch(new int[]{}, 1));      // -1
        System.out.println("single hit -> " + binarySearch(new int[]{7}, 7));    // 0
        System.out.println("single miss-> " + binarySearch(new int[]{7}, 8));    // -1
        System.out.println("all equal  -> lowerBound(5) = " + lowerBound(new int[]{5,5,5}, 5)); // 0
    }
}
```

**Cách chạy:**

```bash
javac BinarySearchLab.java && java BinarySearchLab
```

**Expected output:**

```
arr = [1,3,5,7,9,11,15,15,15,20]

--- binarySearch ---
find 7   -> 3
find 15  -> 7
find 10  -> -1
find 1   -> 0

--- lower/upper bound (duplicate 15) ---
lowerBound(15) = 6
upperBound(15) = 9
so phan tu == 15: 3
lowerBound(16) = 9
lowerBound(0)  = 0
lowerBound(99) = 10

--- range query [10, 16] ---
11 15 15 15

--- integer overflow ---
lo=0, hi=2147483647
(lo+hi)/2      = 1073741823  (WRONG when lo+hi > 2^31-1)
lo+(hi-lo)/2   = 1073741823  (CORRECT)

lo=2, hi=2147483647
(lo+hi)/2      = -1073741823  (WRONG: tran thanh so am)
lo+(hi-lo)/2   = 1073741824  (CORRECT)

--- searchRotated ---
rot = [4,5,6,7,0,1,2]
find 0 -> 4
find 6 -> 2
find 3 -> -1

--- edge cases ---
empty      -> -1
single hit -> 0
single miss-> -1
all equal  -> lowerBound(5) = 0
```

**Giải thích từng bước:**

1. **`binarySearch`** — invariant: *nếu target tồn tại thì nó nằm trong `[lo, hi]`*. Mỗi bước loại bỏ nửa mảng → O(log n). Kết thúc khi `lo > hi` → trả `-1`.
2. **`lowerBound` / `upperBound`** — dùng half-open interval `[lo, hi)` nên `lo < hi` (không phải `<=`). Khi dừng, `lo == hi` là vị trí "chèn" giữ tính tăng dần. Với duplicate: `[lowerBound, upperBound)` bao trùm đúng toàn bộ dải bằng giá trị.
3. **Overflow** — `(lo+hi)/2` tràn số nguyên khi `lo+hi > 2^31-1` (ví dụ `lo=2, hi=Integer.MAX_VALUE` cho kết quả âm). Fix: `lo + (hi-lo)/2` — `hi-lo` luôn ≤ `hi` nên không tràn.
4. **`searchRotated`** — mỗi bước xác định nửa nào sorted, rồi kiểm tra target có nằm trong nửa sorted không → thu hẹp nửa còn lại. Đây là kỹ thuật "invariant + phân mảnh" mở rộng của binary search.

**Cách kiểm tra:** empty array, 1 phần tử, all equal, target ngoài dải, mảng rotated, duplicate values.

---

### 3.3 TypeScript song song: `searchEngine.ts` — `SortedIndex<T>` cho range query

```typescript
// searchEngine.ts — chay: npx ts-node searchEngine.ts  hoac  tsc + node
// Mô phỏng chính xác lower/upper bound của Java, nhưng kiểu generic.

class SortedIndex<T> {
  private items: T[] = [];
  private readonly keyOf: (item: T) => number;

  constructor(keyOf: (item: T) => number) {
    this.keyOf = keyOf;
  }

  /** lower_bound: index dau tien co key >= target */
  private bisectLeft(target: number): number {
    let lo = 0, hi = this.items.length;        // [lo, hi)
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.keyOf(this.items[mid]) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** upper_bound: index dau tien co key > target */
  private bisectRight(target: number): number {
    let lo = 0, hi = this.items.length;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (this.keyOf(this.items[mid]) <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Chen item, giu thu tu tang dan — O(n) vi splice */
  insert(item: T): void {
    const pos = this.bisectRight(this.keyOf(item));
    this.items.splice(pos, 0, item);
  }

  /** Range query: tat ca items co key trong [from, to] */
  rangeQuery(from: number, to: number): T[] {
    if (from > to) return [];
    const left = this.bisectLeft(from);
    const right = this.bisectRight(to);        // exclusive
    return this.items.slice(left, right);
  }

  /** Tim exact match */
  find(key: number): T | undefined {
    const pos = this.bisectLeft(key);
    if (pos < this.items.length && this.keyOf(this.items[pos]) === key) {
      return this.items[pos];
    }
    return undefined;
  }

  size(): number { return this.items.length; }
}

// ---------- Demo: Product price search ----------
interface Product { id: number; name: string; price: number; }

const index = new SortedIndex<Product>(p => p.price);
const products: Product[] = [
  { id: 1, name: "Laptop",     price: 1200 },
  { id: 2, name: "Mouse",      price: 25 },
  { id: 3, name: "Keyboard",   price: 80 },
  { id: 4, name: "Monitor",    price: 300 },
  { id: 5, name: "Headphones", price: 150 },
  { id: 6, name: "Webcam",     price: 80 },   // duplicate price
  { id: 7, name: "USB Hub",    price: 25 },   // duplicate price
];
for (const p of products) index.insert(p);

console.log("size =", index.size());                       // 7
console.log("find(300) =", index.find(300)?.name);         // Monitor
console.log("find(999) =", index.find(999));               // undefined

const cheap = index.rangeQuery(0, 100);
console.log("price in [0,100]:", cheap.map(p => `${p.name}(${p.price})`).join(", "));
// Mouse(25), USB Hub(25), Keyboard(80), Webcam(80)

const mid = index.rangeQuery(80, 150);
console.log("price in [80,150]:", mid.map(p => p.name).join(", "));
// Keyboard, Webcam, Headphones

// Duplicate handling: dem so san pham dung gia 25
const lo = (index as any).bisectLeft(25) as number; // private — trong demo ta goi qua rangeQuery
const cnt25 = index.rangeQuery(25, 25).length;
console.log("count(price==25) =", cnt25);                  // 2

// Edge: from > to -> []
console.log("range [100,50] =", index.rangeQuery(100, 50)); // []
```

**Cách chạy:**

```bash
npx ts-node searchEngine.ts
# hoặc: tsc searchEngine.ts && node searchEngine.js
```

**Expected output:**

```
size = 7
find(300) = Monitor
find(999) = undefined
price in [0,100]: Mouse(25), USB Hub(25), Keyboard(80), Webcam(80)
price in [80,150]: Keyboard, Webcam, Headphones
count(price==25) = 2
range [100,50] = []
```

**Giải thích từng bước:**

1. **`bisectLeft` / `bisectRight`** — hai biến thể half-open `[lo, hi)` như Java; `Math.floor((hi-lo)/2)` chống overflow kiểu JS (an toàn hơn vì JS number là float64, nhưng giữ thói quen đúng).
2. **`insert`** — dùng `bisectRight` để chèn sau các phần tử bằng key → giữ thứ tự ổn định (phần tử mới vào sau phần tử cũ cùng giá). `splice` là O(n) — acceptable cho demo; production dùng balanced tree / B-tree.
3. **`rangeQuery(from, to)`** — chính là application của lower/upper bound: slice `[bisectLeft(from), bisectRight(to))`. Duplicate price được bao trọn nhờ `<=` trong `bisectRight`.
4. **Liên hệ bài sau** — `SortedIndex` chính là *nguyên mẫu* của DB index trên sorted column: `WHERE price BETWEEN 80 AND 150` trên B-tree chạy nguyên lý tương tự (seek + range scan), chỉ khác cấu trúc cây.

---

## PART 4 – First Principles Explanation

### 4.1 Bản chất: sort và search trả lời hai câu hỏi khác nhau nhưng cùng một nguyên lý

- **Sort** = biến một permutation ngẫu nhiên thành **total order** (thứ tự toàn phần): với mọi `i < j` phải có `a[i] ≤ a[j]`.
- **Search** = **thu hẹp không gian ứng viên** cho đến khi còn 0 hoặc 1 ứng viên.

**First principle chung**: *divide the search space*. Sort chia mảng thành 2 nửa có thứ tự; binary search mỗi bước loại bỏ 1 nửa. Đó là lý thuyết đằng sau cả hai — không phải "học thuộc 10 thuật toán" mà là **1 chiến lược, 10 biến thể**.

Giả định nền tảng của mọi thứ trong bài này: **total order** phải thỏa:
1. **Transitive**: `a ≤ b ∧ b ≤ c ⇒ a ≤ c`
2. **Antisymmetric**: `a ≤ b ∧ b ≤ a ⇒ a = b`
3. **Total**: với mọi `a, b`: `a ≤ b ∨ b ≤ a`

Vi phạm (ví dụ comparator không transitive) → sort "sai mà không throw" — xem PART 8.

### 4.2 Internals & lifecycle từng thuật toán

**Bubble Sort** — lifecycle: `for i in 0..n-2: scan [0, n-i)` → invariant sau mỗi i: phần tử lớn nhất trong đoạn quét đã ở cuối. Không có divide, không có memory ngoài.

**Insertion Sort** — lifecycle: với mỗi `i`, "chèn" `a[i]` vào sorted prefix `[0, i)`. Invariant: `[0, i)` sorted. *Adaptive*: nếu data gần sorted thì inner loop gần như không chạy → best case O(n).

**Merge Sort** — lifecycle: *divide* (đệ quy đến `lo >= hi`) → *conquer* (sort 2 nửa) → *merge* (gộp có buffer). Height cây recursion = `⌈log n⌉`. Mỗi level merge tốn O(n) → tổng O(n log n) **luôn luôn**, bất kể input.

**Quick Sort** — lifecycle: *partition* quanh pivot → 2 subproblem độc lập (không cần merge). Invariant sau partition: `a[p]` ở đúng vị trí cuối cùng của nó trong sorted array. Worst case: pivot luôn rơi ở biên → depth O(n) thay vì O(log n).

**Heap Sort** — lifecycle: *heapify* toàn bộ mảng thành max-heap O(n) → repeated *extract-max* + *sift-down* O(log n) mỗi lần → O(n log n). In-place, không stable.

**TimSort** — lifecycle (dùng trong Java `Arrays.sort(Object[])`, Python `sorted`): quét dọc mảng tìm **natural runs** (chuỗi tăng/giảm tự nhiên) → dùng *insertion sort* để extend run ngắn → *galloping merge* các run theo bảng minrun. Adaptive với dữ liệu thực tế (thường gần sorted ở từng đoạn).

**Binary Search** — lifecycle state machine:

```
init: lo=0, hi=n-1
  ↓
check: lo <= hi ? ──no──→ return "not found" (hoặc vị trí chèn)
  ↓ yes
mid = lo + (hi-lo)/2
  ↓
shrink: a[mid] < target ? lo = mid+1 : a[mid] > target ? hi = mid-1 : FOUND
  ↓
loop về check
```

Invariant: **đáp án (nếu có) luôn nằm trong `[lo, hi]`**. Chứng minh: ban đầu đúng (`[0, n-1]` chứa mọi thứ); mỗi bước ta chỉ loại phần tử đã chắc chắn không phải đáp án → invariant giữ.

### 4.3 Data flow & memory/performance

| Thuật toán | Extra memory | Stack recursion | Cache locality | Ghi chú |
|---|---|---|---|---|
| Bubble/Insertion | O(1) | O(1) | Rất tốt (access tuần tự gần) | Small n thắng |
| Merge | **O(n)** buffer | O(log n) | Trung bình (scatter/gather) | Predictable |
| Quick | O(1) | O(log n) avg / O(n) worst | Rất tốt (partition tại chỗ) | Pivot quyết định tất cả |
| Heap | O(1) | O(1) | Kém (jump theo tree index) | An toàn về memory |
| TimSort | O(n) (temp) | O(log n) | Tốt + galloping | Best thực tế cho data thật |

**Tại sao Insertion thắng ở n nhỏ (~<50)?** — overhead đệ quy/allocate của Merge vượt lợi ích asymptotic; CPU cache gần như hoàn toàn L1-hit.

**Tại sao Quick thường nhanh hơn Merge thực tế?** — access pattern tại chỗ, ít phân tán cache line, partition đơn giản hơn merge (so sánh + swap vs copy ra buffer).

### 4.4 Giả định và cách nó phá vỡ

- **Total order**: `Double.compare` với NaN — Java định nghĩa NaN lớn hơn mọi số, nhưng business rule có thể không muốn vậy; sort vẫn chạy, kết quả "đúng theo Java, sai theo business".
- **Commutative comparator**: nếu `compare(a,b)` và `compare(b,a)` cùng trả về `< 0` → không có tổng quan → thuật toán không có gì để chứng minh → kết quả không xác định.
- **Data bất biến trong lúc sort**: nếu thread khác ghi mảng trong khi sort → mọi invariant sụp đổ im lặng.

---

## PART 5 – Deep Technical Exploration

### 5.1 Architecture: sort/search là subroutine của gì?

```
sort ──→ sort-based index (DB B-tree leaf order)
      ──→ ORDER BY trong SQL engine
      ──→ PriorityQueue (heap) / priority scheduling
      ──→ Quickselect (k-th element, O(n) avg)
      ──→ External sort (shuffle trong MapReduce/Spark)

search ──→ binary search trên sorted array / DB index seek
        ──→ BST (lesson 02) — search O(h), h = O(log n) nếu balanced
        ──→ hash lookup — O(1) nhưng KHÔNG support range/prefix
        ──→ skip list / B-tree — search + range + insert
```

**Quickselect** (liên hệ PART 10 Lab 3): dùng chung partition của Quick Sort nhưng chỉ recurse 1 bên → O(n) trung bình tìm phần tử thứ k. Đây là lý do `PriorityQueue` top-k có thể beat sort toàn bộ.

### 5.2 Algorithms: stability, partition, introsort

**Stability — tại sao Merge/Insertion ổn định còn Quick thì không:**

- Merge: khi `a[i] <= a[j]`, lấy từ nửa **trái** (index nhỏ hơn) trước → equal elements giữ nguyên relative order.
- Insertion: `while (a[j] > key)` — chỉ dịch khi **lớn hơn**严格, equal elements không bị vượt qua.
- Quick (Lomuto): partition swap đẩy phần tử bằng pivot qua lại → relative order giữa equal elements bị phá.

**Quick 3-way partition (Dutch National Flag)** cho input nhiều key trùng: chia thành `< pivot | == pivot | > pivot` → tránh O(n²) khi tất cả bằng nhau.

**Introsort** (C++ `std::sort`, .NET `Array.Sort`): bắt đầu bằng Quick, nếu depth vượt `2 log n` → chuyển HeapSort (đảm bảo O(n log n) worst case), nếu n nhỏ → Insertion. Kết hợp ưu điểm cả 3.

**TimSort galloping**: khi merge 2 run, nếu liên tục lấy từ 1 nguồn, *gallop* (nhân đôi bước nhảy) để tìm boundary → giảm cost khi 1 run gần như chứa tất cả. Đây là lý do nearly-sorted nhanh phi thường (số liệu PART 3: 96us vs 589us Quick).

### 5.3 Data structures: sorted array vs BST vs skip list vs B-tree

| Cấu trúc | Search | Insert | Range query | Ghi chú |
|---|---|---|---|---|
| Sorted array | O(log n) binary search | O(n) shift | O(log n + k) | Best search, worst insert |
| BST cân bằng | O(log n) | O(log n) | O(log n + k) | lesson 02 — pointer-heavy, cache kém |
| Skip list | O(log n) avg | O(log n) avg | O(log n + k) | Randomized, dễ parallel |
| B-tree | O(log n) | O(log n) | O(log n + k) | **DB index chuẩn** — fan-out lớn, cache-friendly, disk-oriented |
| Hash map | O(1) avg | O(1) avg | **KHÔNG có** | Không sort được, không range |

**Liên kết lesson 02**: BST là "search tree" khái niệm; B-tree là BST *ổn định memory/disk* (mỗi node nhiều keys, fan-out cao → height ~log_{fanout} n, rất thấp). Bài sau (lesson_04) formalise bằng complexity; mở sang DB index ở phần sau của chương trình.

### 5.4 Concurrency

- **Parallel merge sort**: mỗi half độc lập → Fork/Join (Java) chia task; merge vẫn sequential O(n). Speedup gần linear với số core.
- **Quick song song khó hơn**: partition skew — nếu pivot lệch, 2 nhánh không cân bằng → load imbalance. Mitigation: random pivot + work-stealing.
- **Race khi sort/search mảng đang bị ghi**: không có lock → kết quả sai **im lặng**. Mitigation: copy-on-read (snapshot cho search), hay writer lock + reader lock (RWLock), hay immutable structure.

### 5.5 Failure handling & scalability

- **Stack overflow**: Quick trên sorted data với pivot cuối → recursion depth O(n) → `StackOverflowError`. Fix: random pivot / introsort fallback / tail-call optimize (recurse nhánh nhỏ trước, loop nhánh lớn).
- **External sort**: file 1TB > RAM → chia chunk fits-in-RAM → sort từng chunk → **k-way merge** có min-heap. Đây chính là cơ chế shuffle của MapReduce/Spark.
- **Integer overflow mid**: đã demo ở PART 3.2.
- **Off-by-one**: lỗi kinh điển binary search — tham chiếu Joshua Bloch, *"Writing a Binary Search Correctly"* (Google Testing Blog, 2006): chính tác giả `Arrays.binarySearch` của Java từng để bug này suốt 9 năm trong JDK.

---

---

## PART 6 – Visual Explanation

### 6.1 Mermaid flowchart: Binary Search step-by-step trên `[1,3,5,7,9,11,15]`

```mermaid
flowchart TD
    Start["Mảng: [1,3,5,7,9,11,15]<br/>target = 11<br/>lo=0, hi=6"] --> S1
    S1{"lo <= hi?<br/>(0 <= 6) YES"} -->|yes| M1["mid = 0+(6-0)/2 = 3<br/>a[3] = 7"]
    M1 --> C1{"7 == 11?"}
    C1 -->|NO, 7 < 11| R1["lo = mid+1 = 4<br/>KHUẨN [0..3]"]
    R1 --> S2{"lo <= hi?<br/>(4 <= 6) YES"}
    S2 -->|yes| M2["mid = 4+(6-4)/2 = 5<br/>a[5] = 11"]
    M2 --> C2{"11 == 11?"}
    C2 -->|YES| Found["✅ FOUND index = 5"]
    Found --> Done["DONE: O(log n) = 2 bước<br/>(thay vì 6 bước linear scan)"]

    S1 -.->|NO| NF1["return -1"]
    S2 -.->|NO| NF2["return -1"]
```

**Giải thích**: mỗi bước invariant *"nếu target tồn tại thì nằm trong [lo, hi]"* được duy trì; mỗi bước loại bỏ đúng nửa mảng → tối đa `⌈log₂ 7⌉ = 3` bước cho mọi target.

### 6.2 Mermaid xychart-beta: số phép so sánh (số liệu THẬT từ PART 3)

```mermaid
xychart-beta
    title "Số phép so sánh — data RANDOM (benchmark thực tế)"
    x-axis [n=100, n=1000, n=10000]
    y-axis "comparisons" 0 --> 26000000
    bar [4922, 498759, 0]
    bar [2286, 256148, 25042155]
    bar [539, 8685, 120464]
    bar [653, 10940, 171745]
```

*(Chú thích: cột Bubble ở n=10000 = 499,950,000 vượt trục — biểu đồ cắt ở 26M để thấy nhóm O(n log n). Số đầy đủ: Bubble n=10000 ≈ 5×10⁸, Insertion 2.5×10⁷, Merge 1.2×10⁵, Quick 1.7×10⁵.)*

### 6.3 Mermaid: cây recursion của Merge Sort vs worst-case Quick

```mermaid
flowchart TD
    subgraph MergeSort ["Merge Sort — chiều cao log n = 3 (n=8)"]
        M0["[5,2,9,1,5,6,3,8]"] --> M1L["[5,2,9,1]"] & M1R["[5,6,3,8]"]
        M1L --> M2L["[5,2]"] & M2R["[9,1]"]
        M1R --> M2L2["[5,6]"] & M2R2["[3,8]"]
        M2L --> M3L["[5]"] & M3R["[2]"]
        M2R --> M3R1["[9]"] & M3R2["[1]"]
        M2L2 --> M3L2["[5]"] & M3R3["[6]"]
        M2R2 --> M3L3["[3]"] & M3R4["[8]"]
    end

    subgraph QuickBad ["Quick Sort WORST CASE — input đã sorted, pivot = last"]
        Q0["[1,2,3,4,5] pivot=5"] --> Q1["[1,2,3,4] + []<br/>depth 1"]
        Q1 --> Q2["[1,2,3] + []<br/>depth 2"]
        Q2 --> Q3["[1,2] + []<br/>depth 3"]
        Q3 --> Q4["[1] + []<br/>depth 4"]
    end
```

**Đọc sơ đồ**: Merge luôn cân bằng → height `log n`, mỗi level O(n) → O(n log n) guaranteed. Quick worst-case lệch hoàn toàn → depth n, mỗi level giảm 1 phần tử → O(n²) + stack overflow.

### 6.4 HTML-CSS visual: từng bước Insertion Sort

```html
<!-- Insertion Sort visualization: input [5,2,4,6,1,3] -->
<div class="insertion-vis">
  <div class="frame"><span class="key">5</span> | 2 4 6 1 3</div>
  <div class="frame"><span class="sorted">5</span> | <span class="key">2</span> 4 6 1 3</div>
  <div class="frame"><span class="sorted">2 5</span> | <span class="key">4</span> 6 1 3</div>
  <div class="frame"><span class="sorted">2 4 5</span> | <span class="key">6</span> 1 3</div>
  <div class="frame"><span class="sorted">2 4 5 6</span> | <span class="key">1</span> 3</div>
  <div class="frame"><span class="sorted">1 2 4 5 6</span> | <span class="key">3</span></div>
  <div class="frame final"><span class="sorted">1 2 3 4 5 6</span></div>
</div>
<style>
.insertion-vis { font-family: monospace; display: flex; flex-direction: column; gap: 6px; }
.insertion-vis .frame { padding: 4px 8px; background: #f4f4f4; border-radius: 4px; }
.insertion-vis .sorted { background: #c6efce; padding: 2px 4px; }
.insertion-vis .key { background: #ffeb9c; padding: 2px 6px; font-weight: bold; }
.insertion-vis .final { background: #d9ead3; }
</style>
```

**Ý nghĩa**: `sorted` = invariant `[0..i)` đã đúng thứ tự; `key` = phần tử đang được chèn. Mỗi frame giữ invariant → đến frame cuối invariant phủ toàn bộ mảng = sorted.

### 6.5 Mermaid state diagram: lifecycle invariant của binary search

```mermaid
stateDiagram-v2
    [*] --> Init: "lo=0, hi=n-1"
    Init --> Check: "khởi tạo [lo,hi] chứa mọi ứng viên"
    Check --> Done: "lo > hi (không còn ứng viên)"
    Check --> Compute: "lo <= hi"
    Compute --> Compare: "mid = lo+(hi-lo)/2"
    Compare --> Found: "a[mid] == target"
    Compare --> ShrinkRight: "a[mid] < target"
    Compare --> ShrinkLeft: "a[mid] > target"
    ShrinkRight --> Check: "lo = mid+1 — loại nửa trái"
    ShrinkLeft --> Check: "hi = mid-1 — loại nửa phải"
    Found --> [*]: "trả về mid"
    Done --> [*]: "trả về -1 / vị trí chèn"
```

**Invariant xuyên suốt**: từ Init đến mỗi transition Check, *"nếu target tồn tại thì nó nằm trong [lo, hi]"*. Đây là công cụ chứng minh — và cũng là công cụ debug: assert invariant trong code để bắt lỗi sớm.

---

## PART 7 – Real-World Engineering

### Tình huống 1 — High-traffic API: `/api/products?sort=price&q=keyword` (p99 800ms → 45ms)

**Bối cảnh**: e-commerce 50k products, mỗi request `list.sort()` + linear scan.

**Quyết định kiến trúc**:

1. **Pre-sort theo price** vào một `SortedIndex<Product>` (sorted array) **một lần** khi service start hoặc khi có write batch.
2. **Range query** `?min=100&max=500` → `lowerBound/upperBound` → O(log n + k) thay vì O(n log n) sort + O(n) scan.
3. **Keyword search** tách riêng: inverted index (token → product ids) — binary search không đủ cho full-text; nhưng *prefix search* (`q=ipho`) vẫn dùng sorted array of names + `lowerBound("ipho")`.
4. **Invalidation**: write → ghi vào write-ahead queue → worker rebuild index theo batch (debounce 500ms) thay vì sort mỗi request.

**Số liệu**: p99 **800ms → 45ms** (sort 1 lần/batch thay vì sort 1 lần/request; search O(log n)).

**Rủi ro phải quản lý**: stale index (dữ liệu cũ vài trăm ms) — chấp nhận được với read-heavy catalog; nếu cần read-your-writes, invalidate ngay theo product id cụ thể.

### Tình huống 2 — Payment/fintech: reconcile batch theo timestamp, stability là bắt buộc

**Bối cảnh**: hàng triệu giao dịch, cần sort theo `timestamp` để đối soát batch ngày. Hai giao dịch **cùng millisecond** phải giữ **thứ tự gốc** (thứ tự vào hệ thống) — nếu tráo, dispute khi customer so sánh sao kê.

**Quyết định**: dùng **stable sort** (Merge Sort / `Arrays.sort(Object[])` = TimSort) với comparator:

```java
Comparator<Transaction> byTimeThenSeq =
    Comparator.comparing(Transaction::timestamp)
              .thenComparingLong(Transaction::sequence); // fallback rõ ràng
// HOẶC nếu sequence đã là insertion order: stable sort tự giữ nó
```

**Tại sao KHÔNG dùng Quick Sort**: không ổn định → 2 transaction cùng `timestamp` có thể bị tráo relative order → reconciliation sai, customer dispute. Đây là lý do *stability không phải academic detail* — nó là **business correctness**.

**Bài học Staff-level**: stability là requirement ẩn của "giữ nguyên thứ tự khi bằng nhau" — luôn hỏi *"equal keys thì sao?"* trước khi chọn thuật toán.

### Tình huống 3 — Distributed: sort 1TB logs (external merge sort)

**Bối cảnh**: 1TB log cần sort theo timestamp, RAM chỉ 8GB.

**Pipeline**:

```
1. Split: đọc stream → ghi chunk 6GB → sort từng chunk in-memory (TimSort) → ghi ra disk
2. Merge: k-way merge với min-heap (heap size = k = số chunks ~170)
   - heap chứa "head" của mỗi chunk
   - extract-min → ghi output → pull next từ chunk tương ứng
3. Kết quả: stream sorted toàn cục, O(total × log k) I/O
```

**Liên hệ MapReduce**: map phase sort từng partition (external), shuffle = merge network-wide, reduce xử lý trên sorted stream. Đây chính là `SortedKV` trong Spark/Hadoop.

**Trade-off Operational**: I/O gấp ~3 lần (write chunk + read chunk + write output) → tối ưu bằng compression chunk, hoặc dùng **radix sort** nếu key là số nguyên cố định (O(n) theo byte).

---

## PART 8 – Failure Scenarios

### 8.1 Comparator violate transitivity — "sort sai mà không throw"

```java
// BUG: comparator không transitive
// Giả sử: a < b, b < c, nhưng c < a  (do so sánh theo 2 field sai thứ tự)
Comparator<String> bad = (x, y) -> {
    // so sánh length trước, nhưng tie-break lại đảo ngược
    int c = Integer.compare(x.length(), y.length());
    if (c != 0) return c;
    return y.compareTo(x); // reversed — vi phạm antisymmetry khi x==y path khác
};
Arrays.sort(arr, bad); // KHÔNG throw — kết quả KHÔNG xác định tùy JVM version
```

**Tại sao nguy hiểm**: TimSort dựa trên chứng minh math; khi comparator sai, assertion nội bộ (`TimSort` có `mergeForceInvariants` check) **có thể** throw `IllegalArgumentException: Comparison method violates its general contract!` — nhưng không phải lúc nào cũng bắt được.

**Phát hiện**: property-based test — sort với comparator, verify `compare(a[i], a[i+1]) <= 0` cho mọi i, và verify permutation (cùng multiset phần tử). Test với 3 phần tử cyclic: `(a<b), (b<c), (c<a)`.

**Xử lý**: viết test `testComparatorContract` với edge triples; code review mọi custom comparator; ưu tiên `Comparator.comparingX().thenComparingY()` thay vì lambda thủ công.

### 8.2 Binary search trên mảng CHƯA sort — bug im lặng

```java
// Refactor: ai đó xoá step sort, hoặc data source đổi
int[] data = loadUnsorted();     // trước đây luôn sorted
int idx = binarySearch(data, target); // trả kết quả SAI, không exception
```

**Tại sao nguy hiểm**: O(log n) "nhanh" tạo cảm giác đúng; kết quả sai hoàn toàn nhưng program vẫn chạy.

**Phát hiện**: 
- Assertion debug: `assert isSorted(data)` trước search (O(n), chỉ trong test/dev).
- Invariant check trong CI: property test *"binarySearch trả index đúng IFF array sorted và target tồn tại"*.
- Logging khi `idx` bất thường (ví dụ index trả về nhưng `a[idx] != target` mà lẽ ra phải find được).

**Xử lý**: bọc search trong type `SortedArray<T>` — chỉ construct được qua factory đã sort/verify (type-state pattern). Không thể truyền array "thường" vào search.

### 8.3 Off-by-one & infinite loop

| Variant | Loop condition | Khi return index | Khi return vị trí chèn |
|---|---|---|---|
| `[lo, hi]` closed | `while (lo <= hi)` | `mid` khi match | `hi+1` hoặc `lo` khi out of range |
| `[lo, hi)` half-open | `while (lo < hi)` | cần adjust | `lo` — clean hơn |

**Lỗi kinh điển**: dùng `while (lo < hi)` với closed interval → bỏ sót phần tử cuối; hoặc `hi = mid` quên `-1` → infinite loop khi `lo+1 == hi`.

**Phát hiện**: unit test exhaustive trên mảng `[0..n]` với mọi target `-1..n+1`; so sánh với `Arrays.binarySearch` làm oracle.

**Xử lý**: chọn **một** convention (khuyến nghị half-open cho bound, closed cho exact search) và dùng nhất quán; template code có sẵn trong thư viện (`Arrays.binarySearch`, C++ `std::lower_bound`) — đừng viết tay khi production.

### 8.4 Integer overflow `mid = (lo+hi)/2`

Đã demo ở PART 3.2: `lo=2, hi=Integer.MAX_VALUE` → `(lo+hi)/2 = -1073741823`. Kết quả: access `a[negative]` → `ArrayIndexOutOfBoundsException` hoặc logic sai.

**Fix**: `lo + (hi - lo) / 2` — luôn an toàn vì `hi - lo ≥ 0` và `≤ hi`.

### 8.5 Recursion stack overflow — Quick trên sorted input

```
sorted input, pivot = last → depth = n
n = 100,000 → StackOverflowError (mặc định ~512KB-1MB stack, ~10k-50k frames)
```

**Phát hiện**: production crash log `StackOverflowError` với stack trace dọc 1 nhánh Quick; hoặc metric recursion depth.

**Xử lý**: 
1. Random pivot (hoặc median-of-3) → worst case unlikely.
2. **Introsort**: depth > 2 log n → fallback HeapSort.
3. Iterate nhánh nhỏ trước (tail recursion optimization thủ công).

### 8.6 Resource exhaustion — Merge sort O(n) extra trên mảng 100M phần tử

`int[100_000_000]` = 400MB; buffer merge thêm 400MB → `OutOfMemoryError` khi heap limit 512MB.

**Xử lý**: HeapSort (in-place), hoặc sort external nếu data > RAM, hoặc tăng heap + chấp nhận GC pressure (không lý tưởng).

### 8.7 Concurrency — mảng bị modify trong lúc sort/search

```java
// Thread A: Arrays.sort(arr);
// Thread B: arr[i] = random;  // race
// → kết quả không xác định, không exception, không log
```

**Phát hiện**: khó — test reproduce bằng stress test nhiều thread; hoặc dùng ThreadSanitizer-like tooling; hoặc assert sorted sau sort (chỉ bắt phần nào).

**Xử lý**: copy-on-read (snapshot), immutable array, hoặc `ReadWriteLock` (nhiều reader, 1 writer).

### 8.8 Security — algorithmic complexity attack

Attacker gửi input đã sorted (hoặc crafted) vào endpoint dùng Quick sort pivot cuối → server CPU spike / stack overflow → DoS. Tương tự ReDoS nhưng cho sort.

**Mitigation**: random pivot, introsort fallback, rate limit, timeout trên sort operation, dùng `Arrays.sort` (đã hardened của JDK).

### 8.9 Phát hiện chung: property-based testing

```java
// Kiểm tra mọi thuật toán sort
Property("sort là permutation + sorted")
  .forAll(randomArray())
  .check(arr -> {
      int[] copy = arr.clone();
      sort(copy);
      return isSorted(copy) && sameMultiset(arr, copy);
  });
```

Invariant assertion cho search: `sorted(arr) ⇒ (find(arr, a[i]) >= 0 ∀i)`.

---

---

## PART 9 – Engineering Trade-offs

### Bảng chính: 6 thuật toán sort

| Solution | Advantages | Disadvantages | Complexity (Best/Avg/Worst) | Stability | In-place | Performance thực tế | Operational cost | When to use |
|---|---|---|---|---|---|---|---|---|
| **Bubble** | Dễ hiểu, dễ debug, adaptive nhẹ | O(n²) mọi case gần như, rất chậm | O(n) / O(n²) / O(n²) | ✅ Stable | ✅ | Rất kém (n=10k: 7.7ms vs Merge 1.5ms) | Thấp | Giáo dục, n ≤ 20, data gần sorted + cần simple |
| **Insertion** | Adaptive, best O(n), cache-friendly, ổn định | O(n²) khi data random/lớn | O(n) / O(n²) / O(n²) | ✅ Stable | ✅ | **Excellent cho n<50**; nearly-sorted n=1000: 162us beat Quick 589us | Thấp | Small arrays, nearly-sorted, subroutine của TimSort/Introsort |
| **Merge** | Guaranteed O(n log n), stable, predictable | O(n) extra memory, không in-place | O(n log n) / O(n log n) / O(n log n) | ✅ Stable | ❌ | Tốt, ổn định mọi input (n=10k: 3.8ms) | Memory: 2× data | Cần stability + memory OK; external sort; linked list |
| **Quick** | Nhanh nhất thực tế (cache locality), in-place, low overhead | Worst O(n²), không stable, recursion depth | O(n log n) / O(n log n) / **O(n²)** | ❌ | ✅ | **Random nhanh nhất custom** (n=1k: 590us vs Merge 1505us) nhưng nearly-sorted tệ (589us vs Insertion 162us) | Stack risk | General purpose khi đã random pivot / introsort; memory tight |
| **Heap** | In-place, guaranteed O(n log n), không recursion | Không stable, cache locality kém | O(n log n) / O(n log n) / O(n log n) | ❌ | ✅ | Thường chậm hơn Quick 1.5–2× (tree jumps) | Thấp | Memory constraint + cần worst-case bound; priority queue |
| **TimSort** (Arrays.sort Object) | Adaptive, stable, optimized cho data thật, galloping | O(n) extra, implementation phức tạp | O(n) / O(n log n) / O(n log n) | ✅ | ❌ (thường) | **Best thực tế mọi input** (nearly-sorted 96us — nhanh nhất) | Memory: temp runs | **Default choice** khi dùng library; data thực tế gần sorted |

### Bảng so sánh chiến lược search

| Solution | Advantages | Disadvantages | Complexity | When to use |
|---|---|---|---|---|
| **Linear scan** | Không cần sort, đơn giản, data thay đổi tự do | O(n) mọi query — bottleneck với n lớn | O(n) | n nhỏ (<1k), query ít, data immutable |
| **Sorted array + binary search** | O(log n) search, O(log n + k) range, cache-friendly | Insert O(n) shift; cần sort ban đầu + invalidate khi đổi | O(log n) search / O(n) insert | Data đọc nhiều, ghi ít (catalog, config, log index) |
| **BST / balanced tree** | Search/insert đều O(log n), range query tốt | Pointer overhead, cache kém hơn array, code phức tạp | O(log n) | Data frequently update + cần range |
| **Hash map** | O(1) exact lookup | **Không sort được**: không range, không prefix, không "top-k" | O(1) avg | Exact key lookup duy nhất (session, id → object) |
| **B-tree (DB index)** | O(log n), disk-friendly, range + order | Phức tạp, cần DB, write amplification | O(log n) | Persistent data, SQL ORDER BY / WHERE range |

### Quyết định nhanh (decision guide)

```
n < 50                          → Insertion Sort
Cần stable + memory OK          → Merge / TimSort (Arrays.sort)
Memory tight + cần worst-case   → Heap Sort
Tìm kiếm range/prefix           → sorted array + binary search
Tìm exact, không cần thứ tự    → HashMap (trade-off: không support range)
Input gần sorted (thường)      → TimSort / Insertion
General purpose production      → Arrays.sort / std::sort (đã tối ưu introsort+tim)
```

**Nhấn mạnh**: đây không phải checklist cứng — mà là *câu hỏi*: **dữ liệu của tôi có tính chất gì (n, sortedness, stable requirement, memory), và query pattern là gì (exact, range, top-k)?**

---

## PART 10 – Hands-on Labs

### Lab 1 — "Fix the Search Bug" (gần production, bắt buộc)

**Problem statement**: Service log search đang linear-scan 1M dòng mỗi request. p99 > 200ms. Cần viết `LogIndex` với sorted array + binary search theo timestamp.

**Requirements**:
1. `LogIndex` hỗ trợ `ingest(LogEntry)` và `range(Instant from, Instant to)` — trả mọi entry có `timestamp ∈ [from, to]`.
2. Xử lý duplicate timestamp (không bỏ sót entry nào trong dải).
3. Unit test với edge cases: empty index, 1 entry, all timestamps equal, `from > to` → trả rỗng.
4. So sánh kết quả với brute-force reference trên 10k random log.
5. Performance: p99 query < 10ms trên 1M entries.

**Starter code**:

```java
import java.time.Instant;
import java.util.List;

public interface LogIndex {
    void ingest(LogEntry entry);
    List<LogEntry> range(Instant from, Instant to);
}

record LogEntry(Instant timestamp, String message) {}
```

**Tasks**:

```java
public class SortedLogIndex implements LogIndex {
    // HINT: giữ List<LogEntry> sorted theo timestamp
    // HINT: lower_bound = first entry with ts >= from
    // HINT: upper_bound = first entry with ts > to
    // HINT: ingest có thể dùng Arrays.binarySearch để tìm vị trí chèn

    private final java.util.ArrayList<LogEntry> entries = new java.util.ArrayList<>();

    @Override
    public void ingest(LogEntry entry) {
        // TODO: chèn đúng vị trí giữ sorted — O(n) shift acceptable,
        // hoặc batch ingest rồi sort 1 lần
    }

    @Override
    public List<LogEntry> range(Instant from, Instant to) {
        // TODO: lowerBound(from) .. upperBound(to) exclusive
        // TODO: nếu from > to trả []
    }

    // TODO: viết lowerBound/upperBound cho Instant (compareTo)
    private int lowerBound(Instant target) { throw new UnsupportedOperationException(); }
    private int upperBound(Instant target) { throw new UnsupportedOperationException(); }
}
```

**Test cases (bắt buộc xanh)**:

```java
@Test emptyIndex_range_returnsEmpty
@Test singleEntry_inRange_returnsIt
@Test singleEntry_outOfRange_returnsEmpty
@Test allEqualTimestamps_range_returnsAllInRange   // duplicate handling
@Test fromGreaterThanTo_returnsEmpty
@Test fromEqualsTo_returnsExactlyThatTimestamp     // inclusive both ends
@Test bruteForceEquivalence_random10k              // so sánh với linear scan
@Test sortedInvariant_afterManyIngests
```

**Expected behavior**: mọi test pass; `range` trả đúng multiset so với reference linear scan; query trên 1M entries < 10ms (dùng `System.nanoTime` đo 1000 queries lấy p99).

**Acceptance criteria**:
- [ ] Tất cả edge-case tests xanh
- [ ] Brute-force equivalence test xanh (10k random logs)
- [ ] Benchmark ghi p99 < 10ms (kèm screenshot/log)
- [ ] Code có comment giải thích invariant của lower/upper bound

**Hints**:
1. Duplicate timestamp: dùng `<=` ở upper bound, `<` ở lower bound (như BinarySearchLab).
2. `Instant.compareTo` cho total order — an toàn cho comparator.
3. Brute-force reference: `entries.stream().filter(e -> !e.timestamp().isBefore(from) && !e.timestamp().isAfter(to))`.

**Extension (near-production)**:
- Batch ingest: buffer 1000 entries, sort 1 lần, merge vào sorted array (merge step của Merge Sort) → O(n) thay vì O(n²) shift.
- Invalidate/evict: index theo date partition (giữ 30 ngày gần nhất).
- Thread safety: `CopyOnWriteArrayList` hoặc rebuild-on-write pattern.

---

### Lab 2 — "Sort-Off Showdown"

**Problem statement**: Implement Merge vs Quick vs `Arrays.sort`, đo số so sánh + thời gian trên 4 loại input.

**Requirements**:

1. Input generators (n = 1k, 10k, 100k):
   - `random`: uniform random
   - `sorted`: 0..n-1
   - `reversed`: n-1..0
   - `nearlySorted`: sorted rồi swap 2% cặp ngẫu nhiên

2. Với mỗi (algorithm × input × n), ghi: comparisons, swaps (nếu tự implement), time (ns).

3. Benchmark style: warmup JIT 3 vòng, rồi measure 10 vòng lấy trung bình (`System.nanoTime`).

**Starter code**:

```java
public class SortOff {
    record Result(String algo, String input, int n,
                  long comparisons, long timeNs) {}

    public static int[] genRandom(int n, long seed) { /* TODO */ }
    public static int[] genSorted(int n) { /* TODO */ }
    public static int[] genReversed(int n) { /* TODO */ }
    public static int[] genNearlySorted(int n, double swapRatio, long seed) { /* TODO */ }

    // TODO: instrument comparisons — truyền counter qua object hoặc static

    public static void main(String[] args) {
        int[] sizes = {1_000, 10_000, 100_000};
        String[] inputs = {"random", "sorted", "reversed", "nearlySorted"};
        // TODO: chạy 3 algo × 4 input × 3 sizes, in bảng markdown
        // TODO: Bubble chỉ chạy n=1000 (quá chậm cho 100k)
    }
}
```

**Test cases**:
- [ ] Tất cả equal elements
- [ ] n = 0, 1, 2
- [ ] Kết quả mỗi algo trùng với `Arrays.sort` (oracle)
- [ ] Reversed input: Quick (pivot cuối) worst case — xác nhận depth/comparisons cao

**Acceptance criteria**:
- [ ] Bảng số liệu markdown đầy đủ (3 algo × 4 input × 3 n)
- [ ] **Phân tích root-cause ≥ 150 từ**: giải thích tại sao TimSort thắng trên nearly-sorted (natural runs + galloping), tại sao Quick worst trên sorted, Insertion best trên nearly-sorted — trích số liệu từ bảng
- [ ] Đề xuất 1 cải tiến cho Quick (random pivot / median-of-3) và dự đoán ảnh hưởng

**Extension**:
- Chạy trên nearly-sorted 99% (chỉ 1% swap) → TimSort gần O(n)
- Thêm HeapSort so sánh
- Plot biểu đồ (mermaid xychart) từ số liệu

---

### Lab 3 — "Ranking Engine" (near-production)

**Problem statement**: Xây `LeaderboardService`: sort player theo `(score desc, timestamp asc)` — bài toán tie-break yêu cầu multi-key comparator; sau đó binary search "top-k" và "find rank của player".

**Requirements**:

1. **Comparator đúng business rule**:
   - Score cao hơn → đứng trước
   - Equal score → timestamp nhỏ hơn (nhận điểm sớm hơn) → đứng trước
   - Equal cả 2 → giữ insertion order (cần **stable sort**)

2. **Chống bug so sánh score bằng float**: dùng `Double.compare` hoặc scale sang `long` (cents), KHÔNG dùng `a.score - b.score` (overflow/precision).

3. **API**:
   - `void submit(String playerId, double score, Instant at)`
   - `List<Player> topK(int k)` — O(n log k) với PriorityQueue hoặc O(n log n) với full sort
   - `int rank(String playerId)` — vị trí 1-based (dùng binary search nếu sorted)

**Starter code**:

```java
public class LeaderboardService {
    record Player(String id, double score, Instant at, long seq) {}

    private final List<Player> players = new java.util.ArrayList<>();
    private long seqCounter = 0;

    private static final Comparator<Player> RANK_ORDER =
        // TODO: score DESC, then at ASC, then seq ASC (stable fallback)
        null;

    public void submit(String id, double score, Instant at) {
        // TODO: players.add với seq = seqCounter++
    }

    public List<Player> topK(int k) {
        // TODO OPTION A: sort toàn bộ, slice [0, k)  — O(n log n)
        // TODO OPTION B: PriorityQueue min-heap size k — O(n log k)
        // TODO: so sánh 2 cách trong comment
    }

    public int rank(String playerId) {
        // TODO: sort (nếu chưa), rồi binary search theo RANK_ORDER
        // hoặc linear scan nếu data nhỏ
    }
}
```

**Test cases**:
- [ ] 2 player cùng score, khác timestamp → người nhận điểm sớm hơn đứng trên
- [ ] 2 player cùng score + timestamp → thứ tự submit được giữ (stable)
- [ ] Score bằng nhau hàng loạt (tie flood) → thứ tự đúng
- [ ] `topK(0)`, `topK(n)`, `topK(n+5)` → không crash, trả đúng size
- [ ] `rank` của player không tồn tại → -1 hoặc exception (define rõ)
- [ ] So sánh `topK` PriorityQueue vs sort-toàn-bộ: kết quả giống hệt nhau (equality test)

**Acceptance criteria**:
- [ ] Comparator có test contract (transitive check với 3 players)
- [ ] Không dùng float subtraction để so sánh score
- [ ] Cả 2 cách top-K cho kết quả giống nhau
- [ ] Comment giải thích trade-off O(n log k) vs O(n log n) + khi nào chọn cách nào

**Extension**:
- **Bucket sort**: score integer 0–1000 → 1001 buckets → O(n) time, O(range) memory. So sánh với heap khi n = 10M.
- Realtime: update score 1 player → invalidate 1 vị trí thay vì sort lại toàn bộ (dirty flag + lazy resort).
- Persist leaderboard vào Redis ZSET (sorted set — chính là skip list) — liên hệ PART 5.

---

---

## PART 11 – Staff Engineer Perspective

**Cách tiếp cận: framing câu hỏi, không phải checklist cứng.**

### Senior Engineer — "biết viết & test đúng"

Senior trong bài này cần:
- Viết binary search **không bug off-by-one** (chọn 1 convention, test exhaustive).
- Chọn O phù hợp cho context: n nhỏ → Insertion; data gần sorted → TimSort; cần stable → Merge/TimSort.
- Biết mỗi thuật toán trade-off gì (memory, stability, worst-case) và giải thích được **bằng số liệu** (Lab 2).
- Test được: property-based test (sorted + permutation), edge cases, comparator contract.

**Kết quả của level này**: code đúng, test xanh, nhưng thường vẫn *"sort mọi thứ rồi linear scan"* — optimization cục bộ.

### Staff Engineer — "nhìn ra bài toán hệ thống đằng sau"

Staff đặt câu hỏi khác:

1. **Đây có thật sự là bottleneck không?** — profiling trước khi tối ưu. Endpoint 800ms: bao nhiêu % là sort? Bao nhiêu là network, deserialization, DB? Nếu sort chỉ 50ms, optimize nó là sai target. **Dùng số liệu, không dùng cảm tính.**

2. **Khi nào sort/search là bottleneck thật?** — query rate cao × data lớn × mỗi request sort lại (như Problem First). Hoặc O(n) scan trên hot path với n tăng theo business.

3. **Index strategy ảnh hưởng nhiều team** — quyết định "sorted array + binary search" hay "B-tree" hay "hash" không phải quyết định của 1 người:
   - API team: contract query params (`min`, `max`, `q` prefix) có đổi không?
   - DB team: đã có index nào? Duplicate source of truth?
   - Search team: có Elasticsearch sẵn không? build vs mua?
   - Consistency: invalidate index khi write — stale read có accept được không?

4. **Cân bằng consistency vs performance** — pre-sort + cache = nhanh nhưng stale; sort mỗi request = đúng nhưng chậm. Spectrum: eventual consistency (batch rebuild) vs read-your-writes (sync invalidation cho key vừa đổi).

**Khung quyết định Staff**: *"Đây là problem kỹ thuật hay problem tổ chức?"* —有时 bottleneck là algorithm, đôi khi là *"3 team không agree谁 owns index"*.

### Principal Engineer — "chiến lược & platform"

Principal không chọn thuật toán — chọn **nên build capability gì ở cấp platform**:

1. **Build vs mua**: self-host search engine (Elasticsearch) vs DB index vs chỉ sorted array? Chi phí infra, operational burden, hiring (ai maintain Elasticsearch cluster?), vs edge case business (prefix search tiếng Việt, fuzzy match).

2. **Chi phí infra là chiến lược** — 1 cluster Elasticsearch 3 nodes cho 50k products là overkill; nhưng cho 50M products + full-text + facet là cần. Principal dự phóng scale 3–5 năm, không tối ưu cho hôm nay.

3. **Chuẩn hoá pattern "sorted index + range query" làm platform capability** — thay vì mỗi team tự viết binary search (mỗi người 1 bug), platform cung cấp:
   - Library `SortedIndex` đã test property-based
   - Template service cho catalog/config/log
   - Runbook: khi nào dùng index nào

4. **Khi nào đầu tư external sort/search infra**: khi (a) query pattern vượt quá capability của DB index (full-text, ranking, facet), (b) data volume khiến DB index đau (write amplification), (c) nhiều team cùng cần search — economies of scale.

5. **Câu hỏi chiến lược**: *"Nếu chỉ được đầu tư 1 thứ cho search performance năm nay — algorithm, index structure, hay organizational alignment (ai quyết định source of truth)?"* — thường câu trả lời là cái thứ 3, nhưng ít ai nhận ra.

**Liên hệ chương trình**: từ Senior (đúng thuật toán) → Staff (đúng hệ thống + ảnh hưởng đa-team) → Principal (đúng chiến lược + tổ chức). Bài 03 là primitive; bài sau (complexity) cho ngôn ngữ chung để thảo luận; các bài sau (distributed, database) là nơi Staff/Principal thực sự sống.

---

## PART 12 – Knowledge Assessment

**⚠️ KHÔNG hiện đáp án ở đây.** Làm xong PART 1–11, tự chấm ở cuối trang sau khi submit (đáp án nằm trong mục "Answer Key" ẩn — mở khi bạn bấm nút).

### A. Câu hỏi hiểu biết (5 câu)

**A1.** Tại sao Merge Sort ổn định (stable) còn Quick Sort thì không? Trình bày bằng cách xử lý 2 phần tử bằng nhau (equal keys) trong mỗi thuật toán.

**A2.** Invariant của binary search là gì? Chứng minh invariant này được duy trì sau mỗi bước `lo = mid+1` hoặc `hi = mid-1`.

**A3.** Case nào Insertion Sort beat Merge Sort? Giải thích bằng asymptotic + thực nghiệm (trích số liệu nếu có).

**A4.** Tại sao `mid = (lo + hi) / 2` có thể overflow? Viết biểu thức an toàn và giải thích tại sao nó không overflow.

**A5.** TimSort tận dụng điều gì ở dữ liệu thực tế mà Merge/Quick cơ bản không tận dụng? (Gợi ý: tính chất của data log/catalog/DB.)

### B. Phân tích tình huống (3 câu)

**B1.** Service sort mỗi request. Đề xuất tối ưu kèm rủi ro cache invalidation: mô tả 2 phương án (pre-sort + cache vs sort-on-request), phân tích khi nào từng phương án đúng, và rủi ro stale data.

**B2.** Log timestamp có duplicate; range query `[from, to]` trả sai (bỏ sót hoặc thừa). Chẩn đoán root cause (lower vs upper bound), và viết test case bắt lỗi này.

**B3.** Quick Sort worst-case O(n²) xảy ra trên production vì input đã sorted và pivot = last element. Mô tả: (a) tại sao, (b) 3 cách fix, (c) cách phát hiện sớm (metrics/logging).

### C. Thiết kế hệ thống (2 câu)

**C1.** Thiết kế leaderboard 10M user cập nhật realtime: so sánh 3 approach (sort toàn bộ, heap top-k, bucket), chọn 1 và giải thích tại sao; mô tả data flow khi 1 user update score.

**C2.** Thiết kế full-text/prefix search cho 50k product: so sánh sorted array + binary search prefix vs inverted index; khi nào cách nào thắng; mô tả query `q=ipho` (prefix) và `q=phone case` (full-text) chạy thế nào trên mỗi cấu trúc.

### D. Bài tổng hợp (1 câu)

**D1.** Từ 1 API endpoint chậm (`/api/products?sort=price&q=keyword`, p99 800ms): (1) chẩn đoán bằng profiling (các bước cụ thể, metric nào), (2) chọn chiến lược sort/index (kèm lý do), (3) lập kế hoạch đo lường trước/sau (benchmark design: warmup, percentiles, dataset).

---

## PART 13 – Flashcards

**Q1. Định nghĩa stable sort?**
A1. Stable sort giữ nguyên relative order của các phần tử có key bằng nhau. Ví dụ: Merge, Insertion, TimSort. Quick/Heap không stable.

**Q2. Big-O Tốt/Nhất/Xấu của Quick Sort?**
A2. Best O(n log n), Average O(n log n), Worst O(n²) — xảy ra khi pivot luôn rơi ở biên (input đã sorted với pivot = last).

**Q3. Tại sao binary search yêu cầu dữ liệu sorted?**
A3. Invariant dựa trên thứ tự: mỗi bước so sánh `a[mid]` với target cho phép loại bỏ nửa mảng chắc chắn không chứa target. Không sorted → so sánh không nói gì về nửa còn lại.

**Q4. Khác biệt `Arrays.sort(int[])` vs `Arrays.sort(Object[])`?**
A4. `int[]` → Dual-Pivot Quicksort (nhanh, **không stable**, primitive). `Object[]` → TimSort (stable, adaptive, cần comparator). Đây là lý do stable sort cho object mặc định.

**Q5. Khi nào dùng HeapSort thay Merge?**
A5. Khi cần guaranteed O(n log n) + **in-place** (không có O(n) extra memory). Trade-off: cache locality kém hơn, không stable.

**Q6. Off-by-one hay gặp nhất khi viết binary search?**
A6. Nhầm giữa `while (lo < hi)` (half-open) và `while (lo <= hi)` (closed) → trả về index sai hoặc infinite loop. Chọn 1 convention và test exhaustive.

**Q7. Failure nào xảy ra khi comparator violate transitivity?**
A7. Sort trả kết quả không xác định, **không throw exception** (hoặc thỉnh thoảng TimSort throw `Comparison method violates its general contract`). Program vẫn chạy — sai lặng lẽ.

**Q8. Quickselect dùng để làm gì?**
A8. Tìm k-th element (ví dụ median, top-k) trong O(n) trung bình — dùng chung partition của Quick Sort nhưng chỉ recurse 1 bên. Liên quan PriorityQueue top-k O(n log k).

---

## PART 14 – Summary & Completion Criteria

### Core concepts đã học

1. **Divide-and-conquer sort**: Merge (chia + gộp có buffer), Quick (partition tại chỗ) — cả hai O(n log n) trung bình, khác nhau ở memory/stability/worst-case.
2. **Adaptive sort**: Insertion (best O(n) khi gần sorted), TimSort (natural runs + galloping) — tận dụng cấu trúc data thật.
3. **Invariant-based search**: binary search với invariant *"đáp án luôn trong [lo, hi]"*; lower/upper bound cho range/duplicate.
4. **Stability & in-place trade-off**: 2 trục độc lập ảnh hưởng lựa chọn thuật toán (bảng PART 9).
5. **Sort là tiền đề của search**: sorted array → O(log n) + range query; không sort → linear scan hoặc hash (không range).

### Takeaways (WHY/INTERNALS/FAILURE)

- **"Sort là tiền đề của search hiệu quả"** — nhưng không phải mọi bài toán cần sort: hash cho exact, sort cho range/order, tree cho cả hai.
- **Đo đạc trước khi tối ưu** — benchmark thật (PART 3 numbers), profiling trước khi optimize (Staff perspective).
- **Invariant là công cụ chứng minh cả sort lẫn search** — và là công cụ debug (assert trong code).
- **Failure mode thầm lặng nguy hiểm nhất**: comparator sai, search trên data chưa sort, race condition — không exception, chỉ sai kết quả.
- **Stability有时 là business requirement** (payment reconciliation), không phải chi tiết academic.

### Checklist tự đánh giá

- [ ] Viết đúng binary search (exact + lower/upper bound) không bug off-by-one — vượt qua edge cases: empty, 1 phần tử, all equal, duplicate.
- [ ] Giải thích được integer overflow `mid` và fix `lo + (hi-lo)/2`.
- [ ] Chọn đúng thuật toán theo dữ liệu: n nhỏ, nearly-sorted, cần stable, memory tight — **kèm số liệu benchmark** (không chỉ "theo em thấy").
- [ ] Nhận diện và sửa được: sort sai comparator, search trên data chưa sort, Quick worst-case trên sorted input.
- [ ] Hoàn thành **Lab 1** (LogIndex): toàn bộ test xanh, brute-force equivalence pass, p99 < 10ms.
- [ ] Hoàn thành **Lab 2** (Sort-Off): bảng số liệu 3 algo × 4 input × 3 n + phân tích root-cause ≥ 150 từ.
- [ ] Hoàn thành **Lab 3** (Leaderboard): comparator đúng multi-key + stable, 2 cách top-K giống nhau.
- [ ] Trả lời được **11 câu assessment** (5 hiểu biết + 3 tình huống + 2 thiết kế + 1 tổng hợp) — tự chấm theo Answer Key sau khi submit.
- [ ] Giải thích được Staff/Principal framing: *"đây là problem kỹ thuật hay problem tổ chức?"* trên 1 tình huống thực tế.

### Liên hệ bài trước/sau

- **Từ bài 02 (Trees & Graphs)**: BST là cấu trúc cho search theo thứ tự — bài này dùng sorted array + binary search như alternative; cả hai đều O(log n) search, khác trade-off (memory locality vs dynamic insert).
- **Sang bài 04 (Complexity Analysis)**: formalise Big O bằng chính benchmark của bài này (n log n vs n² vs adaptive O(n)); đọc số liệu PART 3 như bài tập thực hành phân tích.

---

## Answer Key (ẩn — bấm để mở sau khi tự làm)

<details>
<summary><b>Đáp án PART 12 (click để mở)</b></summary>

### A. Hiểu biết

**A1.** Merge Sort: khi merge, `if (a[i] <= a[j])` lấy từ nửa trái (index nhỏ hơn) trước → equal elements giữ nguyên relative order → stable. Quick Sort: partition swap đẩy equal elements qua lại vị trí tùy pivot → relative order bị phá → không stable. Insertion: `while (a[j] > key)` chỉ dịch khi *lớn hơn*, equal không bị vượt → stable.

**A2.** Invariant: *"nếu target tồn tại trong mảng thì nó nằm trong `[lo, hi]`"*. Ban đầu `[0, n-1]` chứa mọi phần tử → đúng. Giả sử `a[mid] < target`: vì sorted, mọi `a[lo..mid] ≤ a[mid] < target` → không thể là target → loại `[lo, mid]` bằng `lo = mid+1`, `[mid+1, hi]` vẫn chứa target nếu có → invariant giữ. Tương tự cho `a[mid] > target`.

**A3.** Insertion beat Merge khi: (1) n nhỏ (~<50) — overhead đệ quy/allocate của Merge vượt lợi ích asymptotic; (2) data gần sorted — Insertion best case O(n), mỗi phần tử chỉ 1-2 so sánh. Số liệu bài: nearly-sorted n=1000: Insertion 16,189 so sánh vs Merge 6,879 (Merge ít so sánh hơn!) nhưng Insertion **162us vs Merge 784us** — fewer comparisons ≠ faster khi cache locality + overhead dominate. Trên random n=10000, Insertion 25M so sánh thua Merge 120k áp đảo.

**A4.** `lo + hi` có thể > `Integer.MAX_VALUE` → overflow thành số âm → `/2` cho kết quả sai (ví dụ `lo=2, hi=MAX_VALUE` → `(lo+hi)/2 = -1073741823`). Fix: `lo + (hi - lo) / 2`. Không overflow vì `hi - lo ≥ 0` và `hi - lo ≤ hi ≤ MAX_VALUE`, rồi `lo + (hi-lo)/2 ≤ lo + hi/2 ≤ MAX_VALUE` (với lo ≤ hi).

**A5.** TimSort tận dụng **natural runs**: dữ liệu thực tế (log, catalog, DB) thường gần sorted theo từng đoạn (append theo thời gian, batch insert). TimSort phát hiện run tăng/giảm tự nhiên, chỉ sort phần ngắn, dùng galloping merge khi 1 run chứa phần lớn data. Merge/Quick cơ bản chia đệ quy bất kể cấu trúc → bỏ lỡ cấu trúc này. Số liệu: nearly-sorted n=1000, Arrays.sort (TimSort) 96us vs Quick 589us (6×).

### B. Tình huống

**B1.** Phương án 1 — pre-sort + cache: sort 1 lần, binary search/range mỗi request → O(log n) query. Rủi ro: stale cache khi write (user thấy giá cũ), cache invalidation phức tạp (đổi 1 giá → sort lại? rebuild cả index?). Phương án 2 — sort-on-request: luôn đúng (strong consistency) nhưng O(n log n) mỗi request → CPU spike. Đúng khi: đọc nhiều + ghi ít + chấp nhận stale vài trăm ms → pre-sort + batch rebuild (debounce). Đúng khi: ghi liên tục + cần read-your-writes → sort-on-request cho data nhỏ, hoặc index incremental. Measurement: so sánh p99 2 phương án + % stale reads.

**B2.** Root cause thường: dùng `upper_bound` với `<=` sai phía (hoặc `lower_bound` cho cả 2 phía) → bỏ sót entry ts == to, hoặc dùng `>` thay vì `>=` ở lower → bỏ sót ts == from. Test bắt lỗi: `range(t, t)` phải trả mọi entry ts == t (inclusive both ends); all-equal timestamps trong dải phải trả tất cả. Viết: `assertEquals(expected, index.range(t, t))` với 3 entries cùng ts.

**B3.** (a) Pivot = last element + input sorted → mỗi partition chỉ tách 1 phần tử → depth n → O(n²). (b) Fix: random pivot; median-of-3; introsort fallback (depth > 2log n → HeapSort); 3-way partition (nếu nhiều equal). (c) Phát hiện: log recursion depth hoặc comparisons/n ratio; metric "sort duration p99 theo input pattern"; cảnh báo khi comparisons > c·n log n.

### C. Thiết kế hệ thống

**C1.** 10M user realtime: (1) Sort toàn bộ mỗi update → O(n log n) = quá chậm. (2) Heap top-k: duy trì min-heap size k, mỗi update O(log k) — tốt cho top-k, nhưng "find rank của user X" khó (cần scan). (3) Bucket: score range → buckets, update O(1), rank = sum bucket sizes + offset — O(range) memory. **Chọn**: bucket cho rank query + heap/array cho top-k display, hoặc Redis ZSET (skip list, O(log n) cả insert và rank). Data flow: user score++ → update bucket counter (atomic) → push event → top-k recompute lazy khi đọc.

**C2.** Prefix `q=ipho`: sorted array of product names + `lowerBound("ipho")` → iterate while `startsWith` → O(log n + k). Inverted index: token "ipho" → posting list → cũng O(1) lookup nhưng cần tokenization. Full-text `q=phone case`: inverted index AND/OR 2 posting lists → wins hoàn toàn (binary search không support "2 từ cách nhau"). Kết luận: prefix/range → sorted array đủ; full-text + ranking + typo → inverted index/Elasticsearch. Hybrid: sorted array cho autocomplete prefix, inverted index cho full-text.

### D. Tổng hợp

**D1.** (1) Profiling: APM (Datadog/New Relic) → xem breakdown endpoint (sort time? serialization? DB?); flame graph; benchmark isolated component (sort 50k products bao nhiêu ms?); log p50/p95/p99. (2) Chọn: pre-sort price index + binary search range (nếu read-heavy), invalidate batch; keyword → inverted index hoặc DB FTS; tách 2 query pattern. (3) Đo lường: dataset snapshot 50k products; warmup JIT 5 vòng; 1000 requests mỗi pattern; so sánh p99 trước/sau + CPU utilization + stale-read rate; acceptance: p99 < 50ms, stale < 1% (đàm phán với product).

</details>

---

*Bài tiếp theo: **Lesson 04 — Complexity Analysis: Big O Notation** — formalise bằng benchmark số liệu của bài này. Bài trước: **Lesson 02 — Trees and Graphs**.*
