# Answer Key — Lesson 5: Quản lý Bộ nhớ và Con trỏ (Stack, Heap, Garbage Collection)

> Nguồn: `lessons/stage-01/lesson_05.html` (Stage 1 — Computer Science Fundamentals).
> Tài liệu này dành cho người chấm / tự đối chiếu — **không** hiển thị trong bài học gốc.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### 1.1 Năm câu hiểu biết (Q1–Q5)

**Q1 — Vẽ và chú thích 4 vùng nhớ; `static int counter`, local `int x`, `new Object()` nằm ở đâu?**

4 vùng nhớ của JVM process: **Code Cache** (native code JIT), **Metaspace** (class metadata, native memory, thay PermGen từ Java 8), **Heap** (objects/arrays, GC quản lý, chia Young Gen: Eden 80% + S0/S1 10%, và Old Gen), **Thread Stacks** (mỗi thread một stack `-Xss`, chứa stack frame).

- `static int counter` → **Metaspace** (khung class) + **Heap** (static field nằm trong class instance trên heap/Metaspace theo nghĩa class object); giá trị tĩnh gắn với class, tồn tại suốt vòng đời class loader. Điểm mấu chốt: static field là **GC root**.
- `int x` (local) → **Stack**, trong stack frame của hàm đang chạy; tự động pop khi frame kết thúc.
- `new Object()` → **Heap** (thường Eden của Young Gen); biến local chứa **reference** (4 bytes với compressed oops) vẫn nằm trên stack.

**Q2 — Pass-by-value áp dụng cho reference; `swap(Object a, Object b)` có swap được không?**

**Không swap được.** Java luôn pass-by-value: khi gọi `swap(x, y)`, giá trị được copy là **reference** (địa chỉ object) lên stack frame của `swap`. `a = b; b = temp;` chỉ rebind các biến bản sao `a`, `b` trong callee; reference của `x`, `y` ở caller không đổi. Mutate **qua** reference (`a.field = ...`) vẫn ảnh hưởng object chung, nhưng **rebind** reference thì không — nên hàm swap kiểu này luôn vô hiệu với caller. Đây là lý do Java "không có pass-by-reference".

**Q3 — Vòng đời object từ `new` đến GC; vì sao Young Gen ~1/3 heap nhưng chứa phần lớn object?**

Vòng đời: (1) `new` → allocate trên heap (bump-the-pointer trong TLAB của Eden), trả reference; (2) Young GC khi Eden đầy → mark live từ GC roots, copy live objects Eden → Survivor, clear Eden; (3) mỗi lần survive, age +1; (4) age ≥ TenuringThreshold (mặc định 15) → promote lên Old Gen; (5) object không còn reachable từ GC root → Young GC / Mixed GC thu hồi (thời điểm không xác định).

Young Gen chiếm ~1/3 heap (mặc định) nhưng chứa phần lớn object nhờ **Generational Hypothesis (weak)**: đa số object **chết trẻ**. Allocation rate cao nên phần lớn object mới sinh ra và chết trước khi promote; Old Gen chủ yếu giữ object sống lâu (đã được chứng minh sống qua nhiều GC) — diện tích nhỏ hơn nhưng tỷ lệ live cao. Young GC chỉ quét Eden + Survivor → nhanh (~10–50ms).

**Q4 — `ThreadLocal` trong servlet container tại sao gây leak? Cơ chế nào giữ reference?**

Servlet container (Tomcat, …) **reuse thread** từ thread pool cho nhiều request. `ThreadLocal` lưu value trong `ThreadLocalMap` **của Thread object** (Thread là GC root). Nếu không `remove()` sau request, entry giữ `List<byte[]>` (và buffer trong đó) sống mãi qua các request kế tiếp trên cùng thread → tích lũy vô hạn → OOM. GC root chain: Thread object (live trong pool) → ThreadLocalMap → Entry → value. Fix: `BUFFER.remove()` trong `finally`.

**Q5 — Phân biệt `StackOverflowError` vs `OutOfMemoryError: Java heap space`.**

