# Answer Key — Lesson 06: Java Collections Framework Deep Dive

> Đối chiếu với `lessons/stage-02/lesson_06.html` (Part 4–12). File này dành cho người chấm/self-check.
> Tổng thời gian bài: 90–120 phút (chưa tính thời gian làm lab).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### 5 câu hiểu biết

**C1. ArrayList vs LinkedList — tại sao `get(500_000)` khác nhau?**

- `ArrayList.get(i)`: tính `elementData[i]` bằng address arithmetic (`base + i * refsSize`) — O(1), một phép tính, không phụ thuộc `i`.
- `LinkedList.get(i)`: mỗi node chỉ trỏ tới node kế tiếp → phải traverse 500k lần (hoặc nếu `i > size/2` thì đi từ tail) — O(n).
- **Hằng số ẩn làm chênh lệch rõ hơn:** ArrayList truy cập cache-line liền kề (hardware prefetch, gần như free); LinkedList là pointer chasing — mỗi node có thể ở cache-miss location, mỗi lần nhảy ~tốn hàng chục cycle. Ngoài ra LinkedList mỗi node thêm overhead object (3 fields: item/next/prev ≈ 24–32 bytes/node) → cache density thấp hơn nhiều.
- **Với thao tác cùng O(n) như `indexOf`:** ArrayList vẫn nhanh hơn vì duyệt contiguous array (prefetch + SIMD-friendly), còn LinkedList phải load từng node rời rạc (latency-bound). Kết luận: O-notation cùng nhưng **hằng số** quyết định thực tế — ArrayList thắng gần như mọi traverse.

**C2. HashMap resize, power-of-2, `(n-1) & hash`**

- **Resize khi nào:** HashMap có `threshold = capacity * loadFactor` (mặc định 0.75). Khi `size > threshold` sau khi put → `resize()` (double capacity, rehash toàn bộ). Với capacity 16 → threshold 12: put phần tử thứ 13 kích hoạt resize 16→32. (Với 1000 elements: capacity đã resize qua 512→1024; capacity hiện tại 1024, threshold 768 — resize xảy ra sớm trong quá trình add, không phải "đột ngột ở 1000".)
- **Tại sao capacity luôn 2^k:** để dùng bitwise AND thay vì modulo. `n` là 2^k → `n - 1` là chuỗi bit `111...1` (vd n=16 → 15 = 0b1111).
- **`(n-1) & hash`:** lấy đúng k bit thấp của hash → kết quả trong `[0, n-1]`, tương đương `hash % n` nhưng nhanh hơn nhiều (1 CPU instruction, không dùng phép chia). Chỉ đúng khi `n` là power of 2 — đó là lý do capacity luôn 2^k.
- Bổ sung: trước khi index, HashMap áp `spread(h) = h ^ (h >>> 16)` để trộn 16 bit cao xuống 16 bit thấp (vì index chỉ dùng bit thấp).

**C3. Fail-fast — snippet gây CME và 3 cách fix**

```java
// Gây CME:
for (String s : list) {
    if (s.equals("b")) list.remove(s); // modCount++ → iterator detect
}
```

Cơ chế: `for-each` = iterator; mỗi `next()` gọi `checkForComodification()` so `modCount` vs `expectedModCount`. `list.remove()` làm `modCount++` → ném `ConcurrentModificationException`.

3 cách fix + scenario:

1. **`Iterator.remove()`** — cập nhật cả `modCount` và `expectedModCount`. Phù hợp: cần duyệt + xóa trong 1 pass, giữ logic phức tạp từng phần tử.
2. **`removeIf(predicate)` (Java 8+)** — bulk remove nội bộ, một lần duyệt. Phù hợp: filter/xóa theo điều kiện đơn giản, code sạch nhất.
3. **`CopyOnWriteArrayList`** — iterator duyệt snapshot, không bao giờ CME. Phù hợp: **read-heavy, write-rare** (listener list, config, feature flags); chấp nhận write O(n) copy.
   - (Cách phụ: duyệt reverse bằng index nếu chắc chắn remove theo index.)

