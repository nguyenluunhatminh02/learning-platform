# Answer Key — Lesson 8: JVM Internals (Bộ nhớ, GC, Tối ưu hiệu năng)

> Nguồn: `lessons/stage-02/lesson_08.html`. Dùng để tự chấm / đối chiếu mentor.
> Số liệu pause "minh họa" trong bài mang tính illustrative — đáp án dưới đây dựa trên nguyên lý, không phải benchmark cố định.

---

## 1. PART 12 — Đáp án 11 câu Assessment

### Phần hiểu biết (5 câu)

**Câu 1 — Phân biệt heap, metaspace, stack thread**

- **Heap**: chứa mọi object *instance* (young: Eden+S0+S1, và old). Kiểm soát bởi `-Xms/-Xmx` (young thêm `-XX:NewRatio`, G1 có `-XX:MaxGCPauseMillis`).
- **Metaspace**: chứa *class metadata* (method, constant pool, layout lớp) — thay PermGen từ JDK 8. Nằm ở **native memory**, kiểm soát bởi `-XX:MaxMetaspaceSize` → **không** nằm trong `-Xmx`; tăng `-Xmx` không cứu `OOM: Metaspace`.
- **Stack thread**: mỗi thread một stack, chứa *stack frame* (local variables, operand stack) cho các frame gọi hàm. Kiểm soát bởi `-Xss` (default ~1MB). Ngoài ra còn PC register (per-thread) và vùng native (JNI, direct buffers).

**Câu 2 — TLAB và tại sao giảm contention**

TLAB (Thread Local Allocation Buffer) là mảnh riêng của Eden cấp cho từng thread. Thread allocate object bằng *bump pointer* trong TLAB của mình → **không lock, không atomic CAS trên shared Eden** → gần như không contention trong multi-thread allocation. Khi TLAB đầy, thread lấy TLAB mới (vài microsecond). Đây là lý do young-gen allocation cực rẻ và tại sao "pooling object" thường không cần.

**Câu 3 — `volatile` giải quyết gì / không giải quyết gì**

- **Giải quyết**: *visibility* + *ordering* theo JMM — write vào volatile happen-before read tiếp theo của volatile variable đó ở thread khác → thread khác chắc chắn thấy giá trị mới; JIT không được hoist/read-cache.
- **Không giải quyết**: *atomicity* của compound operation. Với `volatile int count;` hai thread `count++; count++` vẫn race — `++` là read-modify-write nhiều bước (đọc, cộng, ghi), `volatile` chỉ ràng buộc từng read/write đơn lẻ. Cần `AtomicLong` (CAS) hoặc `synchronized` (mutual exclusion + visibility + atomicity).

**Câu 4 — Minor GC khác major/full GC**

- **Minor GC**: chỉ quét **young gen**, dùng thuật toán *copying* (object sống copy Eden→Survivor, age++), O(số object sống) — rất nhanh vì phần lớn object trẻ đều chết; tần suất cao; pause ngắn (ms).
- **Major/Full GC**: quét **old gen** (Full đôi khi cả heap), mark-sweep-compact → **pause dài hơn**, tần suất thấp hơn. Full GC cũng là lúc promotion/compact xảy ra. Cả hai đều STW ở phase bắt buộc (remark/copy); G1/ZGC thu hẹp STW bằng concurrent mark/read barrier.

**Câu 5 — Tại sao tăng `-Xmx` chỉ "chữa" tạm**

OOM `Java heap space` = live set (hoặc garbage chưa GC) vượt `-Xmx`. Nếu root cause là **leak** (object vẫn *reachable* từ GC roots như static cache, ThreadLocal trong thread pool), GC **không bao giờ reclaim** được — tăng `-Xmx` chỉ nới rộng dung lượng trước khi đầy, đẩy ngày chết ra xa (4g→6g vẫn chết sau 3 tuần). Chữa đúng: làm object **unreachable** (bounded cache, `finally remove()`), rồi mới sizing lại có bằng chứng.

### Phần phân tích tình huống (3 câu)

**Câu 6 — Young GC 150ms, old gen +100MB/phút, allocation 800MB/s**