| Khía cạnh | StackOverflowError | OOM: Java heap space |
|---|---|---|
| Nguyên nhân | Đệ quy không base case / quá sâu; mỗi lời gọi đẩy stack frame, đầy stack (`-Xss`, mặc định ~1MB) | Hết heap: leak, heap quá nhỏ, allocation rate > GC thu hồi |
| Dấu hiệu | Stack trace đệ quy lặp (`at ...recurse` vô hạn) | Stack trace tại `new` / allocation |
| Vùng nhớ | Thread stack | Heap (GC-managed) |
| Xử lý | Chuyển iterative, tăng `-Xss`, dùng explicit stack; Java **không** có tail-call optimization | Heap dump + MAT tìm leak, bounded cache, `ThreadLocal.remove()`, tăng `-Xmx` (nếu thật sự cần), giảm allocation |

### 1.2 Ba câu phân tích tình huống (Q6–Q8)

**Q6 — heapUsed luôn 95%, allocation 500MB/s, pause nhỏ → kết luận gì? Phân biệt high live set vs memory leak.**

Kết luận: **high live set**, không phải leak. Allocation rate cao (500MB/s) nhưng Young GC nhanh (pause nhỏ) cho thấy phần lớn object chết trẻ và được thu hồi — heapUsed cao nghĩa là **nhiều object sống đồng thời** (live set lớn) chứ không phải object chết không được thu hồi.

- **High live set**: heapUsed cao nhưng **ổn định** (plateau), GC thu hồi được nhiều mỗi vòng, reclaimed bytes lớn → cần tăng heap / giảm dữ liệu giữ trong RAM / dùng off-heap (Redis).
- **Memory leak**: heapUsed **tăng tuyến tính** theo thời gian, GC chạy liên tục nhưng reclaimed <2% → eventually `GC overhead limit exceeded` hoặc `Java heap space`.
- Kiểm chứng: vẽ graph heapUsed theo thời gian; nếu plateau → live set; nếu slope dương không dừng → leak. Xem retained set qua MAT.

**Q7 — `new` 1000 lần trong vòng lặp không tốn thời gian — escape analysis & scalar replacement; khi nào mất hiệu lực?**

JIT thực hiện **escape analysis**: chứng minh object không escape khỏi method (không trả ra ngoài, không gán vào field tĩnh, không truyền sang thread khác) → **scalar replacement**: thay object bằng các biến primitive trên stack, **không allocate heap вообще** → gần như miễn phí.

Mất hiệu lực khi object **escape**: (a) object được trả về từ method hoặc gán vào field/collection ngoài scope; (b) virtual call / interface call không devirtualize được → JIT không chắc method nào chạy, không thể phân tích xuyên method; (c) bị thread khác nhìn thấy (escape ra concurrent scope); (d) dùng `-XX:-DoEscapeAnalysis` → allocate thật, benchmark chậm lại thấy rõ. Blackhole của JMH cần để tránh dead-code elimination.

**Q8 — `ByteBuffer.allocateDirect` OOM "Cannot allocate memory" dù heap còn trống — tại sao + 2 cách xử lý.**

Direct buffer sống **off-heap** (native memory), **không** nằm trong `-Xmx`. Giới hạn bởi `-XX:MaxDirectMemorySize` (mặc định = `-Xmx`) và/hoặc RAM/OS. Heap còn trống vẫn OOM vì vùng nhớ khác đã hết. Giải phóng phụ thuộc `Cleaner` chạy khi GC — chậm, không ngay lập tức.

2 cách xử lý: (1) Giảm/kiểm soát allocateDirect — tái sử dụng buffer (pool), dùng heap buffer nếu throughput cho phép, kiểm tra code không allocate mỗi request; (2) Tăng giới hạn: `-XX:MaxDirectMemorySize=...` và/hoặc thêm RAM, hoặc đổi sang cơ chế dùng `Cleaner` chủ động / Netty pooled allocator. Bonus: monitor `BufferPoolMXBean` cho direct buffers.

### 1.3 Hai bài thiết kế hệ thống (Q9–Q10)

**Q9 — Cache in-process cho 10K req/s, 10M key × 1KB.**