**C4. TreeMap: `compareTo() == 0` nhưng `equals() == false`**

- TreeMap/TreeSet dùng `compareTo()`/`Comparator` để xác định **uniqueness và order** — không dùng `equals()`. Nếu 2 keys `compareTo == 0`, key thứ 2 bị coi là duplicate → **không được thêm** (vd `TreeSet(String.CASE_INSENSITIVE_ORDER)`: add "Java" rồi add "JAVA" → size = 1 dù `equals()` false).
- **Không phải bug của JDK** — đây là **violation của `Comparable` contract**: `compareTo(x,y) == 0` phải tương thích `equals()` (tức sgn(compareTo)==0 ⟺ equals). Developer đặt comparator sai contract mới là bug.
- Fix: dùng comparator consistent với equals, hoặc dùng HashSet/HashMap thay TreeMap/TreeMap khi không cần sorted.

**C5. ConcurrentHashMap Java 8: striped locking → synchronized per-bin**

- **Java 7 (striped):** map chia thành 16 segments, mỗi segment 1 lock riêng → chỉ 16 threads có thể ghi đồng thời tối đa; 17th thread phải chờ; segment không cần thiết vẫn bị lock không gian chéo.
- **Java 8 (per-bin):** lock chỉ trên **mỗi bucket (bin)** — thread ghi vào bucket khác hoàn toàn không contention. Đọc dùng volatile read/CAS (`Unsafe`), resize chia sẻ (`transfer` hỗ trợ cooperative). → contention thấp, scalability tốt hơn nhiều với thread count cao.
- **Trade-off:** implementation phức tạp hơn nhiều (CAS + volatile + forwarding nodes khi resize, help-transfer); phải đảm bảo visibility từng field (không còn lock segment bao trùm); khó debug/review hơn. Iterator là weakly consistent (không CME, có thể thấy/không thấy update concurrent). Không cho phép null key/value.

### 3 phân tích tình huống

**C6. Flash-sale 100k users, `HashMap` + `synchronized`, P99 500ms**

- **Bottleneck:** (1) `synchronized` ở mức method/map → **mọi read cũng phải lock** — read (check giỏ hàng, display) bị serialization cùng write; contention tăng theo số threads → queueing delay là nguồn P99. (2) Có thể còn contention ở mức lớn hơn nếu synchronized bọc ngoài cả service method (lock held quá lâu).
- **Improvement tối thiểu 2 cái:**
  1. **`ConcurrentHashMap`** — loại bỏ lock toàn cục: read lock-free/CAS, write per-bin. Trade-off: cần dùng `computeIfAbsent`/`replace` đúng cách để tránh race giữa check-then-act; semantics weakly consistent.
  2. **Per-user sharding / striped locks** (nếu vẫn cần atomic multi-step): chia theo `hash(userId) % N` buckets, mỗi bucket 1 lock → giảm contention N lần. Trade-off: code phức tạp hơn, hot user vẫn là hotspot.
  3. (Bonus) **đo đúng đã**: P99 500ms cần phân biệt contention vs GC vs network — thêm metrics/lock-wait time trước khi optimize.
- Trade-off chung: ConcurrentHashMap nhanh hơn nhưng không tự atomic cho compound actions; striped lock giữ compound atomicity với độ phức tạp cao hơn.

**C7. Logging 10k dòng/giây, dedup hash window 5 phút bằng `Set<String>` + background xóa**

