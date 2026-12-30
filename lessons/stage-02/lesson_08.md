# Stage 02 – Java Mastery – Lesson 08
# JVM Internals: Bộ nhớ, Garbage Collection và cách tối ưu hiệu năng Java production

> **Bài trước**: `stage-02/lesson_07.html` — Concurrency in Java: Threads, Executors, CompletableFuture
> **Bài sau**: `stage-02/lesson_09.html` — TypeScript Advanced Types and Generics
> **Thời lượng ước tính**: 120–150 phút (đọc 40' + lab 70' + assessment 30')

---

## PART 1 – Learning Objectives

**Tên bài**: JVM Internals: Bộ nhớ, Garbage Collection và cách tối ưu hiệu năng Java production
**Module**: Java Mastery (Stage 2) – Lesson 8

### Mục tiêu học tập
1. Mô tả được kiến trúc vùng nhớ JVM (heap, metaspace, stack, PC, native) và luồng dữ liệu khi cấp phát object.
2. Giải thích được Java Memory Model (JMM): happen-before, volatile, atomicity — tại sao lesson 07 concurrency "hoạt động" dưới lớp này.
3. So sánh được Serial / Parallel / G1 / ZGC / Shenandoah theo mục tiêu (throughput vs latency vs footprint).
4. Đọc/hiểu GC log, chẩn đoán được STW pause, thrashing, leak.
5. Áp dụng được bộ công cụ: `jcmd`, `jstat`, JFR, VisualVM, `-Xmx/-Xms`, ergonomics.
6. Ra quyết định tuning có chứng cứ — không "thêm RAM cho đỡ" mù quáng.

### Prerequisites
- Lesson 07: thread, executor, `CompletableFuture`, `volatile`/`synchronized` cơ bản.
- Object creation syntax; hiểu stack vs heap ở mức beginner.

### Liên hệ bài trước / bài sau
- **Bài trước → bài này**: concurrency tạo áp lực lên heap (mỗi task một object) và đặt câu hỏi visibility — đó chính là JMM.
- **Bài sau**: TypeScript/Node chạy trên V8 GC (generational, scavenger/major GC) — so sánh nhanh ở PART 9/13.

---

## PART 2 – Problem First

### Sự cố production (case study mô phỏng trên mô hình công khai từ Netflix/LinkedIn engineering blogs — không bịa số liệu benchmark)

**Symptom**: Service thanh toán Java (Spring Boot) chạy ổn 2 tháng, bỗng `java.lang.OutOfMemoryError: Java heap space` lúc 2h sáng giờ cao điểm. Team "fix" bằng cách tăng `-Xmx` từ `2g` → `6g` → vẫn chết sau 3 tuần.

**Bằng chứng từ GC log**:
- Young GC mỗi ~200ms, tần suất tăng dần.
- Old gen lấp đầy nhanh, có object sống sót qua nhiều GC → nghi leak.
- Hai nghi phạm kinh điển: cache `static Map` không eviction + `ThreadLocal` không `remove()` sau khi dùng trong thread pool của lesson 07 (thread pool **tái sử dụng** thread → `ThreadLocal` sống mãi theo thread, không theo task).

**Câu hỏi mở đầu (Socratic)**:
1. Object chết đi đâu?
2. Tại sao tăng RAM chỉ **trì hoãn** cái chết chứ không chữa?
3. Tại sao stop-the-world (STW) lại bắt buộc phải tồn tại — có cách nào không?

**Kết nối**: Bài này trả lời bằng kiến trúc internals, không bằng "thêm RAM".

---

## PART 3 – Runnable Code First

### 3.1 `MemoryFootprintDemo.java` — đo Runtime stats & kích thước object

```java
// MemoryFootprintDemo.java
public class MemoryFootprintDemo {
    public static void main(String[] args) throws Exception {
        Runtime rt = Runtime.getRuntime();
        System.out.println("== TRƯỚC khi allocate ==");
        printStats(rt);

        // Ép GC để có baseline sạch (chỉ cho demo, KHÔNG dùng trong production code)
        System.gc();
        Thread.sleep(100);
        printStats(rt);

        // Tạo 1M object nhỏ: mỗi object chỉ giữ 1 int
        Object[] arr = new Object[1_000_000];
        for (int i = 0; i < arr.length; i++) {
            arr[i] = new Payload(i);
        }
        System.out.println("== SAU khi tạo 1M Payload ==");
        printStats(rt);

        // Ước lượng footprint trên mỗi object
        long usedBefore = used(rt);
        Object[] probe = new Object[100_000];
        for (int i = 0; i < probe.length; i++) probe[i] = new Payload(i);
        long usedAfter = used(rt);
        System.out.printf("Ước lượng ~%.1f bytes/object (100k sample)%n",
                (usedAfter - usedBefore) / 100_000.0);
        arr = null; // cho phép GC thu hồi
    }

    static long used(Runtime rt) {
        return rt.totalMemory() - rt.freeMemory();
    }

    static void printStats(Runtime rt) {
        System.out.printf("used=%.1f MB | committed=%.1f MB | max=%.1f MB%n",
                used(rt) / 1048576.0,
                rt.totalMemory() / 1048576.0,
                rt.maxMemory() / 1048576.0);
    }

    static final class Payload {
        final int id;
        Payload(int id) { this.id = id; } // object header 12–16B + 4B int + padding
    }
}
```

**Cách chạy**:
```bash
javac MemoryFootprintDemo.java
java -Xmx256m MemoryFootprintDemo
```

**Expected output (mẫu, số cụ thể tùy JVM/OS)**:
```
== TRƯỚC khi allocate ==
used=2.0 MB | committed=8.0 MB | max=256.0 MB
...
== SAU khi tạo 1M Payload ==
used=~17.0 MB | committed=40.0 MB | max=256.0 MB
Ước lượng ~16.0 bytes/object (100k sample)
```

**Giải thích từng bước**:
1. `Runtime` singleton cho biết used/committed/max — `max` chính là `-Xmx`, `committed` là vùng JVM đã mmap từ OS.
2. `System.gc()` chỉ là *gợi ý* (hint); JVM có thể bỏ qua — nhưng với default collector thường chạy Full GC.
3. 1M `Payload` ≈ 16–24 bytes mỗi cái (object header/mark word 12–16 bytes + field + padding đến bội số 8) → vài chục MB, không phải 1M × "size of source code".
4. Đo bằng sample 100k object để tránh self-interference của chính mảng kết quả.

**Cách kiểm tra**: chạy song song `jstat -gc <pid> 1000` để thấy Eden/OCC tăng thật.

---

### 3.2 `LeakReproducer.java` — mô phỏng OOM và bản đã fix

```java
// LeakReproducer.java
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

public class LeakReproducer {
    // LEAK: static cache không eviction — root sống vĩnh viễn qua mọi GC
    private static final List<byte[]> CACHE = new ArrayList<>();

    public static void main(String[] args) {
        boolean fixed = args.length > 0 && args[0].equals("--fixed");
        try {
            for (int i = 0; ; i++) {
                byte[] chunk = new byte[1024 * 1024]; // 1MB
                CACHE.add(chunk);
                if (fixed && CACHE.size() > 64) {
                    // Bản fix: bounded — chỉ giữ 64MB, loại phần tử cũ
                    CACHE.remove(0);
                }
                if (i % 64 == 0) {
                    System.out.printf("chunks=%d | heap used=%.1f MB%n",
                            CACHE.size(), usedMb());
                }
            }
        } catch (OutOfMemoryError e) {
            System.err.println("OOM! chunks=" + CACHE.size());
            throw e; // in stack trace; dump nếu bật flag
        }
    }

    static double usedMb() {
        Runtime rt = Runtime.getRuntime();
        return (rt.totalMemory() - rt.freeMemory()) / 1048576.0;
    }
}
```

**Cách chạy (tái hiện failure)**:
```bash
javac LeakReproducer.java
java -Xmx256m -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=./heap.hprof LeakReproducer
# → OutOfMemoryError: Java heap space + file heap.hprof
```

**Cách chạy (bản đã fix)**:
```bash
java -Xmx256m LeakReproducer --fixed
# → chunks giữ ~64, không crash; used (total−free, gồm garbage chưa GC) dao động tới gần -Xmx trước khi GC thu hồi — live set thật chỉ ~64MB
```

**Expected**: bản leak crash sau khi lấp đầy 256MB; bản fix chạy vô hạn với used dao động ổn định.

**Kiểm tra dump**: mở `heap.hprof` bằng VisualVM / IntelliJ / Eclipse MAT → Dominator Tree → `LeakReproducer.CACHE` giữ gần như toàn bộ heap.

---

### 3.3 `GcBehaviorLab.java` — object lifetime & GC stats

```java
// GcBehaviorLab.java
import java.lang.management.GarbageCollectorMXBean;
import java.lang.management.ManagementFactory;
import java.util.List;

public class GcBehaviorLab {
    // Long-lived: sống xuyên suốt → dễ promotion sang old gen
    private static final List<Object> SESSION_CACHE = new java.util.ArrayList<>();

    public static void main(String[] args) throws Exception {
        System.out.println("GC before: " + gcSnapshot());
        long t0 = System.nanoTime();

        // Pattern 1: short-lived — "dies in eden" (giống request DTO)
        long sink = 0;
        for (int i = 0; i < 5_000_000; i++) {
            byte[] dto = new byte[128];
            dto[0] = (byte) i;
            sink += dto.length;
        }

        // Pattern 2: immortal cache — sống mãi, được GC root giữ
        for (int i = 0; i < 50_000; i++) {
            SESSION_CACHE.add(new byte[1024]); // ~50MB cố ý
        }

        long ms = (System.nanoTime() - t0) / 1_000_000;
        System.out.println("elapsed=" + ms + "ms, sink=" + sink);
        System.out.println("GC after:  " + gcSnapshot());
        // Giữ SESSION_CACHE sống đến cuối: heap vẫn giữ ~50MB → minh họa promotion
        System.out.println("SESSION_CACHE size=" + SESSION_CACHE.size());
    }

    static String gcSnapshot() {
        StringBuilder sb = new StringBuilder();
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            sb.append(gc.getName()).append(": count=").append(gc.getCollectionCount())
              .append(", time=").append(gc.getCollectionTime()).append("ms | ");
        }
        return sb.toString();
    }
}
```

**Cách chạy**:
```bash
javac GcBehaviorLab.java
java -Xlog:gc*:file=gc.log GcBehaviorLab
```

**Expected**: log `gc.log` chứa các dòng young GC (eden trống → copy survivor) và có thể 1 Full GC khi `SESSION_CACHE` tạo áp lực; `GarbageCollectorMXBean` in số lần + tổng thời gian GC.

**Cách đọc GC log (JDK 17 unified logging)**:
```
[0.123s][info][gc] GC(0) Pause Young (Normal) ... 2M->1M(256M) 3.456ms
```
- `2M->1M`: heap trước → sau GC; `256M`: capacity.
- `Pause Young`: minor GC (chỉ young); `Pause Mixed`/`Full`: G1 old cũng bị quét.

---

### 3.4 JMM snippet — visibility & happen-before (kết nối lesson 07)

```java
// JmmVisibilityDemo.java
public class JmmVisibilityDemo {
    // KHÔNG volatile: mỗi thread có thể đọc giá trị cache/register cũ
    static int plain;
    // volatile: write happen-before read tiếp theo của thread khác
    static volatile int vol;

    public static void main(String[] args) throws InterruptedException {
        // Experiment 1: plain field — có thể KHÔNG bao giờ thấy giá trị mới
        Thread t1 = new Thread(() -> {
            while (plain == 0) { /* spin — JIT có thể hoist đọc ra khỏi loop */ }
            System.out.println("[plain] t1 thấy plain=" + plain);
        });
        t1.start();
        Thread.sleep(50);
        plain = 1;
        t1.join(1000);
        if (t1.isAlive()) {
            System.out.println("[plain] t1 VẪN spin — không thấy giá trị mới (visibility failure)");
            t1.interrupt();
            // trong thực tế: dùng Thread.stop deprecated không được; demo kết thúc JVM bằng System.exit
            System.exit(0);
        }

        // Experiment 2: volatile — guaranteed thấy
        Thread t2 = new Thread(() -> {
            while (vol == 0) { /* JIT không được hoist đọc volatile */ }
            System.out.println("[volatile] t2 thấy vol=" + vol);
        });
        t2.start();
        Thread.sleep(50);
        vol = 1;
        t2.join(1000);
        System.out.println("done");
    }
}
```

**Cách chạy**:
```bash
javac JmmVisibilityDemo.java && java JmmVisibilityDemo
```

**Expected**: experiment volatile luôn in `[volatile] t2 thấy vol=1`; experiment plain *có thể* spin vô hạn (phụ thuộc JIT/OS — đó chính là point: không có guarantee).

**Giải thích happen-before (ngắn)**: nếu write `plain=1` (thread main) **happens-before** read của t1 thì t1 chắc chắn thấy `1`. Quy tắc: program order trong cùng thread; unlock→lock cùng monitor; volatile write→read; start→mọi action trong thread; mọi action trong thread→join return. Không có edge nào → không có guarantee → data race.

**Nhắc lại**: `volatile int count; count++; count++` vẫn **race** — `++` là read-modify-write nhiều bước. Cần `AtomicLong`/`synchronized` (lesson 07).

**Cách kiểm tra tổng thể**:
```bash
# terminal 1
java -Xmx256m GcBehaviorLab
# terminal 2 (lấy pid bằng jps)
jstat -gc <pid> 1000
```

---

## PART 4 – First Principles Explanation

### 4.1 Bản chất
JVM là máy ảo có **bộ nhớ phân vùng**. Mọi Java object **instance** sống trên **heap**. Mỗi thread có **stack riêng** chứa các *stack frame* (local variables, operand stack, thông tin method call). Program Counter (PC) trỏ đến bytecode đang chạy của thread đó.

### 4.2 Vùng nhớ chi tiết

| Vùng | Chứa gì | Flag kiểm soát | Ghi chú |
|---|---|---|---|
| **Heap young (Eden + S0 + S1)** | Object mới, short-lived | `-Xms/-Xmx`, `-XX:NewRatio`, `-XX:MaxGCPauseMillis` (G1) | Phần lớn allocation xảy ra ở đây |
| **Heap old** | Object sống sót qua nhiều GC | cùng `-Xmx` | Promotion target |
| **Metaspace** | Class metadata (thay PermGen từ JDK 8) | `-XX:MaxMetaspaceSize` | **Native memory**, không nằm trong `-Xmx` |
| **Stack thread** | Frames: locals, operand stack | `-Xss` (default ~1MB) | Mỗi thread một stack |
| **PC register** | Bytecode index của thread | — | Per-thread |
| **Native memory** | JNI, direct ByteBuffer, thread OS | `-XX:MaxDirectMemorySize` | OOM ở đây **không** hiện trong heap dump mặc định |
| **Code Cache** | Machine code JIT (C1/C2) | `-XX:ReservedCodeCacheSize` | Tràn cache → JIT ngừng biên dịch |

### 4.3 Lifecycle object
```
new → allocate trong Eden (qua TLAB per-thread, không lock)
    → minor GC: object chết = reclaim ngay; sống = copy sang Survivor, age++
    → age vượt threshold (default 15) → promotion sang Old
    → major/full GC: quét old (và sometimes cả heap) → mark-sweep-compact
    → unreachable từ GC roots → reclaim
```

**GC roots**: static field, thread stacks (local vars), JNI refs, referenced classes.

### 4.4 Data flow & performance
- **TLAB (Thread Local Allocation Buffer)**: mỗi thread có vùng Eden riêng → bump pointer, không contention.
- **Object header/mark word** (12–16 bytes): hash code, age bits, lock bits (biased/thin/flat lock).
- **Card table** (~1 byte per 512 bytes heap): write barrier ghi lại old→young reference để minor GC không phải quét cả old.
- **Cache locality**: object liên tiếp trên heap thường gần nhau → pointer dereference nhanh.

### 4.5 JMM (liên kết lesson 07 — nếu lesson 07 có nói về memory visibility/happens-before thì đây là phần "bản chất")
- **Happen-before**: quan hệ thứ tự phải có giữa hai action để action sau *đảm bảo nhìn thấy* effect của action trước. Thiếu edge → data race → JIT/CPU được phép cache/register hóa → bug "chỉ trên production".
- **volatile**: đảm bảo **visibility + ordering** (write happen-before read của volatile variable khác), **KHÔNG** đảm bảo **atomicity** của compound operation (`count++`).
- **synchronized**: cả visibility lẫn atomicity (mutual exclusion), đắt hơn do lock/unlock + có thể STW-ish contention.
- **AtomicLong**: CAS (compare-and-swap) — atomic read-modify-write không lock heavyweight.

### 4.6 Giả định của GC
- Đúng đắn dựa trên **reachability** từ GC roots (không phải "đối tượng còn reference đâu đó" mơ hồ).
- **Escape analysis** (JIT): object không escape method → có thể allocate trên stack hoặc scalar-replace (biến mất hoàn toàn khỏi heap). Đây là lý do "1M object" trong code thực ra còn có thể bị optimize — nhưng array global thì không escape được.
- `System.gc()` chỉ là hint; `-XX:+DisableExplicitGC` có thể vô hiệu hóa hoàn toàn.

---

## PART 5 – Deep Technical Exploration

### 5.1 Architecture
- **JIT C1 (client)**: biên dịch nhanh, ít optimize → dùng khi method còn "nóng" vừa phải.
- **JIT C2 (server)**: optimization sâu (inlining, loop unrolling, escape analysis) → method rất nóng.
- **Tiered compilation** (default): C1 trước, tích lũy profile, rồi C2. `-XX:-TieredCompilation` tắt để so sánh.
- **OopMaps**: tại safepoint, JVM biết chính xác đâu là reference trên stack/register → GC không phải quét mù toàn bộ.
- **Safepoint**: điểm mà thread tự "nghỉ" (loop backedge poll, method return) để JVM dừng tất cả mutator → điều kiện bắt buộc cho GC nhất quán.

### 5.2 Algorithms
- **Mark-Sweep**: đánh dấu sống, quét — không compact → fragmentation.
- **Mark-Compact**: như trên + dồn chỗ → không fragmentation, pause dài hơn.
- **Copying (young)**: copy object sống sang vùng mới (Eden→Survivor, Survivor→Survivor/Old) — O(living), rất nhanh vì young gần như toàn object chết.
- **Tri-color marking + write barrier** (G1 concurrent mark): trắng/xám/đen; write barrier duy trì invariant khi mutator thay đổi graph song song.
- **SATB (Snapshot-At-The-Beginning)** cho G1; **read barrier** cho ZGC/Shenandoah (kiểm tra màu pointer mỗi lần đọc reference).
- **Humongous regions** (G1): object ≥ 50% region → alloc riêng, dễ fragmentation nếu nhiều.
- **Colored pointers / ZPage** (ZGC): 4 byte màu trong 64-bit address → load barrier remap khi cần.

### 5.3 Data structures
- **Card table**: 512 byte/card → 1 byte/card; old gen ghi "dirty card" khi store young ref.
- **Remembered sets (G1)**: per-region biết region khác trỏ tới mình — hỗ trợ partial collection.
- **Bitmap marking** (ZGC/Shenandoah): đánh dấu trong bảng bitmap ngoài heap.
- **Region-based heap** (G1): heap chia region 1–32MB; young = tập region young; humongous riêng.

### 5.4 Concurrency trong GC
- G1/ZGC/Shenandoah: **concurrent mark** → pause chính chủ yếu là remark/final-verify ngắn.
- ZGC/Shenandoah: **read barrier** → pause sub-ms kể cả khi heap tens of GB (nhưng trả giá bằng throughput + thêm work mỗi read).
- Parallel/Serial: hoàn toàn STW trong từng phase → pause dài hơn nhưng đơn giản, throughput cao hơn trên cùng workload nặng allocate.

### 5.5 Failure handling
| Lỗi | Nguyên nhân | Ghi chú |
|---|---|---|
| `OOM: Java heap space` | Leak hoặc footprint > `-Xmx` | Bật heap dump |
| `OOM: Metaspace` | Classloader leak (hot deploy, `defineClass`) | `jcmd VM.classloader_stats` |
| `OOM: unable to create new native thread` | Thread leak / `-Xss` quá lớn / ulimit | Đếm thread |
| `GC overhead limit exceeded` | GC >98% CPU, giải phóng <2% | Nghi leak, **không** vội tắt `-XX:+UseGCOverheadLimit` |
| `StackOverflowError` | Recursion sâu / vòng lặp đệ quy | Tăng `-Xss` chỉ là chữa triệu chứng |
| Safepoint stall | JNI trong vòng lặp, class redefinition | `-XX:+PrintSafepointStatistics` |
| Direct ByteBuffer OOM | Vượt `-XX:MaxDirectMemorySize` | Không nằm trong heap dump mặc định |

### 5.6 Scalability
- Heap tens of GB → GC pause tăng (đặc biệt Serial/Parallel). G1 region-based và ZGC designed để scale.
- **NUMA**: nhiều socket → allocation local node tốt hơn (`-XX:+UseNUMA`).
- **Compressed oops** (`-XX:+UseCompressedOops`): default on với heap < ~32GB → reference 4 byte thay vì 8 → tiết kiệm RAM + cache-friendly. Trên 32GB phải tắt → heap "nặng" hơn thực tế.

---

## PART 6 – Visual Explanation

### 6.1 Sơ đồ vùng nhớ JVM

```mermaid
graph TB
    subgraph JVM["JVM Process"]
        subgraph Heap["Heap (-Xms/-Xmx, -XX:+UseCompressedOops <32GB)"]
            subgraph Young["Young Generation"]
                Eden["Eden<br/>allocation chính (TLAB)"]
                S0["Survivor S0"]
                S1["Survivor S1"]
            end
            Old["Old Generation<br/>promotion target, major GC"]
        end
        Meta["Metaspace (native)<br/>class metadata, -XX:MaxMetaspaceSize"]
        CodeCache["Code Cache<br/>JIT C1/C2 machine code"]
        subgraph Threads["Per-thread"]
            Stack["Stack (-Xss ~1MB)<br/>frames: locals + operand stack"]
            PC["PC register"]
        end
        Native["Native Memory<br/>JNI, direct buffers (-XX:MaxDirectMemorySize), OS threads"]
    end
    Eden --> S0
    S0 --> S1
    S1 --> Old
```

**Giải thích**: Heap bị giới hạn bởi `-Xmx` — đó là giới hạn OOM "Java heap space" kinh điển. Metaspace **ngoài** heap nên `-Xmx` lớn không cứu được Metaspace OOM. Mỗi thread có stack/PC riêng; thread leak → native memory + handle thread cạn kiệt → `unable to create new native thread`. Code Cache tràn → JIT stop → performance lao dốc âm thầm.

### 6.2 Object lifetime

```mermaid
flowchart LR
    A["new"] --> B["TLAB / Eden"]
    B -->|Minor GC: chết| R1["Reclaim ngay"]
    B -->|sống| C["Survivor, age++"]
    C -->|age < threshold| C
    C -->|age >= threshold| D["Promotion → Old"]
    D -->|Major/Full GC| R2["Reclaim nếu unreachable"]
    B -->|được GC root giữ<br/>(static/ThreadLocal/thread stack)| L["LEAK: không bao giờ reclaim<br/>→ OOM"]
    D --> L
```

**Giải thích**: Đường `LEAK` là cốt truyện PART 2: `static List CACHE` và `ThreadLocal` trong thread pool = root mạnh, object không bao giờ unreachable → mọi GC đều thất bại giải phóng → tăng `-Xmx` chỉ đẩy ngày chết xa hơn.

### 6.3 Minor GC copying với 2 thread + TLAB (STW)

```mermaid
sequenceDiagram
    participant M as Mutator Thread 1
    participant J as JVM / GC
    participant M2 as Mutator Thread 2
    Note over M,M2: Mỗi thread có TLAB riêng (bump pointer, không lock)
    M->>M: new Object() → Eden qua TLAB
    M2->>M2: new Object() → Eden qua TLAB
    J->>M: SAFEPoint: dừng mọi mutator (STW)
    J->>M2: SAFEPoint: dừng mọi mutator (STW)
    Note over J: Mark sống từ GC roots (OopMaps)<br/>Copy sống Eden→Survivor, age++<br/>Reclaim phần chết
    J-->>M: tiếp tục
    J-->>M2: tiếp tục
    Note over J: Young GC thường rất ngắn (ms) vì<br/>gần như object đều chết
```

**Giải thích**: STW là **bắt buộc** để graph reference nhất quán khi mark/copy — nếu mutator tiếp tục đổi reference trong lúc GC, GC có thể copy object sai hoặc làm mất reference (dangling). Cải tiến của G1/ZGC là thu hẹp STW xuống phần việc *phải* dừng (remark, chuyển màu), phần mark chạy song song với mutator.

### 6.4 So sánh STW pause theo collector (số liệu minh họa — illustrative; tự đo lại trên benchmark JDK của bạn)

```mermaid
gantt
    title STW pause illustrative (KHÔNG phải benchmark cố định)
    dateFormat X
    axisFormat %s
    section Serial/Parallel
    Pause 10-500ms+ (heap lớn)     :0, 500
    section G1
    Pause ~50-200ms (mục tiêu MaxGCPauseMillis) :0, 200
    section ZGC/Shenandoah
    Pause sub-ms (~0.1-1ms)         :0, 1
```

**Giải thích**: Serial/Parallel tối đa throughput, trả giá bằng pause dài. G1 đặt *mục tiêu* pause (`-XX:MaxGCPauseMillis=200`) qua việc chọn young collection set theo thời gian còn lại — không phải guarantee cứng. ZGC/Shenandoah nhắm sub-ms kể cả heap tens of GB, trả giá bằng read barrier overhead. **Số liệu trên mang tính minh họa — luôn tự đo bằng `jstat`/JFR trên workload thật.**

### 6.5 Sơ đồ JMM: 2 thread × working copy ↔ main memory (HTML/CSS grid)

```html
<div style="display:grid;grid-template-columns:1fr auto 1fr;gap:12px;font-family:monospace">
  <div style="border:1px solid #888;padding:8px;text-align:center">
    <b>Thread 1</b><br/>local/working copy<br/>(register, L1 cache)
  </div>
  <div style="align-self:center">⟷ happens-before<br/>volatile write→read</div>
  <div style="border:1px solid #888;padding:8px;text-align:center">
    <b>Thread 2</b><br/>local/working copy
  </div>
  <div style="grid-column:1/-1;border:2px solid #4a9;text-align:center;padding:8px">
    <b>Main Memory (heap)</b> — volatile write buộc flush &amp; invalidate; plain field KHÔNG có ràng buộc này
  </div>
</div>
```

**Giải thích**: Mỗi thread đọc/ghi qua working copy của mình. Với **plain field**, CPU/JIT được phép giữ giá trị trong register → thread khác không thấy update (visibility failure — demo PART 3.4). Với **volatile**, write happen-before read tiếp theo của thread khác → giá trị phải đi qua main memory (mô hình khái niệm; hiện đại hơn là store buffer invalidate, nhưng guarantee JMM vẫn y như vậy).

---

## PART 7 – Real-World Engineering

### Tình huống 1 – Payment Service OOM (chủ đạo, nối tiếp PART 2)

- **Bối cảnh**: Spring Boot payment, 8GB container, `-Xmx4g`, chạy 2 tháng ổn.
- **Triệu chứng**: OOM `Java heap space` giờ cao điểm; sau khi bump lên 6g, chết lại sau 3 tuần.
- **Công cụ chẩn đoán**:
  ```bash
  # JVM flags bật sẵn khi deploy
  -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=/var/dumps/heap.hprof
  -Xlog:gc*:file=/var/log/gc.log:time,uptime:filecount=10,filesize=50M

  jstat -gcutil <pid> 1000        # xem % old gen tăng đều?
  jcmd <pid> GC.heap_info         # tổng quan regions
  jcmd <pid> VM.flags             # xác nhận flags thực tế
  ```
- **Phát hiện từ dump**: dominator tree — `java.lang.ThreadLocal$ThreadLocalMap` giữ `ArrayList<Transaction>` lớn; root là các thread trong `ThreadPoolExecutor` của lesson 07 (**không remove ThreadLocal sau task**). Ngoài ra một `static Map<Long, Quote>` không eviction.
- **Can thiệp**:
  1. `try/finally { transactionBuffer.remove(); }` sau mỗi task.
  2. Thay `static Map` bằng **Caffeine**: `Caffeine.newBuilder().maximumSize(10_000).expireAfterWrite(10, MINUTES).build()`.
- **Kết quả đo (trước/sau, minh họa — tự tái hiện bằng lệnh trên)**:
  - Trước: old-gen_used tăng đều ~100MB/phút, OOM sau N giờ.
  - Sau: `jstat -gcutil` cho thấy old-genUsed ổn định quanh baseline; soak test 5 phút không OOM.
- **Bài học**: bump `-Xmx` = trì hoãn. Bằng chứng (dump/log) trước, sửa root cause sau.

### Tình huống 2 – High-traffic e-commerce API (Black Friday)

- **Bối cảnh**: 4 vCPU, allocation rate ~500MB/s giờ cao điểm, SLA p99 < 200ms.
- **Chọn G1** (default JDK 9+):
  ```bash
  -XX:MaxGCPauseMillis=200
  -XX:+UseG1GC
  -Xms4g -Xmx4g          # không resize
  ```
- **Vì sao không Serial**: 4 vCPU, Serial dùng 1 core cho GC → CPU GC bottleneck khi allocation rate cao. **Vì sao chưa cần ZGC**: p99 200ms đủ thoải cho G1 với pause mục tiêu ~50–150ms; ZGC thêm overhead chưa chắc cần.

### Tình huống 3 – Low-latency trading/fintech

- **Bối cảnh**: p99 latency < 10ms, heap 16–32GB, jitter là kẻ thù.
- **Chọn ZGC (JDK 15+ production-ready; generational ZGC từ JDK 21 — JEP 429)**:
  ```bash
  -XX:+UseZGC -Xms16g -Xmx16g
  -XX:+AlwaysPreTouch
  -XX:MaxDirectMemorySize=4g
  ```
- **JFR** ghi pause để có dashboard:
  ```bash
  -XX:StartFlightRecording=duration=60s,filename=rec.jfr
  ```
- **Trade-off**: throughput có thể thấp hơn G1 đôi %; cần giám sát pause chặt hơn (JFR/`jcmd JFR.*`).

---

## PART 8 – Failure Scenarios

| # | Triệu chứng | Root cause | Cách phát hiện | Cách xử lý |
|---|---|---|---|---|
| 1 | `OOM: Java heap space` | Leak (static cache, ThreadLocal, listener không remove) hoặc footprint quá lớn | `-XX:+HeapDumpOnOutOfMemoryError` + MAT/VisualVM dominator tree | Sửa leak (bounded cache, `finally remove`); sizing lại sau khi có bằng chứng |
| 2 | `OOM: Metaspace` | Classloader leak (hot deploy, reflection `defineClass` không đóng loader) | `jcmd <pid> VM.classloader_stats` | Đóng classloader đúng cách; tránh deploy nhiều lần trong 1 JVM không restart |
| 3 | `OOM: unable to create new native thread` | Thread leak; `-Xss` quá lớn; `ulimit -u` thấp | `jcmd <pid> Thread.print \| grep -c 'nid'`; `ps -eLf \| grep java` | Dùng pool có cấu hình rõ (lesson 07); giảm `-Xss`; tăng ulimit |
| 4 | `GC overhead limit exceeded` | GC >98% CPU, gần như không giải phóng được | Heap dump + GC log tần suất Full GC | **Tìm leak trước**; không vội tắt `-XX:+UseGCOverheadLimit` (nó chỉ che triệu chứng) |
| 5 | Data race / visibility lạ (giá trị cũ, `long` không atomic 32-bit ngày xưa) | Thiếu happens-before (JMM) | ThreadSanitizer-like reasoning; code review `volatile++`; stress test | `volatile` (visibility), `synchronized` (visibility+atomicity), `AtomicLong` (CAS) |
| 6 | G1 log `to-space exhausted` / evacuation failure | Young gen / collection set không chứa nổi object sống (survivor quá nhỏ, allocation spike) | GC log `to-space exhausted`, pause dài đột biến | Tăng survivor (`-XX:SurvivorRatio`), tăng young size, giảm promotion pressure (sửa leak), cân nhắc `-XX:InitiatingHeapOccupancyPercent` |
| 7 | Safepoint latency spike (request "đóng băng" dù CPU không cao) | Vòng lặp không poll safepoint; JNI loop; class redefinition | `-XX:+PrintSafepointStatistics`; JFR `safepoint` events | Tránh vòng lặp native dài; tách JNI; upgrade JIT behavior qua flag phù hợp |
| 8 | `OutOfMemoryError` direct buffers, heap dump vẫn trống | Direct ByteBuffer vượt `-XX:MaxDirectMemorySize` (native, ngoài heap) | `-XX:MaxDirectMemorySize`; `jcmd <pid> VM.native_memory` (NMT) | Giảm buffer pool; bật NMT theo dõi native; sizing đúng |

**Security angle**: **heap dump chứa dữ liệu nhạy cảm** (token, số thẻ, PII — service thanh toán càng rủi ro). Không upload dump lên service online vô tình; lưu trong storage có access control, xóa sau khi điều tra xong.

---

## PART 9 – Engineering Trade-offs

### Bảng chính — Chọn GC collector

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Serial (`-XX:+UseSerialGC`) | Đơn giản, footprint nhỏ nhất | STW toàn bộ, pause dài | Thấp | Throughput thấp trên nhiều core | Rất thấp | Container 1 CPU, app nhỏ, embedded |
| Parallel (`UseParallelGC`) | Throughput cao (default throughput-oriented) | Pause lớn với heap lớn | Thấp | Throughput cao, latency kém | Thấp | Batch, ETL, nightly jobs |
| G1 (default JDK 9+) | Pause mục tiêu, region-based, cân bằng | Throughput thỉnh thoảng thấp hơn Parallel; nhiều knob | Trung bình | Cân bằng | Trung bình | Đa số service production, heap 4–16GB |
| ZGC | Pause ~sub-ms, scale heap tens of GB | Throughput có thể thấp hơn; cần JDK 15+ (production); memory overhead | Cao | Latency xuất sắc | Trung bình/cao (nhật ký, giám sát) | Low-latency, heap lớn, dịch vụ tương tác |
| Shenandoah | 类似 ZGC, có trong OpenJDK | Cấu hình phức tạp, maturity tùy distro | Cao | Latency tốt | Trung bình | Thay thế ZGC nếu cần |

### Bảng phụ — Kỹ thuật tối ưu khác

| Kỹ thuật | Advantages | Disadvantages | When to use |
|---|---|---|---|
| TLAB (mặc định on) | Bump-pointer allocation, gần như không contention | Lãng phí TLAB dead space chút | Giữ default |
| Compressed oops (on < ~32GB) | Reference 4B, cache-friendly | Tắt trên heap ≥32GB → tăng footprint | Giữ default dưới 32GB |
| `-Xms = -Xmx` | Tránh resize pauses, ổn định RSS | Giữ RAM cố định (kể cả lúc idle) | Production service |
| Escape analysis / `-XX:+DoEscapeAnalysis` | Object không escape → stack alloc / scalar replace | JIT không phải lúc nào cũng tối ưu hóa được | Giữ default |
| Object pooling | Ít allocation khi object nặng thật | **Thường KHÔNG cần với GC hiện đại** — young allocation cực rẻ (TLAB); pooling thêm contention, bug state dính, complexity | Chỉ khi đo thấy pressure thật (object nặng/thường trú, hoặc pool native resource) |

**"Object pooling là anti-pattern với GC hiện đại"** là claim cần **cân nhắc có điều kiện**: đúng với object nhỏ/short-lived (allocation ~ns); sai khi pool giữ object nặng (large buffers, connection) hoặc khi đo bằng JFR cho thấy allocation rate thực sự gây GC overhead — hãy quyết định bằng **allocation rate + JFR**, không bằng cảm tính.

**Chọn theo SLA**:
- Throughput là king (batch) → Parallel/G1.
- Latency p99/p999 (interactive, trading) → G1 với pause mục tiêu chặt, hoặc ZGC/Shenandoah.
- Footprint nhỏ (1 vCPU container) → Serial.

---

## PART 10 – Hands-on Labs

### Lab 1 — Chẩn đoán OOM cho Payment Service (gần production, bắt buộc)

**Problem**: service giả lập có leak `ThreadLocal` + static cache; unit test fail với OOM.

**Starter code**:

```java
// PaymentService.java
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.*;

public class PaymentService {
    // LEAK 1: ThreadLocal không remove — thread pool tái sử dụng thread (lesson 07)
    private static final ThreadLocal<List<Transaction>> TX_BUFFER =
            ThreadLocal.withInitial(ArrayList::new);

    // LEAK 2: static cache không eviction
    private static final java.util.Map<Long, String> QUOTES = new java.util.concurrent.ConcurrentHashMap<>();

    record Transaction(long id, long amount) {}

    public void process(ExecutorService pool, int tasks) throws Exception {
        for (int i = 0; i < tasks; i++) {
            final int id = i;
            pool.submit(() -> {
                List<Transaction> buf = TX_BUFFER.get();
                buf.add(new Transaction(id, id * 100L));
                // giả lập nhiều object hơn
                QUOTES.put((long) id, "quote-" + id + "-".repeat(500));
                // BUG: không TX_BUFFER.remove() → tích lũy vô hạn theo task
                return null;
            });
        }
        pool.shutdown();
        pool.awaitTermination(5, TimeUnit.MINUTES);
    }

    public static void main(String[] args) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(50);
        new PaymentService().process(pool, 50_000);
        System.out.println("OK: no OOM");
    }
}
```

```java
// LeakyCache.java — bounded version cho phần fix
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import java.util.concurrent.TimeUnit;

public class LeakyCache {
    private static final Cache<Long, String> QUOTES = Caffeine.newBuilder()
            .maximumSize(10_000)
            .expireAfterWrite(10, TimeUnit.MINUTES)
            .build();
    // ...
}
```

**Tasks**:
1. Chạy reproduce: `java -Xmx128m -XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=./heap.hprof PaymentService` → OOM.
2. Mở heap dump, tìm dominator (`QUOTES`, `TX_BUFFER` → thread locals).
3. Fix: `try/finally { TX_BUFFER.remove(); }` + Caffeine bounded cho `QUOTES`.
4. Soak test 5 phút với `-Xmx128m`, chạy song song `jstat -gcutil <pid> 1000` → old gen ổn định.

**Test cases**:
- Test: 10k transactions × 50 thread → không OOM, kết quả đúng.
- Test: sau khi task chạy xong, `TX_BUFFER.get()` rỗng (không còn transaction tích lũy).

**Hints**: `jcmd <pid> GC.heap_info`; so sánh `jstat -gcutil` trước/sau.

**Acceptance**: OOM biến mất; `old-gen_used` tăng không vượt ngưỡng (ví dụ < 60% `O` trong `jstat -gcutil`); test xanh.

**Extension**: thêm `-XX:HeapDumpOnOutOfMemoryError` vào Dockerfile; viết runbook 1 trang (triệu chứng → lệnh chẩn đoán → fix pattern).

---

### Lab 2 — Thí nghiệm Garbage Collection & đọc GC log

**Problem**: viết `AllocationLab` allocate 3 pattern object (short-lived, medium, immortal cache), chạy với G1, đọc `-Xlog:gc*`.

```java
// AllocationLab.java
import java.lang.management.*;

public class AllocationLab {
    static final java.util.List<Object> IMMORTAL = new java.util.ArrayList<>();

    public static void main(String[] args) throws Exception {
        long sink = 0;
        long t0 = System.nanoTime();
        for (long iter = 0; iter < 20_000_000L; iter++) {
            byte[] shortLived = new byte[64];      // dies in eden
            sink += shortLived.length;
            if (iter % 1000 == 0) {
                byte[] medium = new byte[4096];    // sống qua vài GC
                sink += medium.length;
                IMMORTAL.add(medium);              // immortal (giới hạn để không OOM demo)
                if (IMMORTAL.size() > 2000) IMMORTAL.remove(0);
            }
        }
        System.out.println("done sink=" + sink + " elapsedMs=" +
                (System.nanoTime() - t0) / 1_000_000);
        for (GarbageCollectorMXBean gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            System.out.println(gc.getName() + " count=" + gc.getCollectionCount()
                    + " timeMs=" + gc.getCollectionTime());
        }
    }
}
```

**Tasks**:
1. Chạy với `-Xmx64m`, `-Xmx256m`, `-Xmx1g` — đo pause p99 từ GC log.
2. Đổi `-XX:MaxGCPauseMillis=50` vs `500` — quan sát young collection set/pause.
3. So sánh `-XX:+UseSerialGC` vs `-XX:+UseG1GC` cùng workload bằng `jstat -gcutil` (GC time %) và log.

```bash
javac AllocationLab.java
java -XX:+UseG1GC -Xmx256m -Xlog:gc*,gc+heap=debug:file=gc-g1.log AllocationLab
java -XX:+UseSerialGC -Xmx256m -Xlog:gc*:file=gc-serial.log AllocationLab
```

**Test cases**: script assert pause p99 < threshold (ví dụ G1 với `MaxGCPauseMillis=200` → p99 < 400ms trên máy local — điều chỉnh theo máy).

**Acceptance**: báo cáo 1 bảng **"collector × pause p50/p99 × throughput (elapsed)"** do chính người học đo — không copy số liệu người khác.

**Extension**: thêm `-Xlog:gc*,heap` và nhận diện promotion (dòng `Promotion` / tuổi object trong log G1).

---

### Lab 3 — Chọn collector cho hệ thống thương mại điện tử (ra quyết định)

**Problem**: workload mô tả — 4 vCPU, 8GB container, allocation rate ~500MB/s giờ cao điểm, SLA p99 < 200ms. Có benchmark snippet từ Lab 2 để tái hiện under load (dùng bài toán allocate liên tục).

**Requirements**: viết **memo kỹ thuật 1 trang**:
1. Chọn **G1 hay ZGC** (hoặc Parallel nếu data chứng minh) — dựa trên **số liệu đo được từ Lab 2**.
2. Flags đề xuất kèm giải thích từng flag.
3. Rủi ro (OOM killer container nếu ergonomics sai; promotion failure; throughput drop).
4. Kế hoạch rollback (flag cũ, canary %, tiêu chí fail-safe: "chuyển lại nếu p99 > 300ms trong 10 phút" — không phải cảm tính).

**Acceptance**: memo có số liệu tự đo, có tiêu chí fail-safe (điều kiện chuyển cờ cụ thể), nêu rõ assumed load và cách tái hiện.

Giữ tối thiểu 3 lab theo cấu trúc yêu cầu.

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì**:
- Đọc được GC log, dùng được `jstat` / heap dump, set được `-Xmx` **có lý do**.
- Nhận diện leak pattern: ThreadLocal, cache unbounded, listener không remove, classloader leak.

**Staff cần sâu hơn**:
- Hiểu trade-off collector **theo SLA của hệ thống mình** (không theo lời đồn Twitter/HN).
- Thiết lập **baseline metrics** làm gate CI/CD: GC pause p50/p99, allocation rate, old-gen promotion rate — ví dụ fail build nếu JFR benchmark vượt ngưỡng.
- Quyết định nâng cấp JDK major **có bằng chứng**: ZGC production-ready từ JDK 15, **generational ZGC từ JDK 21** (JEP 429) — chạy benchmark trên workload thật trước khi phê duyệt fleet-wide.

**Principal quan tâm chiến lược**:
- **Chuẩn hóa JVM flags across fleet**: platform team cung cấp baseline image/flags — tránh 200 service mỗi nơi một kiểu tune.
- **Observability policy**: GC log centralized, dashboard GC theo service tier, alert khi GC overhead / old-gen slope vượt ngưỡng.
- **Buy vs build**: managed runtime (cloud provider GC tuning) vs engineering time tự tune — cân bằng chi phí infra (heap lớn → instance lớn) vs chi phí engineering.
- **Rủi ro tổ chức**: mỗi team tự "tune" không có dữ liệu → thay bằng **template runbook** và **game day** (mô phỏng OOM trong staging, tập chẩn đoán).

**Tranh luận bằng tình huống** (không gán checklist cứng):
> "Team A muốn pooling object cho performance. Bạn Senior说服 họ bằng dữ liệu nào?"

Trả lời chuẩn Staff+: **allocation rate đo bằng JFR + GC log** (pause contribution của young GC) + benchmark before/after — không phải cảm tính "pooling nhanh hơn". Nếu allocation rate thấp / pause đóng góp < ngưỡng SLA → pooling là complexity không cần; nếu object nặng thật (buffer lớn) → cân nhắc pooling có đo.

---

## PART 12 – Knowledge Assessment
*(KHÔNG hiện đáp án — tự làm, đối chiếu với mentor/agent khi nộp)*

### 5 câu hiểu biết
1. Phân biệt heap, metaspace, stack thread: vùng nào chứa object instance, vùng nào chứa class metadata, flag kiểm soát từng vùng?
2. Giải thích TLAB và tại sao nó giảm contention khi allocate trong multi-thread.
3. `volatile` giải quyết vấn đề gì theo JMM và không giải quyết vấn đề gì? (Đưa ra đoạn `volatile int count; count++; count++` hai thread.)
4. Minor GC khác major/full GC ở đâu về phạm vi quét và tác động STW?
5. Tại sao tăng `-Xmx` có thể "chữa" OOM tạm thời nhưng không chữa được leak?

### 3 phân tích tình huống
6. GC log: young GC mỗi 150ms, old gen tăng đều 100MB/phút, `jstat` cho thấy allocation rate 800MB/s — chẩn đoán (leak vs high allocation) và bạn làm gì tiếp theo với bằng chứng nào?
7. Container 4 vCPU/4GB nhưng `-Xmx` default theo host 32GB → JVM nhận OOM killer từ Kubernetes. Giải thích nguyên nhân (ergonomics/`UseContainerSupport`) và cấu hình đúng.
8. Team dùng `ThreadLocal<DecimalFormat>` trong pool executor lesson 07, thỉnh thoảng số tiền thanh toán sai định dạng/lệch — giải thích cơ chế (thread reuse / giá trị cũ từ task trước) và sửa.

### 2 thiết kế hệ thống
9. Thiết kế caching layer cho catalog e-commerce 500k item, 10k QPS: chọn Caffeine bounded vs heap lớn + GC — tiêu chí đo, cấu hình, kế hoạch canh chỉnh.
10. Thiết kế chiến lược JVM tuning & observability cho 200 microservice (flags chuẩn, dashboards GC, alert on GC overhead, quy trình duyệt thay đổi flags).

### 1 bài tổng hợp
11. Viết postmortem (5 phần: timeline, impact, root cause, fix, action items) cho sự cố OOM PaymentService dựa trên PART 2/7 — yêu cầu trích dẫn bằng chứng GC log/heap dump.

---

## PART 13 – Flashcards (8 Q/A)

1. **Q**: Heap khác Metaspace thế nào?
   **A**: Heap chứa object instance (young/old, kiểm soát bởi `-Xmx`); Metaspace chứa class metadata, nằm ở native memory, kiểm soát bởi `-XX:MaxMetaspaceSize` — tăng `-Xmx` không cứu Metaspace OOM.

2. **Q**: Definition: Stop-The-World?
   **A**: Giai đoạn JVM dừng mọi mutator thread (tại safepoint) để GC bảo đảm tính nhất quán của graph reference trong lúc mark/copy.

3. **Q**: Minor GC khác Major GC?
   **A**: Minor quét young gen (copying, nhanh, frequent); Major/Full quét old (hoặc cả heap), pause dài hơn, ít frequent hơn.

4. **Q**: `volatile` vs `AtomicLong`?
   **A**: `volatile`: visibility + ordering (write→read happen-before), **không** atomic cho compound op; `AtomicLong`: CAS cho atomic read-modify-write.

5. **Q**: Happens-before trong 1 câu?
   **A**: Nếu A happens-before B thì mọi hiệu ứng của A nhìn thấy được ở B — dùng để suy luận an toàn dữ liệu giữa thread; thiếu edge → data race.

6. **Q**: Trade-off chính G1 vs ZGC?
   **A**: G1 cân bằng throughput/pause (mục tiêu ms, region-based); ZGC pause sub-ms bằng read barrier, thường đổi lấy throughput/overhead, phù hợp heap rất lớn — chọn theo SLA.

7. **Q**: Failure: `GC overhead limit exceeded` nghĩa là gì?
   **A**: GC chiếm >98% CPU gần như không giải phóng được object → nghi leak, cần heap dump — **không** phải tắt flag là xong.

8. **Q**: Tại sao thường không cần object pooling với GC hiện đại?
   **A**: Allocation young gen cực rẻ (TLAB bump pointer); pooling thêm contention/complexity; chỉ pooling khi **đo thấy** pressure thật (và cân nhắc object nặng/thường trú).

---

## PART 14 – Summary & Completion Criteria

### Core concepts
- 5 vùng nhớ JVM: heap (young/old), metaspace, stack thread, PC, native (+ code cache).
- TLAB + object lifecycle: Eden → Survivor (aging) → Old → reclaim.
- JMM: happen-before, volatile vs synchronized vs Atomic.
- STW & safepoint: tại sao bắt buộc; G1/ZGC thu hẹp STW thế nào.
- 5 collector & tiêu chí chọn (throughput vs latency vs footprint).
- Bộ công cụ: GC log (`-Xlog:gc*`), `jstat`, `jcmd`, JFR, heap dump (MAT/VisualVM).
- Leak pattern: ThreadLocal trong pool, static cache unbounded, classloader leak.

### Takeaways
1. **OOM là triệu chứng** — root cause thường là leak hoặc sizing sai. Luôn có bằng chứng (dump/log) trước khi đổi flag.
2. **Chọn GC theo SLA**, không theo lời đồn — đo pause p50/p99 + throughput trên workload thật.
3. **Concurrency (lesson 07) và memory (bài này)** là hai mặt của cùng một đồng xu JMM — thread pool tái sử dụng thread chính là lý do ThreadLocal leak.

### Checklist tự đánh giá
- [ ] Giải thích được flow Eden→Survivor→Old bằng sơ đồ tự vẽ.
- [ ] Chạy được Lab 1 (fix OOM), đọc được GC log của Lab 2.
- [ ] Trình bày được bảng trade-off 5 collector từ trí nhớ.
- [ ] Đặt được `-Xms/-Xmx` + `-Xlog:gc*` cho một service giả lập và giải thích lý do.
- [ ] Trả lời được 11 câu assessment (tự chấm; đáp án do mentor/agent cung cấp khi nộp).
- [ ] Viết được memo chọn collector cho workload cụ thể (Lab 3).

---

### Nguồn tham chiếu (ưu tiên tài liệu gốc)
- Oracle HotSpot GC Generations / Java SE docs (Memory Management).
- JSR-133 — *The Java Memory Model* (JLS §17.4), Doug Lea et al.
- OpenJDK docs: G1 (JEP 248 era docs), ZGC (JEP 377 ZGC, **JEP 429 Generational ZGC**), Shenandoah.
- Engineering blogs: Netflix Tech Blog, Red Hat developer blog — mô hình sự cố (ThreadLocal/cache leak, container sizing).
- *Raoul-Gabriel Urma et al., "Java Performance"* style practice — measured tuning.
- **Lưu ý số liệu**: các bảng pause/"trước-sau" trong bài mang tính **minh họa / illustrative** — luôn ghi rõ và tự đo lại (`jstat`, JFR, GC log) trên JDK & workload của bạn.