- **Chẩn đoán phân tách**: 800MB/s là *allocation rate* cao (có thể là workload thật); nhưng **old gen tăng đều 100MB/phút là dấu hiệu leak** (live set tích lũy — nếu chỉ high allocation mà không leak, young objects chết ở eden, old chỉ tăng khi promotion của object sống thật). Trùng hợp cả hai: vừa allocate nhanh vừa có thứ không chết.
- **Bước tiếp theo với bằng chứng**:
  1. Bật `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=...`, lấy GC log `-Xlog:gc*`.
  2. Lấy heap dump (hoặc `jcmd <pid> GC.heap_info`, `jstat -gcutil <pid> 1000` xem slope của `O`).
  3. Mở dump trong MAT/VisualVM → **Dominator Tree**: object giữ nhiều heap nhất (cache static? ThreadLocal? listener?).
  4. Xác định root cause (leak pattern: ThreadLocal không remove, static Map không eviction, listener không remove).
  5. Sửa leak; chỉ sizing lại `jstat` cho thấy old-genUsed ổn định sau fix.
- **Điểm then chốt**: phân biệt "allocation cao nhưng chết ở young" (cần GC tuning) vs "live set tăng đều" (cần sửa leak) bằng **old-gen slope + heap dump**, không phải bằng cảm tính.

**Câu 7 — Container 4 vCPU/4GB nhưng `-Xmx` theo host 32GB → OOM killer**

- **Nguyên nhân**: JVM mặc định (mới) dùng `-XX:+UseContainerSupport` (default on từ JDK 8u191/9+) để detect cgroup và set heap max theo container. Nhưng nếu **tắt flag, hoặc JVM version cũ, hoặc `-Xmx` set cứng to hơn memory limit**, thì RSS của JVM vượt giới hạn cgroup → **Linux OOM killer kill process** (không phải `OutOfMemoryError` Java — process chết đột ngột, không heap dump).
- **Cấu hình đúng**:
  - `-Xmx` ≤ ~75% RAM container (ví dụ 4GB → `-Xmx2-3g`), để lại chỗ cho metaspace, thread stacks, direct buffers, OS page cache.
  - Giữ `-XX:+UseContainerSupport` (default); kiểm tra bằng `jcmd <pid> VM.flags | grep UseContainerSupport`.
  - Đặt cả `-Xms = -Xmx` cho ổn định RSS; bật `-XX:+ExitOnOutOfMemoryError` (tuỳ policy) và CPU limit rõ ràng; monitor RSS container.
  - Nếu dùng JDK cũ → upgrade; luôn set limit cho cả requests/limits của K8s nhất quán.

**Câu 8 — `ThreadLocal<DecimalFormat>` sai format/lệch trong pool**

- **Cơ chế**: thread pool **tái sử dụng thread**. `ThreadLocal` gắn với **thread**, không gắn với task. `DecimalFormat` không thread-safe; với `ThreadLocal` mỗi thread có instance riêng — nhưng nếu: (a) giá trị *khởi tạo một lần* rồi dùng chia sẻ / mutate giữa các task trên cùng thread, hoặc (b) state của `DecimalFormat` (ví dụ internal `DigitList`, `setMaximumFractionDigits` thay đổi giữa task) còn sót từ task trước → task sau đọc state cũ/lệch → số tiền sai định dạng. Thêm nữa nếu có chỗ *share* `DecimalFormat` static (không qua ThreadLocal) thì race nghiêm trọng hơn.
- **Cách sửa**:
  1. Mỗi task: `try/finally { fmt.remove(); }` nếu không cần giữ, hoặc
  2. `ThreadLocal.withInitial(...)` tạo instance *immutable-ish* mỗi lần và **không mutate** giữa các task; hoặc đơn giản nhất: `new DecimalFormat(...)` trong task (allocation rẻ — đúng tinh thần bài: không cần pooling).
  3. Ưu tiên format bằng `String.format`/`BigDecimal.toString()` không mang state.
  4. Unit test stress: 50 thread × nhiều task so sánh kết quả chuẩn.

### Phần thiết kế hệ thống (2 câu)

**Câu 9 — Caching layer catalog 500k item, 10k QPS: Caffeine bounded vs heap lớn + GC**