- **Vấn đề concurrent:** `HashSet` không thread-safe → background thread `iterator().remove()` trong khi writer thread `add()` → race, CME, corrupted internal state (invisible, mất phần tử). Cần `ConcurrentHashMap.newKeySet()` hoặc lock rõ ràng.
- **Memory ước tính:** 10k × 300s = **3M entries** tối đa trong window. Giả sử log line hash là String ~64–100 bytes (String object + hash bucket node ~32–48 bytes) → ~100–150 bytes/entry → **~300–450 MB** — rất lớn, dễ gây GC pressure/OOM. Nếu lưu `Long` timestamp + key object thì vẫn vài trăm MB.
- **Alternative:**
  - **Sliding window per key:** `ConcurrentHashMap<String, Deque<Long>>` (timestamps trong 5 phút) — chỉ lưu timestamp, cleanup lazy khi dequeue hết.
  - **Time-bucketed sets:** `ConcurrentHashMap<String, ConcurrentHashMap.KeySetView>` theo minute bucket, rotate 5 bucket → xóa bucket cũ = O(1) reference drop.
  - **Approximate / bounded:** Bloom filter hoặc LRU-bounded set (hy chấp nhận vài false-positive) nếu strict exactness không bắt buộc.
  - Scale thật lớn → dùng Redis SET + EXPIRE / stream processing thay vì heap JVM.

**C8. OOM: `ArrayList<Order>` 5GB, 90% null vì `add(null)` trong catch**

- **(a) Immediate fix:** (1) chặn add null: `if (order != null) list.add(order)` hoặc `Objects.requireNonNull`; (2) nếu list đã phình — restart với heap cleanup / deserialize lại; (3) tìm và sửa các chỗ `catch { list.add(null) }` → log lỗi + skip; cân nhắc `List.of()`-style policy là non-null.
- **(b) Long-term prevention:** (1) policy collections non-null (wrap với check ở factory); (2) bounded collection + eviction (không unbounded static list); (3) code review rule: "không add null vào collection" + dùng `Optional` thay vì null sentinel; (4) monitoring: alert trên collection size / heap occupancy.
- **(c) Assertion trong CI/CD:** (1) **ArchUnit/Checkstyle custom rule** hoặc SpotBugs detector cấm `add(null)` / `Collections.singleton(null)`; (2) unit test với static analysis (PMD); (3) runtime assertion trong test environment: wrapper `CheckedList` ném exception khi add null; (4) integration test chạy với `-Xmx` nhỏ (heap pressure test) để OOM sớm nếu leak quay lại; (5) Sonar rule `null` passed to collection.

### 2 bài thiết kế hệ thống

**C9. Rate Limiter — sliding window, 1M API keys**

- **(a) Per-key storage:** `ConcurrentHashMap<String, CircularLongBuffer>` — mỗi key giữ ring buffer timestamp (fixed capacity = max requests trong window, vd 100 slots) thay vì `ArrayList<Long>` unbounded. Sliding window: đếm timestamps `> now - window`, reject nếu ≥ limit. (Option: `ConcurrentHashMap<String, Deque<Long>>` với prune đầu deque khi vượt window.)
- **(b) Cleanup strategy:** **Lazy cleanup** — prune khi truy cập key (remove expired timestamps, remove key nếu deque rỗng) + **periodic sweep** (ScheduledExecutor mỗi phút xóa keys idle quá TTL). Tránh `Iterator.remove` toàn map trong thread request.
- **(c) Thread-safety:** `ConcurrentHashMap` với `compute(key, ...)` để check-and-append atomic per key (không cần lock toàn map). Timestamp append là write trong `compute` → per-key atomic. Đọc count cũng trong `compute`/`get` + volatile snapshot.
- **(d) Memory bounds cho 1M keys:** mỗi entry = key String (~50B) + ring buffer (100 × 8B = 800B) + map node (~48B) → ~1KB/key → **~1GB**. Giảm: cap số key (LRU eviction — `LinkedHashMap` hoặc Caffeine), giảm capacity ring, dùng `long` primitive arrays thay boxed `Long`, hoặc approximate (sliding window counter 2-bucket thay vì per-request timestamps → chỉ 2 longs/key → ~100MB). Phân vùng/shard nếu vẫn lớn.

**C10. Feature Flag Service — cache 30s TTL, kill switch < 1s**