- **Heap size**: dữ liệu tối đa 10M × 1KB = ~10GB (chưa tính overhead object/header/HashMap.Node ~16–32 bytes/entry → thực tế có thể 12–15GB). Nếu muốn chứa đủ: `-Xmx16g`–`24g`. Nếu không muốn heap lớn (GC pause): giữ subset trong heap, phần còn lại ra Redis. Công thức capacity (PART 11): `heap = live_set × 2 + allocation_rate × pause × margin`.
- **Structure**: `ConcurrentHashMap` chỉ an toàn concurrency nhưng **không eviction** → OOM. Dùng **Caffeine** (`maximumSize`, `expireAfterWrite`, `recordStats`) — bounded, có eviction theo W-TinyLFU. Guava Cache cũng được.
- **Tránh OOM**: bounded (`maximumSize`), TTL, giới hạn value size, tránh boxing key lớn, TLAB/allocation hợp lý, `-Xmx` đúng capacity, không giữ duplicate copy.
- **Monitor / plan**: Micrometer gauge `jvm.memory.used/max` (tag area=heap) alert >85% 5 phút; hit rate/eviction rate của Caffeine (`recordStats`); khi vượt dung lượng: eviction tự nhiên, plan scale-out (cache per node, giảm TTL) hoặc chuyển phần lớn sang Redis.
- **Trade-off heap vs Redis**: trong-process — latency cực thấp (ns), chi phí GC/RAM node, không chia sẻ giữa instances, giới hạn theo `-Xmx`; Redis — chia sẻ distributed, dữ liệu > RAM heap, network RTT (~ms), cần thêm infra/TTL/eviction phía Redis. Chọn: hot working set nhỏ < vài GB → heap; lớn hơn / cần chia sẻ / nhiều instance → Redis.

**Q10 — Migrate Node.js (leak, crash hàng tuần) sang Java 17.**

- **Phân tích profile hiện tại**: heap snapshot định kỳ (Chrome DevTools), đo allocation rate, xác định leak sources (EventEmitter listener, closure giữ request context, cache không WeakRef), thống kê RPS/latency/data volume hiện tại.
- **Dự báo hành vi mới**: Java có GC tracing (G1 mặc định) thay V8 — khác model leak (Java: static/ThreadLocal/listener; Node: closure + listener). Ước live set, boxing cost, object header overhead (16 bytes/object), cần bao nhiêu heap cho cùng dataset. Heap dùng JFR/GC log để baseline.
- **Rolling migration & rollback**: strangler pattern — migrate theo endpoint/service song song; chạy cả hai, route theo canary %; rollback = chuyển traffic về Node instance; giữ schema/data compatible; không big-bang.
- **Tiêu chí nghiệm thu**: p99 theo SLO (≤ ngưỡng hiện tại), p50 không xấu đi >10%, heapUsed plateau 72h không OOM, không có `GC overhead limit exceeded`, error rate, throughput ≥ baseline, GC pause p99 < SLA, alert/OOM runbook hoạt động.

### 1.4 Bài tổng hợp (Q11) — Postmortem kỹ thuật

Gợi ý khung trả lời (Staff Engineer on-call, OOM 2 lần/đêm, GC log 5000 dòng, heap dump 8GB):

1. **Timeline**: 02:14 OOM lần 1 (crash pod, restart); 02:15 alert page; 02:30 lấy heap dump (`-XX:+HeapDumpOnOutOfMemoryError`); 03:00 phân tích MAT Dominator Tree; 03:40 OOM lần 2; 04:00 mitigating (tăng `-Xmx` tạm / scale replicas); 08:00 root cause xác định; day 2: fix + verify.
2. **Root cause**: (theo bài) `static Map` cache unbounded + `ThreadLocal` không `remove()` trong servlet container → retained heap 2.1GB+ từ GC roots (static field, Thread object). Heap dump: `HashMap$Node[]` chiếm ~68% retained.
3. **Contributing factors**: không alert khi heapUsed >85%; không có bounded cache policy; code review không checklist ThreadLocal; capacity planning thiếu (allocation rate 500 TPS × payload không được ước lượng); thiếu GC log lưu trữ định kỳ.
4. **Action items**:
   - **Ngắn hạn (1–2 ngày)**: fix Caffeine bounded + `ThreadLocal.remove()` trong finally; thêm alert `heapUsed >85% 5ph`, `jvm.gc.pause p99 >200ms`; bật HeapDumpOnOutOfMemoryError; scale-out tạm.
   - **Dài hạn (1–2 tuần)**: policy "mọi static collection phải bounded + TTL"; review toàn bộ ThreadLocal; benchmark JMH cho hot path; capacity formula vào runbook; load test 1h regression gate.