- **Đề xuất**: **Caffeine bounded** (`maximumSize` + `expireAfterWrite`) thay vì "heap to rồi hy vọng GC". Lý do: 500k item × giá trị ~KB → footprint dự đoán được; unbounded cache = leak + Full GC penalty; bounded cho **hit-rate có thể tối ưu hoá** (LRU/Window-TinyLFU của Caffeine) và OOM nằm trong tầm kiểm soát.
- **Cấu hình mẫu**: `Caffeine.newBuilder().maximumSize(500_000).expireAfterWrite(10, MINUTES).recordStats()`; warm-up theo tier (hot items); cache-aside với invalidation theo item version.
- **Tiêu chí đo**: hit rate (mục tiêu ≥ 90%?), p99 latency cache get, allocation rate (JFR), old-gen slope `jstat`, size thực tế qua `cache.estimatedSize()`.
- **Kế hoạch canh chỉnh**: bắt đầu `maximumSize = working set đo được` (không phải full catalog nếu hit-rate cho phép); quarterly re-measure hit-rate theo mùa sale; nếu miss tăng → tăng size có kiểm chứng RSS; alert khi eviction rate cao đột biến (= size sai).
- **Nếu chọn heap lớn + GC**: chỉ khi working set thực sự ổn định và đo bằng JFR cho thấy pause vẫn trong SLA — thường tốn RAM hơn và vẫn phải bounded để tránh leak.

**Câu 10 — Chiến lược JVM tuning & observability cho 200 microservice**

1. **Flags chuẩn (baseline image)**: platform team cung cấp JVM base image với flag mặc định: `-Xms=-Xmx` (theo tier), `-XX:+UseG1GC -XX:MaxGCPauseMillis=200`, `-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/var/dumps`, `-Xlog:gc*:file=...:time,uptime:filecount=10,filesize=50M`, `-XX:+ExitOnOutOfMemoryError`. Service *chỉ được override qua process có review*.
2. **Dashboards GC**: centralize GC log (ELK/Loki) + metrics từ JMX (`jstat`-style: gc pause, allocation rate, old-gen usage, promotion rate) → dashboard theo service tier (gold/silver/bronze).
3. **Alert**: GC overhead % > ngưỡng, old-gen slope > X%/phút (leak canary), p99 GC pause vượt SLA, Full GC bất ngờ, `GC overhead limit exceeded` trong log.
4. **Quy trình duyệt thay đổi flags**: RFC ngắn → chạy benchmark JFR trên workload representative của service đó → CI gate (fail nếu pause p99 vượt ngưỡng baseline) → canary % → fleet rollout. Flag không có số liệu = không merge.
5. **Game day**: mô phỏng OOM trong staging định kỳ; runbook 1 trang (triệu chứng → lệnh chẩn đoán → fix pattern).

### Bài tổng hợp (1 câu)

**Câu 11 — Postmortem OOM PaymentService (5 phần, trích dẫn bằng chứng)**

Gợi ý cấu trúc (dựa trên PART 2/7):

1. **Timeline**: T+0 service chạy ổn 2 tháng (`-Xmx4g`) → 2h sáng giờ cao điểm: `OutOfMemoryError: Java heap space` → team bump `-Xmx` 4g→6g → 3 tuần sau chết lại → lần này có heap dump.
2. **Impact**: downtime thanh toán giờ cao điểm, giao dịch mất/trùng (định lượng: X phút × Y TPS), tăng dung lượng RAM 50% (cost), sự cố lặp lại làm mất niềm tin.
3. **Root cause** (trích bằng chứng):
   - **GC log**: `Young GC mỗi ~200ms, tần suất tăng dần; old gen lấp nhanh, object sống sót qua nhiều GC` → nghi leak chứ không phải footprint.
   - **Heap dump (dominator tree)**: `ThreadLocal$ThreadLocalMap` giữ `ArrayList<Transaction>` lớn — root là thread trong `ThreadPoolExecutor` **không `remove()` ThreadLocal sau task** (thread pool tái sử dụng thread → ThreadLocal sống theo thread); cộng thêm `static Map<Long, Quote>` không eviction.
   - `jstat -gcutil`: old-genUsed tăng đều ~100MB/phút trước fix.