- **(a) Cache structure:** `ConcurrentHashMap<String, Flag>` (flag value + version + timestamp) — immutable `Flag` record; publish bằng volatile reference đến map snapshot (`volatile Map<String, Flag> current`) để reader không bao giờ thấy partial state.
- **(b) Refresh strategy:** **Pull làm baseline** (background scheduler poll remote mỗi 5–10s, cập nhật cache, TTL 30s làm safety net) + **Push (WebSocket/SSE/gRPC stream) cho kill switch** — server push flag change → apply ngay (< 1s). Hybrid: pull đảm bảo eventual consistency khi push fail, push đảm bảo latency kill switch.
- **(c) Thread-safety hot-reload:** immutable snapshot swap — build map mới hoàn chỉnh rồi gán vào 1 reference `volatile` (copy-on-write ở mức map). Reader `get` không lock; writer (refresher thread) là single-writer. Không mutate map đang được đọc dở.
- **(d) Fallback khi remote unavailable:** (1) giữ serving cache cũ (stale-while-error) — flags cũ vẫn đúng phần lớn trường hợp; (2) local file snapshot last-known-good được persist khi shutdown/startup; (3) **fail-safe defaults**: mỗi flag định nghĩa default value — khi không có data, dùng default (kill switch an toàn: default = OFF cho feature nguy hiểm, ON cho feature ổn định); (4) circuit breaker + exponential backoff khi remote down; (5) alerting.

### 1 bài tổng hợp — Code Review (tìm ≥ 5 issues)

```java
public class UserManager {
    private static Map<String, User> users = new HashMap<>();       // (1)(2)(4)
    private static List<LoginHistory> history = new ArrayList<>();  // (3)(4)

    public void login(String username) {
        User u = users.get(username); // (5) NPE if null
        u.setLastLogin(new Date());
        history.add(new LoginHistory(username, new Date())); // (3) unbounded growth
        for (LoginHistory h : history) { // (6) O(n) mỗi login
            if (h.getUsername().equals(username)) {
                // found
            }
        }
    }

    public void delete(String username) {
        users.remove(username);
        // (3) history không được cleanup
    }
}
```

**Issues (nhiều hơn 5):**

1. **Thread-safety:** `static HashMap` + `static ArrayList` không sync — multi-thread login → race, CME, corrupt. Fix: `ConcurrentHashMap` + `ConcurrentLinkedQueue`/`CopyOnWriteArrayList` (hoặc instance-based, không static).
2. **API design — mutable static state:** class không testable, khó inject, hidden global. Fix: dependency injection, instance fields.
3. **Memory — unbounded `history`:** list phình vô hạn → OOM. Fix: bounded ring buffer / TTL eviction / lưu DB bên ngoài.
4. **`delete()` không cleanup history:** data inconsistency + leak — user bị xóa nhưng history còn reference username. Fix: xóa hoặc đánh dấu history liên quan.
5. **NPE:** `users.get(username)` có thể null → `u.setLastLogin` NPE. Fix: `Optional`/`computeIfAbsent`/throw `IllegalArgumentException` rõ ràng.
6. **Performance O(n) mỗi login:** linear scan history để… không làm gì cả (dead loop). Fix: xóa hẳn, hoặc nếu cần lookup → index bằng `Map<String, List<LoginHistory>>`.
7. **Error handling / API:** không validate username null/blank; `Date()` mutable deprecated → `Instant`/`Clock` injection để test được.
8. **`login` gộp nhiều việc (check + mutate + log + scan):** vi phạm single responsibility; không có audit failure path.

**Refactored version (một hướng):**

```java
public class UserManager {
    private final Map<String, User> users = new ConcurrentHashMap<>();
    private final Map<String, Deque<LoginHistory>> historyByUser = new ConcurrentHashMap<>();
    private final int maxHistoryPerUser = 100;

    public void login(String username) {
        Objects.requireNonNull(username, "username");
        User u = users.computeIfAbsent(username, User::new);
        u.setLastLogin(Instant.now());
        Deque<LoginHistory> h = historyByUser.computeIfAbsent(username, k -> new ConcurrentLinkedDeque<>());
        h.addFirst(new LoginHistory(username, Instant.now()));
        while (h.size() > maxHistoryPerUser) h.pollLast(); // bounded
    }

    public void delete(String username) {
        users.remove(username);
        historyByUser.remove(username); // cleanup
    }
}
```