5. **Metrics dashboard**: `jvm.memory.used/max` (heap), `jvm.gc.pause` (p50/p99), `jvm.gc.allocation.rate`, `jvm.gc.live.data.size`, `jvm.threads.live`, Caffeine hit/eviction rate, `process_open_fds`.
6. **Kiến trúc dài hạn gắn khái niệm bài**: tách cache ra ngoài heap (Redis) cho dataset lớn (giảm GC roots giữ object); bất biến (immutable) objects giảm mutation/aliasing; giới hạn vòng đời object ngắn (die young — ủng hộ Generational Hypothesis); ThreadLocal thay bằng request-scoped bean / explicit context; capacity planning: `heap = live_set×2 + allocation_rate×pause×margin`; memory contract per service (heap, GC, alert, OOM runbook).

---

## 2. Đáp án / gợi ý chi tiết các lab PART 10 + rubric

### Lab 1 — "Truy tìm rác trong service payment" (gần production)

**Đáp án / gợi ý:**

1. **Chạy & reproduce**: `java -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=./heap.hprof -Xmx256m -cp . PaymentServiceApplication` → OOM sau ~10 phút (100K task × 1KB + unbounded `CACHE` + `ThreadLocal` tích lũy trên 50 thread).
2. **Mở MAT** (Eclipse Memory Analyzer) → `heap.hprof` → **Leak Suspects Report**.
3. **Dominator Tree**: `HashMap$Node[]` / byte[] chiếm phần lớn retained heap, đường dẫn từ `PaymentServiceApplication.CACHE` (static field) và `ThreadLocal$ThreadLocalMap$Entry` (`RequestContext.buffer` / `BUFFER`).
4. **Truy GC root**: Histogram → chọn object nghi ngờ → *List Objects → with incoming references* → *Path to GC Roots (exclude weak/soft)* → thấy static field / Thread (pool worker) giữ chain.
5. **Fix**:
   ```java
   // Fix 1: bounded cache
   private static final Cache<String, byte[]> CACHE = Caffeine.newBuilder()
       .maximumSize(10_000)
       .expireAfterWrite(Duration.ofMinutes(15))
       .recordStats()
       .build();

   // Fix 2: ThreadLocal remove trong finally
   try {
       BUFFER.get().add(data);
       // ... dùng buffer
   } finally {
       BUFFER.remove();
   }
   ```
6. **Verify**: chạy load test ≥1 giờ với cùng `-Xmx256m` → không OOM; log `Runtime` cho thấy heapUsed plateau ~60%; MAT/heap dump sau chạy không còn retention path từ GC root tới object cũ; Caffeine stats cho thấy eviction xảy động.