4. **Fix**: (a) `try/finally { TX_BUFFER.remove(); }` sau mỗi task; (b) thay static Map bằng Caffeine `maximumSize(10_000).expireAfterWrite(10, MINUTES)`. Không tăng thêm `-Xmx`.
5. **Action items**: thêm `-XX:HeapDumpOnOutOfMemoryError` vào Dockerfile; runbook 1 trang; code review checklist "ThreadLocal + pool" (owner: team); soak test 5 phút với `jstat` làm gate trước khi promote; alert old-gen slope; incident game day.

---

## 2. PART 10 — Đáp án / gợi ý chi tiết từng Lab + Rubric

### Lab 1 — Chẩn đoán OOM cho Payment Service (bắt buộc)

**Ước lượng thời gian: 30–35 phút** (reproduce 5', mở dump 10', fix 10', soak test + test 5–10').

**Gợi ý đáp án từng task:**

1. **Reproduce**: `java -Xmx128m -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=./heap.hprof PaymentService` → ném `OutOfMemoryError: Java heap space` sau khi `QUOTES` phình (mỗi entry ~4KB × 50k task) và buffer tích lũy.
2. **Đọc dump** (VisualVM / MAT): Dominator Tree → 2 root: `LeakyCache`/`PaymentService.QUOTES` (ConcurrentHashMap entries) và `ThreadLocal$ThreadLocalMap` của các thread pool → `ArrayList<Transaction>` growing theo task.
3. **Fix**:
   ```java
   pool.submit(() -> {
       try {
           List<Transaction> buf = TX_BUFFER.get();
           buf.add(new Transaction(id, id * 100L));
           QUOTES.put((long) id, "quote-" + id + "-".repeat(4000));
           return null;
       } finally {
           TX_BUFFER.remove(); // dòng then chốt
       }
   });
   ```
   và thay `QUOTES` bằng Caffeine:
   ```java
   private static final Cache<Long, String> QUOTES = Caffeine.newBuilder()
           .maximumSize(10_000)
           .expireAfterWrite(10, TimeUnit.MINUTES)
           .build();
   ```
4. **Soak test**: chạy lại 5 phút với `-Xmx128m`, song song `jstat -gcutil <pid> 1000` → cột `O` (old gen %) **ổn định quanh baseline**, không tăng đều; không OOM.

**Test cases kỳ vọng:**
- 10k transactions × 50 thread → in `OK: no OOM`, kết quả đúng (mỗi task có Transaction của chính nó).
- Sau khi task chạy xong: `TX_BUFFER.get()` rỗng (không còn tích lũy theo thread).
- So sánh trước/sau: trước fix old-genUsed tăng đều; sau fix ổn định < 60% `O`.

**Rubric chấm (100 điểm):**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** — reproduce OOM thành công; dump chỉ ra đúng 2 dominator (QUOTES, TX_BUFFER); fix loại bỏ OOM; 2 test cases xanh | 50 | OOM tái hiện được, dump đúng, soak 5' không OOM, test 10k×50 pass |
| **Performance** — sau fix: `jstat -gcutil` cho old-genUsed ổn định (< 60% O, slope ~0); trước/sau có so sánh bằng số | 30 | Có log `jstat` trước/sau chứng minh slope |
| **Code quality** — `remove()` trong `finally` (không chỉ sau happy path); Caffeine có cả `maximumSize` + `expireAfterWrite`; có runbook/flag Dockerfile (extension) | 20 | Finally đúng chỗ, cache bounded 2 chiều, extension ghi chú rõ |

**Đạt**: ≥ 70 điểm và **Functional ≥ 35** (không có reproduce/fix thì không đạt dù code đẹp).

---

### Lab 2 — Thí nghiệm GC & đọc GC log

**Ước lượng thời gian: 25–30 phút** (chạy 3 heap × 2 collector ~15', phân tích log + bảng 10–15').

**Gợi ý đáp án:**