---

## 2. Gợi ý / đáp án chi tiết các lab PART 10 + rubric

### Lab 1: Collection Performance Analysis & Optimization

**Gợi ý làm:**

1. **Identify bottleneck:** `errors.contains(log)` trên `ArrayList` là O(n) — với ~100k error entries, mỗi lần gọi duyệt trung bình n/2 → tổng O(n²) ≈ 10^10 operations → chậm (10+ giây).
2. **Optimize (V2):** dùng `HashSet<String> seen` làm membership test O(1); `seen.add(log)` trả về `true` nếu element mới → gộp dedup + check trong 1 phép. Hoặc stream: `logs.stream().filter(...).distinct().collect(toList())` (`distinct()` dùng HashSet internally).
3. **Benchmark:** `System.nanoTime()` tối thiểu phải: warm-up ≥ 3–5 iterations, chạy mỗi version ≥ 5 lần, lấy **median**, tách JVM cold-start (chạy `main` riêng cho warmup trước khi đo). Tốt hơn: JMH (`@Benchmark` + `@Warmup`/`@Measurement` + `Mode.AverageTime`).
4. **Expected:** V1 (1M logs, ~100k unique errors) có thể 5–30s; V2 < 100–200ms → **> 10x** đạt được.
5. **Parallel stream khi nào win/lose:** win khi n lớn + CPU cores nhiều + operation CPU-bound + thread pool đủ; lose khi n nhỏ (overhead split/merge), khi dùng shared mutable state, hoặc khi đã saturate IO/GC. Kết quả `toSet()` unordered — nếu cần order thì `toCollection(LinkedHashSet::new)` (vẫn có merge cost).

**Rubric chấm:**

| Tiêu chí | Không đạt (0–1) | Đạt (2–3) | Xuất sắc (4) |
|---|---|---|---|
| **Functional (4 điểm)** | Sai kết quả dedup, không lọc được ERROR | V2 trả đúng set/list errors trùng khớp V1 | Đúng cả V1/V2/V3, có test so sánh kết quả equality |
| **Performance (4 điểm)** | Không benchmark hoặc benchmark sai (cold JVM, single run) | Đo được V2 > 10x V1, có warm-up + median | Dùng JMH đúng, giải thích được variance/outlier, measure cả GC |
| **Code quality (4 điểm)** | Code trùng lặp, không có phương thức tái sử dụng | Separation rõ ràng (dedupErrors tái dùng), đọc được | Có cả 3 version, đặt tên chuẩn, comment trade-off, stream version clean |

**Đạt: ≥ 8/12** với cả 3 tiêu chí functional ≥ 2.

**Ước tính thời gian:** **45–60 phút** (15 phút đọc/identify, 15 phút refactor, 15–20 phút benchmark, 10 phút ghi trade-off analysis).

---

### Lab 2: Build an LRU Cache with O(1) Operations

**Gợi ý làm:**

1. **Đọc code:**
   - Sentinel `head`/`tail`: mọi node thật nằm giữa 2 sentinel → `addNode`/`removeNode` không cần null check (node đầu luôn có `prev`, node cuối luôn có `next`).
   - `moveToHead` = remove + add vào đầu → LRU order: head = recently used, `tail.prev` = least recently used.
   - `get()` phải lấy **write lock** vì `moveToHead()` thay đổi cấu trúc doubly-linked list (cùng lock với `put`) — nếu chỉ read lock sẽ race sửa `prev/next`. (Trade-off: có thể dùng ConcurrentHashMap + separate list lock, hoặc striped; starter code chọn đơn giản = write lock cho cả get/put.)
2. **JUnit tests (các case bắt buộc):**
   - `capacity=2`: `put(A), put(B), get(A), put(C)` → evict B (vì A vừa được get → gần đây; B là LRU).
   - `get()` sau `put()` → key đó không bị evict ở lần insert sau.
   - `put(A, v2)` khi A đã có → size không đổi, value updated, A move lên head.
   - Thêm: `get` miss trả null; capacity=1; put vượt liên tục (evict đúng `tail.prev`).