**Thời gian ước tính:** 2–3 giờ (15' chạy+OOM, 30–45' MAT, 30' fix, 1h load test verify song song; tổng wall-clock ~2.5h).

**Rubric Lab 1:**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (40%)** | Reproduce OOM được; chỉ ra đúng 2 leak (static unbounded cache + ThreadLocal không remove); fix code chạy được; re-run 1 giờ không OOM; heapUsed plateau <60% | Không reproduce được; chỉ ra sai leak; fix vẫn còn leak; vẫn OOM khi re-run |
| **Performance (30%)** | HeapUsed ổn định, không tăng tuyến tính; MAT không còn retention path; latency/throughput service sau fix không xấu đi đáng kể (so với baseline) | HeapUsed vẫn tăng; retention path vẫn còn; throughput sụp sau fix |
| **Code quality (30%)** | Caffeine có `maximumSize` + `expireAfterWrite` + `recordStats`; `ThreadLocal.remove()` nằm trong `finally`; không bỏ bug ThreadLocal còn lại; có unit test eviction/remove; code rõ ràng | Fix hard-code thiếu TTL; `remove()` không trong finally; không test; còn ThreadLocal leak tiềm ẩn |

### Lab 2 — "Đo thật chi phí con trỏ và object" (JMH benchmark)

**Đáp án / gợi ý:**

1. Maven project với `jmh-core` + `jmh-generator-annprocess` 1.37 → `mvn clean package` → `java -jar target/benchmarks.jar`.
2. **Kết quả mong đợi (đơn vị ns/op)**:
   - `primitiveArray` vs `boxedArray`: boxed chậm hơn **~5–10×** (mỗi `Integer` = object 16 bytes header+field, boxing allocation, cache Integer.valueOf chỉ [-128,127] nên 0..999 vẫn allocate ngoài cache → GC pressure).
   - `allocateNewEachTime` vs `reuseObject`: chênh lệch **nhỏ** (allocation ~1–3ns qua TLAB/bump-pointer; JIT escape analysis có thể scalar-replace `byte[64]`).
   - `passThrough10Layers`: **rất nhanh** (~vài ns) vì JIT inline toàn bộ 10 layer.
3. **Báo cáo 1 trang**: benchmark chậm nhất = `boxedArray` (boxing + object overhead + GC); liên hệ lý thuyết: object header 16 bytes, allocation ~2ns, escape analysis, dead-code elimination → Blackhole.
4. **Extension**: chạy lại với `-XX:-DoEscapeAnalysis` → `allocateNewEachTime` chậm hơn rõ rệt (chứng minh JIT optimize); thêm `String` concat vs `StringBuilder`.

**Thời gian ước tính:** 2–3 giờ (setup Maven 30', chạy benchmark ~15–20' mỗi lần với warmup 5×1s + 5×1s × 3 forks, phân tích + báo cáo 1–1.5h).

**Rubric Lab 2:**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (40%)** | Benchmark build & chạy được qua JMH; đủ 5 benchmark; có Blackhole; warmup/fork đúng; bảng số liệu có unit ± error bar | Không build được; thiếu Blackhole; benchmark chạy 1 iteration không warmup; không có số liệu |
| **Performance (30%)** | Số liệu hợp lý: boxed > primitive 5–10×; allocate≈reuse; passThrough nhanh; có so sánh escape analysis on/off (nếu làm extension) | Số liệu nghịch lý không giải thích được; không chạy đủ fork/iteration |
| **Code quality (30%)** | Annotations JMH đúng (@BenchmarkMode, @Fork, @State); báo cáo giải thích được cause (boxing cost, header, escape analysis); không tối ưu hóa sớm khi chưa đo | Annotations sai; báo cáo chỉ dán số không giải thích; code benchmark có bias (thiếu Blackhole, dùng System.currentTimeMillis…) |

### Lab 3 — "Tối ưu GC cho API p99 < 100ms" (production-like)

**Đáp án / gợi ý:**

1. **Baseline** (`run-baseline.sh`): `-Xlog:gc*` + G1 + `-Xmx4g`, wrk 500 RPS 10 phút → lưu gc.log + wrk output. Phân tích: pause lớn do **Mixed GC ~300ms** (Old Gen ~80% heap), Young GC ~30ms ổn.
2. **3 lần tune**:
   - Tune 1: `-XX:MaxGCPauseMillis=200` → G1 giảm young gen size để đạt target, Mixed GC ít frequent hơn.
   - Tune 2: `-XX:G1NewSizePercent=40 -XX:G1MaxNewSizePercent=70` → tăng young gen → nhiều object chết trong Young GC hơn, ít promotion lên Old → giảm Mixed GC.
   - Tune 3: `-XX:+UseZGC -Xmx8g` → pause sub-ms, p99 ~25ms, nhưng RAM +~10% (colored pointers overhead).
3. **Kết quả tham chiếu** (từ bài): p99 400→180ms (G1 tune) hoặc →25ms (ZGC); throughput 2000→1950 / 1980 RPS.
4. **Quyết định runbook**: throughput-oriented SLA → G1 tune (p99 ~180ms, giảm pause 55%, throughput -2.5%); latency SLA chặt (p99 < 100ms) → ZGC (cần Java 17+, RAM lớn hơn). Ghi ADR với trade-off.

**Thời gian ước tính:** 3–4 giờ (baseline 20', phân tích 30', 3 tune × benchmark 15' + config 10' ≈ 1.5h, tổng hợp/runbook 45').

**Rubric Lab 3:**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (40%)** | Baseline có GC log + wrk; phân tích đúng phase gây pause (Mixed GC); chạy đủ 3 tune; đo p50/p99/p999 mỗi lần; có bảng before/after | Không có baseline; tune sai tham số; thiếu 1 trong 3 tune; không đo lại latency |
| **Performance (30%)** | p99 giảm ≥50% (400→<200ms); throughput không giảm >5%; giải thích được tại sao từng tune hiệu lực | p99 không cải thiện; throughput sụp >5%; chỉ tăng heap không hiểu root cause |
| **Code quality (30%)** | Script shell `set -euo pipefail`, GC log đúng unified logging Java 17; runbook/ADR giải thích trade-off G1 vs ZGC; config production ghi rõ tham số + lý do | Script không tái sử dụng được; không có runbook; chọn GC không gắn SLA |

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Nội dung | Ước lượng |
|---|---|---|
| **Lab 1** | Reproduce OOM → MAT → fix → verify 1h | **2–3 giờ** |
| **Lab 2** | Setup JMH → chạy benchmark → phân tích + báo cáo | **2–3 giờ** |
| **Lab 3** | Baseline GC → 3 lần tune → quyết định runbook | **3–4 giờ** |
| **Tổng 3 labs** | | **7–10 giờ** (khớp "8 giờ" ước tính bài, cộng PART 3–9) |

---

## 4. Đáp án nhanh các câu tự kiểm trong bài

### Flashcards (PART 13)

| Card | Đáp án nhanh |
|---|---|
| **1. Stack vs Heap?** | Stack: tự động ~1ns, 512KB–1MB/thread, LIFO theo frame. Heap: GC quản lý, GB, allocate ~2–3ns, thu hồi không xác định. |
| **2. "Java pass-by-reference" đúng/sai?** | **Sai** — luôn pass-by-value; giá trị copy là reference → trỏ chung object nhưng không rebind được biến caller. |
| **3. GC roots gồm gì?** | Local vars trong stack frame thread sống, static fields, JNI refs, thread objects, class loaders. (Static giữ object sống mãi.) |
| **4. Generational Hypothesis?** | Weak: đa số object chết trẻ → chia Young/Old, Young GC nhanh. Strong: object sống lâu càng khó chết. |
| **5. "GC overhead limit exceeded"?** | JVM >98% thời gian GC nhưng thu hồi <2% heap → leak/heap sai cấu hình; throw OOM fail-fast. |
| **6. Dangling pointer vs use-after-free trong Java?** | C/C++: truy cập memory đã free (UB). Java: không free thủ công, nhưng có logical stale reference (JNI/native, stale cache). |
| **7. Khi nào object allocate trên stack?** | Escape analysis chứng minh không escape method → scalar replacement (primitive trên stack). Dùng Blackhole khi benchmark. |
| **8. `-Xss` kiểm soát gì?** | Kích thước stack mỗi thread. Quá nhỏ → StackOverflow sớm; quá lớn → tốn RAM, giảm số thread tối đa. Mặc định ~1MB, 4–8MB cho đệ quy sâu. |

### Checklist tự đánh giá (PART 14) — tiêu chí đối chiếu

- [ ] Chạy được 4 demo PART 3: `AddressDemo` (swap vô hiệu, identityHashCode bằng), `StackHeapDemo` (n=10, arr[0]=999, ~20 bytes/object), `StackOverflowDemo` (độ sâu theo `-Xss`), `leak.ts` (heapUsed tăng tuyến tính, 1000 listeners).
- [ ] Phân tích 1 heap dump MAT: chỉ được Dominator Tree + Path to GC Roots.
- [ ] Giải thích GC log 1 trang: xác định phase chiếm thời gian (Young/Mixed/Remark) + lý do pause lớn.
- [ ] Hoàn thành Lab 1 (fix leak) + Lab 3 (tune GC) — xem rubric ở trên.
- [ ] Trả lời đúng **≥ 8/11** câu PART 12.
- [ ] Viết "memory contract": heap size, GC config, alert threshold (heap>85% 5ph, gc.pause p99>200ms), runbook OOM.

---

*Answer key được tạo từ nội dung PART 10, 12, 13, 14 của `lesson_05.html`. Các số liệu benchmark/GC là giá trị tham chiếu từ bài; số thực tế tùy JVM/OS/hardware.*