1. **Ảnh hưởng `-Xmx`**: heap nhỏ (64m) → GC liên tục, pause chiếm % elapsed lớn, có thể Full GC dày đặc; heap lớn (1g) → ít GC hơn nhưng mỗi Full có thể dài hơn; `elapsed` (throughput) thường tốt hơn với heap vừa phải (tránh thrashing).
2. **`MaxGCPauseMillis=50` vs `500`**: G1 chọn young collection set size theo budget pause → budget 50ms → young gen nhỏ hơn / frequent hơn; budget 500ms → young lớn hơn, ít frequent hơn. Pause thực tế *xấp xỉ* mục tiêu chứ không guarantee cứng.
3. **Serial vs G1 (cùng workload)**:
   - Serial: pause dài hơn (STW 1 luồng), nhưng có thể throughput cạnh tranh trên heap nhỏ; `jstat -gcutil` cho % GC time cao khi allocate nhanh.
   - G1: pause ngắn hơn (parallel young, region-based), elapsed thường tốt hơn ở multi-core.
   - Đọc log: `Pause Young (Normal) 2M->1M(256M) 3.4ms` — `before->after(capacity)`.

**Bảng kết quả mẫu (điền bằng số TỰ ĐO — không copy):**

| Collector | Xmx | pause p50 | pause p99 | elapsed (ms) | GC time % (`jstat`) |
|---|---|---|---|---|---|
| Serial | 64m / 256m / 1g | | | | |
| G1 | 64m / 256m / 1g | | | | |
| G1 `MaxGCPauseMillis=50` | 256m | | | | |
| G1 `MaxGCPauseMillis=500` | 256m | | | | |

Cách tính p99: parse các dòng `... X.XXXms` trong log (grep pause duration, sort, lấy phân vị).

**Rubric chấm (100 điểm):**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** — chạy đủ 3 mức Xmx + 2 collector + 2 giá trị MaxGCPauseMillis; có file log thật; parse được pause | 40 | Đủ ma trận chạy, log tồn tại, có lệnh chạy ghi lại |
| **Performance** — bảng "collector × pause p50/p99 × throughput (elapsed)" do người học tự điền số; có diễn giải: heap nhỏ → frequent GC, budget pause ảnh hưởng young size, Serial vs G1 trade-off | 35 | Bảng đủ số, diễn giải đúng hướng, KHÔNG copy số của bài |
| **Code quality** — script/ghi chú cách tái hiện; ghi rõ JDK version + CPU (điều kiện đo); extension (nhận diện promotion) | 25 | Có reproducibility note, điều kiện đo, extension |

**Đạt**: ≥ 70 và Functional ≥ 28.

---

### Lab 3 — Memo chọn collector cho e-commerce (ra quyết định)