3. **Benchmark:** 100k ops trộn get/put so với `LinkedHashMap(accessOrder=true)` wrap — cả 2 đều O(1) trung bình; custom có thể chậm hơn nhẹ do overhead lock RW. Kết luận chấp nhận được nếu < 50ms.
4. **Thread-safety test:** 10 threads xen kẽ get/put 100k lần → sau đó assert size ≤ capacity và không exception (có thể dùng `CountDownLatch` để đồng thời start).

**Rubric chấm:**

| Tiêu chí | Không đạt (0–1) | Đạt (2–3) | Xuất sắc (4) |
|---|---|---|---|
| **Functional (4)** | Evict sai thứ tự, sai capacity, test fail | Đúng cả 3 test case starter + size invariant | Thêm edge cases (miss, update, capacity 1, stress nhỏ), pass hết |
| **Performance (4)** | Không đo, hoặc measure không có warm-up | 100k ops < 50ms, so sánh được với LinkedHashMap | Benchmark methodology đúng (median, nhiều run), giải thích được overhead lock |
| **Code quality (4)** | Code thiếu helper, sentinel sai, leak node | Đúng addNode/removeNode/moveToHead, sentinel đúng, giải thích được write lock | Code sạch, có test thread-safety, naming tốt, giải thích được trade-off RW-lock (get vẫn write lock) |

**Đạt: ≥ 8/12.**

**Ước tính thời gian:** **60–75 phút** (20 phút đọc code + giải thích, 25 phút viết tests, 15 phút benchmark, 10–15 phút stress test/thread-safety + viết giải thích).

---

### Lab 3: Implement a Thread-safe Bounded Blocking Queue

**Gợi ý làm:**

1. **Giải thích code mẫu:**
   - `while (count == elements.length) notFull.await()` — **`while` chứ không `if`** vì **spurious wakeup**: `await()` có thể tỉnh mà condition chưa đúng → phải re-check. (Tương tự `while (count == 0) notEmpty.await()` trong `take`.)
   - `signal()` (không phải `signalAll`): mỗi lần chỉ có 1 phần tử được thêm/bớt → chỉ 1 waiter cần tỉnh; dùng `signalAll` sẽ gây "thundering herd" không cần thiết. (Lưu ý: nếu dùng2 condition riêng `notFull`/`notEmpty` thì `signal` trên đúng condition là an toàn.)
   - Circular buffer: `tail = (tail + 1) % capacity` — reuse mảng, không shift.
   - `elements[head] = null` sau take → help GC, tránh memory leak.
   - `lockInterruptibly()` trong put/take → tôn trọng interrupt (BlockingQueue contract); `offer/poll` non-blocking dùng `lock()` thường.
2. **Test 2 threads:** producer `put` 100 items, consumer `take` 100 items → dùng `AtomicInteger`/`Set` verify: tổng nhận = 100, không duplicate (mỗi item unique id), FIFO theo id.
3. **`drainTo(Collection)`:** lock, copy toàn bộ (hoặc theo bound) ra collection ngoài, reset head/tail/count, `signalAll`/`signal` `notFull` (vì đã giải phóng chỗ). Phải handle `c == this` throw IllegalArgumentException.
4. **Stress test:** 10 producer × 10k + 10 consumer × 10k → `join()` tất cả với timeout; assert count 0 cuối, tổng items = 100k, không exception, các thread terminate (không deadlock — nếu deadlock thì `join(timeout)` fail).

**Rubric chấm:**

| Tiêu chí | Không đạt (0–1) | Đạt (2–3) | Xuất sắc (4) |
|---|---|---|---|
| **Functional (4)** | Mất/duplicate items, FIFO sai, deadlock stress | Pass 2-thread test + capacity=1 + offer false khi full | Pass stress 10×10k, FIFO đúng, drainTo đúng, không thread leak |
| **Performance (4)** | Không test performance/độ bền | Stress pass trong thời gian hợp lý, không busy-wait (verify await được dùng) | Có so sánh throughput với `ArrayBlockingQueue`, giải thích được signal vs signalAll |
| **Code quality (4)** | Sai condition pairing, thiếu finally unlock, dùng synchronized | Đúng ReentrantLock+Condition, while-loop check, circular buffer đúng | Code đầy đủ interface subset, javadoc giải thích spurious wakeup, test coverage > 80% |

**Đạt: ≥ 8/12.**

**Ước tính thời gian:** **60–90 phút** (25 phút đọc giải thích take/offer/poll, 25 phút viết test 2 threads, 15 phút drainTo, 15–25 phút stress test + viết giải thích spurious wakeup).

---

## 3. Ước thời gian từng lab (tổng hợp)

| Lab | Nội dung | Ước thời gian |
|---|---|---|
| **Lab 1** | Benchmark & optimize O(n²) → HashSet/stream | **45–60 phút** |
| **Lab 2** | LRUCache tự implement + test + benchmark | **60–75 phút** |
| **Lab 3** | BoundedBlockingQueue + test + stress + drainTo | **60–90 phút** |
| **Tổng 3 labs** | | **3–4.5 giờ** |
| Completion criteria bài | Làm tối thiểu **2/3 labs** | **~2–2.5 giờ** |

*Lưu ý lesson chỉ yêu cầu 2/3 labs để hoàn thành (Part 14). Thời gian trên chưa tính 90–120 phút đọc/hiểu bài + Part 12 self-assessment.*

---

## 4. Đáp án nhanh — câu tự kiểm trong bài

Bài này **không có quiz ngắn riêng**; mục self-check là **Checklist tự đánh giá** (Part 14). Đáp án nhanh các mốc tri thức cần verify:

| Checklist item | Đáp án nhanh (tôi check được nếu…) |
|---|---|
| ArrayList growth | **1.5x** (`oldCapacity + oldCapacity >> 1`); 2x ít copy hơn nhưng waste trung bình ~25% capacity; amortized O(1) vì tổng copy ≤ 3n |
| ArrayList vs LinkedList | get O(1) vs O(n); cùng O(n) (indexOf) ArrayList vẫn thắng nhờ cache contiguous/prefetch |
| HashMap index | `spread(h)=h^(h>>>16)`, index=`(n-1)&hash`, capacity 2^k để AND ≡ % n |
| HashMap resize | Khi `size > capacity × 0.75` → double capacity, rehash O(n) |
| Treeify | Bucket **> 8 nodes** AND capacity **≥ 64** → red-black tree; nếu capacity < 64 → resize trước |
| Fail-fast | `modCount` vs `expectedModCount`; CME; "fail-fast" = fail sớm là **feature** |
| 3 fix CME | `Iterator.remove()` (duyệt+xóa), `removeIf` (bulk), `CopyOnWriteArrayList` (read-heavy) |
| TreeMap | Red-black tree, O(log n), order theo `compareTo`, **null key → NPE** |
| HashMap null key | Cho phép (special case hash=0); TreeMap/TreeSet/CHM/List.of() **không** cho null |
| CHM Java 8 | Per-bin synchronized + CAS thay striped 16 segments → ít contention hơn; trade-off: code phức tạp, weakly consistent iterator |
| PriorityQueue | Array binary min-heap; offer/poll O(log n), peek O(1); không stable, không random access |
| ArrayDeque | Circular buffer, O(1) 2 đầu, null không cho phép; nhanh hơn LinkedList (cache, không allocate node) |
| CopyOnWriteArrayList | Read-heavy/write-rare; write O(n) copy; iterator snapshot, không CME, miss update concurrent |
| List.of vs Arrays.asList | `List.of`: immutable thật, **reject null**; `Arrays.asList`: fixed-size view, `set` OK, **cho phép null** |
| Autoboxing cost | `Integer` 16B vs `int` 4B → ~4x + GC pressure; fix: `int[]`/fastutil/Eclipse Collections |
| Default rule | **ArrayList + HashMap unless you need ordering/thread-safety/range query**; benchmark trước khi optimize |

---

*File answer key cho lesson_06 — không sửa HTML bài học.*