**Ước lượng thời gian: 15–20 phút** (nếu đã có số Lab 2; cộng thêm 10' đo ZGC nếu chưa chạy).

**Gợi ý đáp án (khung memo):**

1. **Bối cảnh & SLA**: 4 vCPU, 8GB container, allocation ~500MB/s giờ cao điểm, **p99 < 200ms**.
2. **Số liệu tự đo** (điền từ Lab 2; workload allocate liên tục tái hiện tải):
   | Collector | pause p50 | pause p99 | elapsed |
   |---|---|---|---|
   | G1 | | | |
   | ZGC | | | |
3. **Đề xuất**: với p99 < 200ms và 4 vCPU — **G1 thường là lựa chọn mặc định đủ dùng**:
   ```
   -XX:+UseG1GC -Xms4g -Xmx4g -XX:MaxGCPauseMillis=200
   -XX:+HeapDumpOnOutOfMemoryError -Xlog:gc*:file=gc.log:time,uptime
   ```
   - `UseG1GC`: default JDK 9+, region-based, cân bằng throughput/pause.
   - `Xms=Xmx`: không resize, RSS ổn định, tránh OOM killer container.
   - `MaxGCPauseMillis=200`: khớp SLA p99 (target, không guarantee).
   - **Chọn ZGC** (`-XX:+UseZGC`) *chỉ nếu* số liệu đo cho thấy G1 pause p99 vượt SLA (heap lớn, jitter nghiêm trọng) — khi đó chấp nhận throughput drop đôi %; ghi rõ JDK ≥ 15 (generational ZGC từ JDK 21).
4. **Rủi ro**: OOM killer nếu `-Xmx` > ~75% RAM container; promotion failure / `to-space exhausted` khi leak chưa sửa; throughput drop với ZGC; ergonomics sai khi limit thay đổi.
5. **Rollback & fail-safe**: canary 1 service → "chuyển lại flags cũ nếu **p99 GC pause > 300ms trong 10 phút** hoặc RSS container > 85% trong 5 phút" — tiêu chí số cụ thể, không cảm tính; giữ 1 version flags cũ trong biến cấu hình.

**Rubric chấm (100 điểm):**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** — memo 1 trang đủ 5 mục (bối cảnh/SLA, số liệu, flags, rủi ro, rollback); có lựa chọn G1 hay ZGC (hoặc Parallel) **dựa trên số liệu Lab 2** | 40 | Đủ cấu trúc, có quyết định kèm số liệu |
| **Performance** — số liệu pause/throughput tự đo; đề xuất flags giải thích được từng flag; fail-safe = điều kiện số cụ thể (ví dụ p99 > 300ms / 10 phút) | 35 | Số tự đo, flag có lý do, fail-safe định lượng |
| **Code quality** — assumed load + cách tái hiện được ghi rõ; rủi ro có thật (OOM killer, promotion, throughput); viết súc tích 1 trang | 25 | Reproducible, rủi ro đúng, không lan man |

**Đạt**: ≥ 70 và Functional ≥ 28.

---

## 3. Tổng kết thời gian

| Hạng mục | Ước lượng |
|---|---|
| Lab 1 — Chẩn đoán OOM Payment Service | 30–35 phút |
| Lab 2 — Thí nghiệm GC & đọc log | 25–30 phút |
| Lab 3 — Memo chọn collector | 15–20 phút |
| **Tổng lab** | **~70–85 phút** (bài đặt target 70') |
| Assessment PART 12 (11 câu) | ~30 phút |
| **Tổng bài** | **120–150 phút** (đọc 40' + lab 70' + assessment 30') |

---

## 4. Đáp án nhanh — Tự kiểm trong bài

### Checklist tự đánh giá (PART 14) — "check" khi làm được

1. ✅ Vẽ được flow **Eden → Survivor (age++) → Old (age ≥ 15) → reclaim** + nhánh LEAK (GC root giữ → không bao giờ reclaim).
2. ✅ Chạy được Lab 1 (fix OOM bằng `finally remove()` + Caffeine), đọc được `gc.log` Lab 2 (`before->after(capacity) duration`).
3. ✅ Bảng 5 collector nhớ được khung: Serial (1 CPU, nhỏ), Parallel (batch throughput), G1 (default, cân bằng), ZGC (sub-ms, heap lớn), Shenandoah (tương tự ZGC).
4. ✅ Đặt được `-Xms = -Xmx` + `-Xlog:gc*` + lý do (ổn định RSS, tránh resize pause, có log để chẩn đoán).
5. ✅ Trả lời được 11 câu PART 12 (đối chiếu mục 1).
6. ✅ Memo Lab 3 có số tự đo + fail-safe định lượng.

### Flashcards (PART 13) — 8 đáp án nhanh

| # | Q | A nhanh |
|---|---|---|
| 1 | Heap khác Metaspace? | Heap = object instance (`-Xmx`); Metaspace = class metadata, **native**, `-XX:MaxMetaspaceSize` — tăng `-Xmx` không cứu Metaspace OOM |
| 2 | STW là gì? | JVM dừng mọi mutator tại **safepoint** để GC mark/copy nhất quán |
| 3 | Minor vs Major GC? | Minor = young, copying, nhanh, frequent; Major/Full = old/cả heap, pause dài, ít frequent |
| 4 | `volatile` vs `AtomicLong`? | volatile = visibility + ordering, **không** atomic cho `++`; AtomicLong = CAS atomic RMW |
| 5 | Happens-before 1 câu? | A hb B ⇒ mọi hiệu ứng của A nhìn thấy ở B; thiếu edge → data race |
| 6 | Trade-off G1 vs ZGC? | G1 cân bằng pause mục tiêu ms + throughput; ZGC pause sub-ms bằng read barrier, đổi lấy overhead/throughput — chọn theo SLA |
| 7 | `GC overhead limit exceeded`? | GC > 98% CPU, giải phóng < 2% → **nghi leak, lấy heap dump**; không tắt `UseGCOverheadLimit` (che triệu chứng) |
| 8 | Vì sao thường không cần pooling? | Young allocation cực rẻ (TLAB bump pointer); pooling thêm contention/bug state — chỉ pool khi **JFR đo thấy** pressure thật (object nặng/thường trú) |

---

*Không sửa HTML bài học. File này chỉ để chấm/đối chiếu.*
