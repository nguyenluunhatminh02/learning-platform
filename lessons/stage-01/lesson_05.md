# Bài 5 — Quản lý Bộ nhớ và Con trỏ: Stack, Heap, Garbage Collection — Tại sao Java sống sót sau 3 ngày chạy, C++ thì không

> **Stage 01 — Computer Science Fundamentals (Senior)**
> Bài trước: [Bài 4 — Complexity Analysis: Big O Notation](lesson_04.html)
> Bài sau: [Bài 6 — Java Collections Framework Deep Dive](../stage-02/lesson_06.html)
> Thời gian ước tính: 8 giờ

---

## PART 1 — Learning Objectives

### Mục tiêu bài học

Bài này trả lời câu hỏi cốt lõi: **bộ nhớ là tài nguyên hữu hạn, vậy chương trình của bạn đang sử dụng nó như thế nào, và tại sao nó lại "chết" dù không có bug logic?**

Big O (bài 4) mô tả **thời gian**; bài này mô tả **không gian** — hai chiều của performance. Bạn sẽ dùng lại khái niệm `O(n)` khi phân tích chi phí copy object, chi phí quét GC.

### Objectives (SMART)

Sau bài này, bạn sẽ:

1. **Mô tả được 4 vùng nhớ** (Code, Data, Stack, Heap) và gán đúng từng biến vào đúng vùng.
2. **Phân biệt pass-by-value (Java)** và cách "reference được copy by value" — giải thích được tại sao Java **KHÔNG** có pass-by-reference.
3. **Đọc được heap dump / GC log cơ bản** và xác định object nào đang giữ bộ nhớ.
4. **Giải thích nguyên lý** Mark-and-Sweep, Generational Hypothesis, và hoạt động của G1GC (Java 17 default).
5. **Nhận diện và sửa được 5 loại lỗi**: memory leak, dangling reference, stack overflow, buffer overflow, GC overhead.
6. **Đo được chi phí thật** của boxing/unboxing và object allocation bằng JMH.

### Prerequisites

- Bài 4 (Big O Notation)
- Biến / hàm trong Java 17
- Kiến thức command line cơ bản (`javac`, `java`, `mvn`)

### Liên kết bài trước / sau

- **Bài 4 (Big O)** mô tả tốc độ; bài này mô tả bộ nhớ — hai chiều của performance.
- **Bài sau (Stage 2 Lesson 6 — Collections)**: Collections quyết định object được lưu ở đâu trên heap — boxing, object header, layout của `ArrayList`/`HashMap`, tại sao boxing tạo object trên heap.
- Bài này là nền cho **Stage 2 Lesson 8 (JVM Internals: Memory Model, GC)** — bài 8 là chuyên sâu JVM.

---

## PART 2 — Problem First

### Vấn đề thực tế

Service payment xử lý **500 giao dịch/giây**, sau **30 giờ chạy** bị crash với:

```
java.lang.OutOfMemoryError: Java heap space
```

Code review không thấy gì sai — mọi connection đều close, mọi transaction đều commit. Postmortem phát hiện:

- Một `static Map<String, Transaction>` dùng làm cache nội bộ **không bao giờ bị xóa**.
- Một `ThreadLocal<List<byte[]>>` giữ buffer sau khi request kết thúc, vì servlet container **reuse thread** trong pool.

### Câu hỏi Socratic mở đầu

> Nếu JVM tự dọn rác, tại sao application vẫn chết vì thiếu bộ nhớ? Rác đi đâu mà tích lũy?

### Yêu cầu active recall

Trước khi đọc tiếp, hãy ghi ra **3 nguyên nhân** bạn đoán trước. Sau khi đọc xong PART 8, quay lại đối chiếu.

**Cái móc**: PART 8 sẽ quay lại phân tích chính xác postmortem này.

---

## PART 3 — Runnable Code First

### Code 1 — "Con trỏ dưới lớp vỏ Java"

Java không có con trỏ cú pháp như C, nhưng **reference chính là con trỏ được ẩn đi**. Demo này chứng minh điều đó.

**File: `AddressDemo.java`**

```java
public class AddressDemo {
    static class Box {
        int value;
        Box(int v) { this.value = v; }
    }

    public static void main(String[] args) {
        Box a = new Box(10);
        Box b = a;  // b và a trỏ CÙNG object

        System.out.println("identityHashCode(a) = " + System.identityHashCode(a));
        System.out.println("identityHashCode(b) = " + System.identityHashCode(b));
        System.out.println("a == b ? " + (a == b));

        b.value = 99;  // mutate qua b
        System.out.println("a.value sau khi b.value = 99: " + a.value);
        // a.value cũng = 99, vì a và b trỏ cùng object

        // Thử "swap" — chứng minh Java KHÔNG có pass-by-reference
        Box x = new Box(1);
        Box y = new Box(2);
        swap(x, y);
        System.out.println("Sau swap: x.value=" + x.value + ", y.value=" + y.value);
        // x vẫn = 1, y vẫn = 2 — swap không có tác dụng!
    }

    static void swap(Box p, Box q) {
        Box temp = p;
        p = q;
        q = temp;
        // p, q chỉ là BẢN SAO của reference — rebind chúng không ảnh hưởng caller
    }
}
```

**Cách chạy:**

```bash
javac AddressDemo.java
java AddressDemo
```

**Expected output:**

```
identityHashCode(a) = 12345678   (số thực tế sẽ khác)
identityHashCode(b) = 12345678   (GIỐNG a)
a == b ? true
a.value sau khi b.value = 99: 99
Sau swap: x.value=1, y.value=2
```

**Giải thích từng bước:**

1. `Box a = new Box(10)` — biến `a` nằm trên **stack**, chứa reference (địa chỉ) tới object nằm trên **heap**.
2. `Box b = a` — copy reference từ `a` sang `b`. Hai biến, **cùng một object**.
3. `System.identityHashCode()` trả về hash dựa trên **địa chỉ nội tại** của object — hai biến cùng object cho cùng hash.
4. `b.value = 99` — mutate object qua reference `b`, nên `a.value` cũng đổi.
5. Trong `swap(p, q)`: `p` và `q` là **bản sao** của reference `x` và `y`. Rebind `p = q` chỉ thay đổi bản sao, không ảnh hưởng `x`, `y` ở caller.

**Cách kiểm tra thêm:**

Thêm `System.out.println(System.identityHashCode(x))` trước và sau lời gọi `swap` — bạn sẽ thấy hash không đổi, chứng tỏ object không bị hoán đổi.

---

### Code 2 — Stack vs Heap trực quan

**File: `StackHeapDemo.java`**

```java
public class StackHeapDemo {
    static void modifyPrimitive(int x) {
        x = 999;  // chỉ thay đổi bản sao trên stack
    }

    static void modifyObject(int[] arr) {
        arr[0] = 999;  // mutate object trên heap qua reference copy
    }

    public static void main(String[] args) {
        // Primitive: pass-by-value, copy trên stack
        int n = 10;
        modifyPrimitive(n);
        System.out.println("Primitive sau khi gọi hàm: " + n);  // vẫn = 10

        // Object: reference được copy, nhưng trỏ cùng heap object
        int[] arr = new int[]{10};
        modifyObject(arr);
        System.out.println("Object sau khi gọi hàm: " + arr[0]);  // = 999

        // Đo bộ nhớ heap trước/sau khi allocate 10 triệu object
        Runtime rt = Runtime.getRuntime();
        long before = rt.totalMemory() - rt.freeMemory();
        System.out.println("Heap used trước: " + (before / 1_000_000) + " MB");

        Object[] big = new Object[10_000_000];
        for (int i = 0; i < big.length; i++) big[i] = new Object();

        long after = rt.totalMemory() - rt.freeMemory();
        System.out.println("Heap used sau (10M objects): " + (after / 1_000_000) + " MB");
        System.out.println("Chi phí trung bình/object: ~" + ((after - before) / 10_000_000) + " bytes");
    }
}
```

**Cách chạy:**

```bash
javac StackHeapDemo.java
java -Xmx512m StackHeapDemo
```

**Expected output (xấp xỉ):**

```
Primitive sau khi gọi hàm: 10
Object sau khi gọi hàm: 999
Heap used trước: 3 MB
Heap used sau (10M objects): 212 MB
Chi phí trung bình/object: ~20 bytes
```

**Giải thích:**

- Primitive `int n` nằm trên stack frame của `main`. Khi truyền vào `modifyPrimitive`, giá trị `10` được **copy** lên stack frame mới. Thay đổi trong callee không ảnh hưởng caller.
- Mảng `int[] arr` là object trên heap. Reference được copy lên stack frame của `modifyObject`, nhưng **cùng trỏ** tới heap object. Mutate qua reference copy vẫn thay đổi object gốc.
- 10 triệu `Object` tốn ~160MB → mỗi object ~16 bytes (header 12 bytes + padding align 8 bytes). Cộng thêm mảng tham chiếu `Object[10_000_000]` ~40MB (10M × 4 bytes compressed oops), tổng ~200MB → trung bình ~20 bytes/phần tử. Đây là chi phí thật của allocation.

---

### Code 3 — StackOverflowError có kiểm soát

**File: `StackOverflowDemo.java`**

```java
public class StackOverflowDemo {
    static int depth = 0;

    static void recurse() {
        depth++;
        if (depth % 1000 == 0) {
            System.out.println("Depth: " + depth);
        }
        // Không có base case → đệ quy vô hạn
        long[] filler = new long[16];  // 128 bytes mỗi frame → stack nhanh đầy
        recurse();
    }

    public static void main(String[] args) {
        try {
            recurse();
        } catch (StackOverflowError e) {
            System.out.println("StackOverflowError tại depth = " + depth);
            System.out.println("Stack size hiện tại: xem -Xss");
        }
    }
}
```

**Cách chạy (so sánh 2 kích thước stack):**

```bash
# Mặc định (thường 1MB/thread)
javac StackOverflowDemo.java
java StackOverflowDemo

# Stack nhỏ hơn → crash sớm hơn
java -Xss256k StackOverflowDemo

# Stack lớn hơn → đệ quy sâu hơn
java -Xss8m StackOverflowDemo
```

**Expected output (thay đổi theo -Xss):**

```
Depth: 1000
Depth: 2000
...
StackOverflowError tại depth = 14258   (Java 21, -Xss mặc định ~1MB; dao động tùy JVM/OS)

# Với -Xss256k → crash sớm hơn (~depth 2000)
# Với -Xss8m   → depth lên tới ~200000+
```

**Giải thích:**

- Mỗi lời gọi hàm đẩy một **stack frame** lên thread stack. Frame chứa local variables, operand stack, return address.
- `-Xss` quy định kích thước stack mỗi thread. Stack nhỏ → frame đầy nhanh → `StackOverflowError` sớm.
- **Java KHÔNG có tail-call optimization** (theo JVM spec) — mọi đệ quy đều tốn stack frame. Muốn đệ quy sâu phải chuyển sang iterative hoặc tăng `-Xss`.

---

### Code 4 — V8 (TypeScript/Node) không có con trỏ nhưng có closure leak

**File: `leak.ts`**

```typescript
// leak.ts — closure giữ reference qua event listener không remove
import { EventEmitter } from 'events';

const emitter = new EventEmitter();
emitter.setMaxListeners(0);  // tắt warning

function attachLeakyListener(iteration: number) {
    // Array lớn này bị closure giữ lại
    const bigData = new Array(100_000).fill(`payload-${iteration}`);

    const handler = () => {
        // Closure tham chiếu bigData → bigData không bao giờ được GC
        // dù handler không bao giờ được gọi
        console.log(bigData.length);
    };

    emitter.on('tick', handler);
    // Không bao giờ emitter.off('tick', handler) → leak!
}

function printMemory(label: string) {
    const mem = process.memoryUsage();
    console.log(`[${label}] heapUsed: ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB`);
}

printMemory('Start');

for (let i = 0; i < 1000; i++) {
    attachLeakyListener(i);
    if (i % 100 === 0) printMemory(`Iter ${i}`);
}

printMemory('End');
console.log(`Total listeners: ${emitter.listenerCount('tick')}`);
```

**Cách chạy:**

```bash
npm init -y
npm install typescript ts-node @types/node
npx ts-node leak.ts
```

**Expected output (xấp xỉ):**

```
[Start] heapUsed: 8.45 MB
[Iter 0] heapUsed: 18.22 MB
[Iter 100] heapUsed: 102.15 MB
[Iter 200] heapUsed: 195.88 MB
...
[Iter 900] heapUsed: 880.44 MB
[End] heapUsed: 972.31 MB
Total listeners: 1000
```

**Giải thích:**

- V8 (Node.js) dùng **garbage collection** (Orinoco, generational + incremental) — không có con trỏ thủ công.
- Nhưng **closure** trong JavaScript giữ reference tới biến outer scope. Listener đăng ký mà không gỡ → EventEmitter giữ reference tới handler → handler giữ reference tới `bigData` → `bigData` không bao giờ được GC.
- Đây là **memory leak dạng logical** — tương tự `static Map` trong Java.
- `process.memoryUsage().heapUsed` tăng tuyến tính theo số listener, chứng tỏ rác đang tích lũy.

**Cách fix:**

```typescript
emitter.on('tick', handler);
// Sau khi dùng xong:
emitter.off('tick', handler);
```

Hoặc dùng `WeakRef` (ES2021) cho cache:

```typescript
const cache = new Map<string, WeakRef<object>>();
```

---

## PART 4 — First Principles Explanation

### Bản chất: RAM là mảng byte có địa chỉ

Bộ nhớ RAM về vật lý là một dãy byte, mỗi byte có một **địa chỉ** (address). Con trỏ (pointer) là biến chứa địa chỉ đó.

```
Address:   0x1000  0x1001  0x1002  0x1003  ...
Content:   0x48    0x65    0x6C    0x6C    ...
           ('H')   ('e')   ('l')   ('l')   ...
```

Java **ẩn** con trỏ cú pháp (không có `*p`, `&x`), nhưng **reference** trong Java chính là con trỏ — chỉ là bạn không thấy địa chỉ thô.

- Reference trong Java: 4 bytes (compressed oops, khi heap < 32GB) hoặc 8 bytes (64-bit).
- Compressed oops bật mặc định (`-XX:+UseCompressedOops`) → tiết kiệm ~30% heap.

### Lifecycle của biến và object

```
1. Biên dịch → .class file (bytecode)
2. Class loading → Metaspace (trước Java 8 là PermGen)
3. Gọi hàm → đẩy stack frame lên thread stack
4. new Object() → cấp phát trên heap, trả về reference
5. Biến local hết scope → stack frame pop
6. Object không còn reachable → GC thu hồi (không xác định thời điểm)
```

### Data flow khi truyền object vào hàm

```java
void process(Box b) { ... }
Box x = new Box(10);
process(x);
```

1. `x` nằm trên stack frame của `main`, chứa reference (8 bytes) trỏ tới heap object.
2. Khi gọi `process(x)`, reference được **copy** (8 bytes) lên stack frame của `process`, đặt vào biến `b`.
3. `b` và `x` là hai biến độc lập, nhưng **cùng trỏ** một heap object.
4. Mutate `b.field` → thay đổi heap object → `x.field` cũng đổi.
5. Rebind `b = new Box(...)` → chỉ ảnh hưởng `b`, không ảnh hưởng `x`.

Đây là **pass-by-value của reference** — KHÔNG phải pass-by-reference.

### Memory layout chi tiết JVM

```
┌─────────────────────────────────────────┐
│              JVM Process                │
├─────────────────────────────────────────┤
│  Code Cache        (JIT compiled code)  │
│  Metaspace         (class metadata)     │
│  ─────────────────────────────────────  │
│  Heap                                 │
│    ├── Young Gen                      │
│    │     ├── Eden (80%)               │
│    │     ├── Survivor 0 (10%)         │
│    │     └── Survivor 1 (10%)         │
│    └── Old Gen (promoted survivors)   │
│  ─────────────────────────────────────  │
│  Thread Stacks     (mỗi thread 1 stack) │
│  Direct Buffers  (off-heap, native mem) │
└─────────────────────────────────────────┘
```

### Kích thước object trong heap

Mỗi object trên heap có:

- **Header**: 12 bytes (mark word 8 bytes + class pointer 4 bytes với compressed oops)
- **Padding**: align 8 bytes → tổng kích thước bội của 8
- **Fields**: kích thước tùy kiểu

Ví dụ: `class Box { int value; }` → 12 (header) + 4 (int) + 4 (padding) = **20 bytes** → làm tròn 24 bytes.

**Demo dùng JOL (Java Object Layout):**

```java
// Thêm dependency: org.openjdk.jol:jol-core:0.16
import org.openjdk.jol.info.GraphLayout;
import org.openjdk.jol.info.ClassLayout;

public class MemoryLayoutDemo {
    static class Box {
        int value;
    }

    public static void main(String[] args) {
        Box b = new Box();
        System.out.println(ClassLayout.parseClass(Box.class).toPrintable(b));
        System.out.println("Total size: " +
            GraphLayout.parseInstance(b).totalSize() + " bytes");
    }
}
```

**Expected output:**

```
MemoryLayoutDemo$Box object internals:
 OFF  SZ   TYPE DESCRIPTION               VALUE
  0   8        (object header: mark)     0x0000000000000001 (non-biasable; age: 0)
  8   4        (object header: class)    0x01000a08
 12   4    int Box.value                 0
Instance size: 16 bytes
Space losses: 0 bytes internal + 0 bytes external = 0 bytes total

Total size: 16 bytes
```

(VALUE cột header hex tùy JVM; JOL 0.16 có thể in thêm WARNING về Instrumentation — không ảnh hưởng kết quả.)

### Performance: allocation và GC

- **Allocation** trên heap: bump-the-pointer (con trỏ dịch chuyển) → cực nhanh, ~1-3 ns, gần như free.
- **GC pause**: trade-off. Young GC ~10-50ms, Mixed GC ~100-300ms, Full GC ~1-10s.
- **TLAB** (Thread-Local Allocation Buffer): mỗi thread có vùng Eden riêng → allocate không cần lock → song song.

### Giả định cần nêu rõ

- Heap mặc định = 1/4 RAM vật lý (có thể override bằng `-Xmx`).
- Object không được GC khi còn reference reachable từ GC root.
- JIT **escape analysis** có thể scalar-replace object (biến object thành primitive trên stack) → benchmark phải cẩn thận, dùng `Blackhole` của JMH để tránh dead-code elimination.

---

## PART 5 — Deep Technical Exploration

### Kiến trúc: JVM Runtime Data Areas

Theo **Java Virtual Machine Specification SE 17, §2.5** (nguồn: docs.oracle.com/javase/specs/jvms/se17/html):

- **pc register**: mỗi thread có một program counter, lưu địa chỉ instruction đang thực thi.
- **JVM stacks**: mỗi thread có một stack, chứa stack frames. Stack frame chứa local variables array, operand stack, frame data.
- **Heap**: shared giữa tất cả threads, chứa mọi object và array. Là vùng GC quản lý.
- **Method Area (Metaspace)**: lưu class structure, field/method data, constant pool.
- **Run-time constant pool**: per-class, lưu literals và references.
- **Native method stacks**: phục vụ native methods (JNI).

### Thuật toán GC

**Mark-and-Sweep (cơ bản):**

1. **Mark**: bắt đầu từ GC roots, đi theo reference chain, đánh dấu mọi object reachable là "live".
2. **Sweep**: duyệt toàn heap, giải phóng object không được mark.
3. Vấn đề: **fragmentation** — heap bị chia cắt thành các lỗ trống.

**Tricolor marking (G1, CMS):**

- **White**: chưa duyệt, có thể là rác.
- **Grey**: đã thấy, chờ duyệt các reference của nó.
- **Black**: đã duyệt xong, là live.
- Kết thúc: white = garbage.

**Generational Hypothesis:**

- **Weak**: đa số object chết trẻ (die young).
- **Strong**: object đã sống lâu càng khó chết.
- Hệ quả: chia heap thành Young/Old Gen. Young GC chỉ quét Eden + Survivor → nhanh. Old Gen ít được quét hơn.

### Cấu trúc dữ liệu GC

- **Card table**: chia Old Gen thành các "card" 512 bytes. Mỗi card có bit đánh dấu "có thể chứa reference trỏ tới Young Gen".
- **Remembered Set (RSet)**: mỗi region (G1) lưu danh sách region khác trỏ tới nó. Dùng để quét partial thay vì toàn heap.
- **Bitmap marking**: bit map 1 bit/object, tiết kiệm bộ nhớ.
- **TLAB** (Thread-Local Allocation Buffer): vùng Eden riêng mỗi thread, allocate không cần synchronization.

### Concurrency trong GC

- **Stop-the-world (STW)**: pause mọi application thread để GC chạy. Nguyên nhân: cần consistent snapshot.
- **Safepoint**: điểm trong bytecode mà thread có thể dừng an toàn (không trong giữa instruction, không giữ lock nội bộ JVM).
- **G1 phases**:
  - **Young GC**: STW, chỉ quét Young Gen.
  - **Concurrent Mark**: chạy song song với application, đánh dấu live objects.
  - **Remark (STW)**: hoàn tất marking, xử lý reference thay đổi trong concurrent phase.
  - **Cleanup (STW)**: tính toán live data mỗi region, sort theo garbage ratio.
  - **Mixed GC**: thu hồi cả Young và một phần Old (chọn region có nhiều garbage).
- **ZGC / Shenandoah**: pause sub-millisecond, dùng colored pointers / read barriers. ZGC production-ready từ Java 15, Shenandoah từ Java 12.

### Failure handling: các dạng OOM

| Loại | Nguyên nhân | Dấu hiệu |
|------|-------------|----------|
| `Java heap space` | Hết heap, thường do leak hoặc heap quá nhỏ | Stack trace tại `new` |
| `Metaspace` | Quá nhiều class loaded (dynamic proxy, classloader leak) | Stack trace tại class loading |
| `GC overhead limit exceeded` | >98% thời gian GC, thu hồi <2% | Log GC liên tục |
| `Direct buffer memory` | Hết off-heap memory cho ByteBuffer | Stack trace tại `allocateDirect` |
| `Unable to create new native thread` | Hết OS thread / memory cho thread stack | Stack trace tại `Thread.start` |

### Scalability: heap size vs pause time

- Heap lớn → nhiều object → GC scan lâu → pause tăng.
- Trade-off: heap lớn giảm GC frequency nhưng tăng pause duration.
- Giải pháp: G1 với `-XX:MaxGCPauseMillis=200` điều chỉnh young gen size tự động; ZGC pause không tăng theo heap.

### Pointer concepts nâng cao (để hiểu bản chất)

- **Function pointer** (C): biến chứa địa chỉ hàm. Java thay bằng **method reference** (`Runnable r = obj::method`) — thực chất là anonymous class / invokedynamic.
- **vtable** (virtual method table): mỗi class có một bảng trỏ tới method implementations. Khi gọi virtual method, JVM lookup vtable → polymorphism. Chi phí: 1 indirect lookup.
- **Smart pointers** (C++): `unique_ptr` (ownership duy nhất, zero-cost), `shared_ptr` (reference counting). So sánh với Java: Java reference = shared_ptr nhưng GC tự động thay vì ref-count.

---

## PART 6 — Visual Explanation

### Sơ đồ 1: 4 vùng nhớ của process JVM

```mermaid
flowchart TB
    subgraph Process["JVM Process"]
        Code["Code Cache<br/>(JIT compiled code)<br/>0x0000 - 0x1000"]
        Meta["Metaspace<br/>(class metadata)<br/>native memory"]
        Heap["Heap<br/>(objects, arrays)<br/>-Xmx controlled"]
        Stack["Thread Stacks<br/>(frames, locals)<br/>-Xss per thread"]
    end

    Code -->|"contains"| Heap
    Stack -->|"references point to"| Heap
    Meta -->|"describes classes in"| Heap

    style Code fill:#2d5016,stroke:#4a7c28,color:#fff
    style Meta fill:#1e3a5f,stroke:#3d6b99,color:#fff
    style Heap fill:#8b2635,stroke:#b84555,color:#fff
    style Stack fill:#6b4e16,stroke:#997030,color:#fff
```

**Chú thích:**

- **Code Cache**: chứa native code do JIT compiler sinh ra. Có giới hạn (`-XX:ReservedCodeCacheSize`), đầy → JIT stop compiling → performance giảm.
- **Metaspace**: thay thế PermGen từ Java 8, dùng native memory, tự động tăng (có giới hạn `-XX:MaxMetaspaceSize`).
- **Heap**: vùng lớn nhất, GC quản lý, chứa mọi object.
- **Thread Stacks**: mỗi thread có stack riêng, kích thước cố định (`-Xss`), chứa stack frame của các lời gọi hàm.

---

### Sơ đồ 2: Vòng đời của một object

```mermaid
sequenceDiagram
    participant App as Application
    participant Eden as Eden Space
    participant S0 as Survivor 0
    participant S1 as Survivor 1
    participant Old as Old Generation
    participant GC as Garbage Collector

    App->>Eden: new Object()
    Note over Eden: Object sống ở Eden

    App->>GC: Young GC triggered (Eden đầy)
    GC->>Eden: Mark live objects
    GC->>S0: Copy live objects từ Eden
    GC->>Eden: Clear Eden
    Note over S0: Age = 1

    App->>GC: Young GC lần 2
    GC->>S0: Mark live
    GC->>S1: Copy live từ S0
    Note over S1: Age = 2

    App->>GC: Young GC lần N
    GC->>Old: Promote khi age >= TenuringThreshold (mặc định 15)
    Note over Old: Object "già" ở Old Gen

    App->>GC: Mixed GC
    GC->>Old: Thu hồi object chết trong Old
```

**Chú thích:**

- Object mới sinh ra ở **Eden**.
- Young GC copy live objects từ Eden → **Survivor** (S0 hoặc S1, luân phiên).
- Mỗi lần survive, **age** tăng 1.
- Khi age >= **TenuringThreshold** (mặc định 15), object được **promote** lên Old Gen.
- Old Gen được thu hồi bởi **Mixed GC** (G1) hoặc **Old GC**.

---

### Sơ đồ 3: G1GC phases

```mermaid
stateDiagram-v2
    [*] --> YoungGC: Eden đầy
    YoungGC --> ConcurrentMark: cần thu hồi Old
    ConcurrentMark --> Remark: đánh dấu xong concurrent
    Remark --> Cleanup: STW hoàn tất marking
    Cleanup --> MixedGC: chọn region có nhiều garbage
    MixedGC --> YoungGC: lặp lại

    state YoungGC {
        [*] --> ResizeYoung
        ResizeYoung --> CopyLive
        CopyLive --> [*]
    }

    state ConcurrentMark {
        [*] --> InitialMark
        InitialMark --> RootRegionScan
        RootRegionScan --> ConcurrentPreclean
        ConcurrentPreclean --> [*]
    }

    state MixedGC {
        [*] --> ChooseRegions
        ChooseRegions --> CopyYoungAndOld
        CopyYoungAndOld --> [*]
    }
```

**Chú thích:**

- **Young GC** (STW): chỉ thu hồi Young Gen, nhanh (~10-50ms).
- **Concurrent Mark**: chạy song song với application, không pause.
- **Remark** (STW): hoàn tất marking, rất ngắn (~1-5ms).
- **Cleanup** (STW): tính toán garbage ratio mỗi region, sort.
- **Mixed GC** (STW): thu hồi Young + một phần Old (chọn region có garbage cao nhất).
- G1 điều chỉnh tự động để đạt `-XX:MaxGCPauseMillis`.

---

### Sơ đồ 4: GC roots và reference chain

```mermaid
graph LR
    subgraph GCRoots["GC Roots"]
        Stack["Local variables<br/>trong stack frame"]
        Static["Static fields"]
        JNI["JNI references"]
        Thread["Thread objects"]
        CL["Class loaders"]
    end

    subgraph Heap["Heap Objects"]
        A["Object A"]
        B["Object B"]
        C["Object C"]
        D["Object D<br/>(garbage)"]
        E["Object E<br/>(garbage)"]
    end

    Stack -->|ref| A
    Static -->|ref| B
    JNI -->|ref| C
    A -->|field| B
    B -->|field| C
    D -.->|no path from root| E

    style D fill:#555,stroke:#888,color:#fff
    style E fill:#555,stroke:#888,color:#fff
```

**Chú thích:**

- **GC roots**: điểm bắt đầu để GC xác định object nào còn sống.
- Object **reachable** từ root (có path) = live.
- Object **không có path** từ root (như D, E) = garbage, sẽ được thu hồi.
- Đây là lý do `static Map` giữ object sống mãi — static field là GC root.

---

### Bảng màu-coded vùng nhớ (HTML inline)

| Vùng | Vị trí | Kích thước | Quản lý | Tốc độ cấp phát | Thu hồi |
|------|--------|-----------|---------|-----------------|---------|
| **Stack** | RAM, per-thread | 512KB-1MB (mặc định) | Tự động (LIFO) | ~1 ns | Tự động khi frame pop |
| **Heap (Young)** | RAM, shared | 1/3 heap | GC (Young GC) | ~2-3 ns (TLAB) | ~10-50ms pause |
| **Heap (Old)** | RAM, shared | 2/3 heap | GC (Mixed GC) | ~2-3 ns | ~100-300ms pause |
| **Metaspace** | Native memory | Tự động tăng | Class unloading | N/A | Khi classloader chết |
| **Code Cache** | Native memory | 240MB (mặc định) | JIT | N/A | Khi code obsolete |
| **Direct Buffer** | Native memory | `-XX:MaxDirectMemorySize` | `Cleaner` / manual | ~5-10 ns | Khi Cleaner chạy |

---

## PART 7 — Real-World Engineering

### Tình huống A: Payment service OOM (postmortem PART 2)

**Bối cảnh:** Service payment Spring Boot, 500 TPS, chạy ổn định 30 giờ rồi crash `OutOfMemoryError: Java heap space`.

**Điều tra:**

```bash
# 1. Lấy heap dump khi OOM (cấu hình trước)
java -XX:+HeapDumpOnOutOfMemoryError \
     -XX:HeapDumpPath=/var/log/heap.hprof \
     -jar payment-service.jar

# 2. Phân tích bằng Eclipse MAT
# Mở heap.hprof → Leak Suspects Report → Dominator Tree
```

**MAT Dominator Tree phát hiện:**

```
Class Name                  | Retained Heap | %
----------------------------|---------------|------
java.util.HashMap$Node[]    | 2.1 GB        | 68%
  └── com.example.Transaction
      └── static field: PaymentService.cache

byte[] (ThreadLocal)
  └── java.lang.ThreadLocal$ThreadLocalMap$Entry[]
      └── com.example.RequestContext.buffer
```

**Root cause:**

1. `static Map<String, Transaction> cache` — không bounded, không expire. Mỗi transaction thêm vào, không bao giờ xóa.
2. `ThreadLocal<List<byte[]>> buffer` — servlet container (Tomcat) reuse thread trong pool. ThreadLocal không được `remove()` → buffer tích lũy qua nhiều request.

**Fix:**

```java
// Thay static Map bằng Caffeine cache bounded
private final Cache<String, Transaction> cache = Caffeine.newBuilder()
    .maximumSize(10_000)
    .expireAfterWrite(Duration.ofMinutes(15))
    .recordStats()  // để monitor hit rate
    .build();

// ThreadLocal: luôn remove trong finally
private static final ThreadLocal<List<byte[]>> BUFFER =
    ThreadLocal.withInitial(ArrayList::new);

try {
    List<byte[]> buf = BUFFER.get();
    // ... dùng buffer
} finally {
    BUFFER.remove();  // BẮT BUỘC trong servlet container
}
```

**Nguồn tham khảo:**

- Caffeine docs: github.com/ben-manes/caffeine/wiki
- "Java ThreadLocal leaks" — Ben Evans, InfoQ
- Eclipse MAT docs: eclipse.org/mat/documentation.php

**Bài học:**

- Mọi `static` collection phải có eviction strategy (bounded size, TTL).
- Mọi `ThreadLocal` trong servlet container phải `remove()` trong `finally`.
- Heap dump + MAT là công cụ chuẩn để tìm leak.

---

### Tình huống B: High-traffic API — GC pause làm p99 spike

**Bối cảnh:** API nhận 2000 RPS, p50 = 20ms nhưng p99 = 400ms. GC log cho thấy pause 300ms mỗi 30 giây.

**Phân tích:**

```bash
# Bật GC log chi tiết
java -Xlog:gc*:file=gc.log:time,uptime,level,tags \
     -XX:+UseG1GC \
     -Xmx4g -jar api.jar

# Phân tích gc.log
grep "GC(" gc.log | awk '{print $5}' | sort -n | tail -20
```

**Phát hiện:**

- Young GC: 30ms (ổn).
- Mixed GC: 300ms (quá cao).
- Old Gen chiếm 80% heap → Mixed GC phải quét nhiều region.

**Tuning:**

```bash
# 1. Tăng young gen ratio (mặc định G1 tự điều chỉnh, nhưng có thể hint)
-XX:G1NewSizePercent=30    # mặc định 5%
-XX:G1MaxNewSizePercent=60 # mặc định 60%

# 2. Đặt mục tiêu pause
-XX:MaxGCPauseMillis=200

# 3. Tăng heap (nếu RAM cho phép)
-Xmx8g

# 4. Hoặc chuyển sang ZGC (Java 17 production-ready)
-XX:+UseZGC -Xmx8g
```

**Kết quả sau tuning:**

| Metric | Trước | Sau (G1 tune) | Sau (ZGC) |
|--------|-------|---------------|-----------|
| p50 | 20ms | 18ms | 15ms |
| p99 | 400ms | 180ms | 25ms |
| p999 | 800ms | 350ms | 40ms |
| Throughput | 2000 RPS | 1950 RPS | 1980 RPS |

**Trade-off:**

- G1 tune: giảm pause 55%, throughput giảm 2.5%.
- ZGC: pause sub-ms, throughput giảm 1% nhưng cần nhiều RAM hơn (ZGC dùng colored pointers, overhead ~5-10%).

**Liên hệ Big O (bài trước):**

- Allocation rate = O(n) theo số request.
- GC pause = O(live set size) với G1 Young GC, O(1) với ZGC (constant pause).
- Chọn GC dựa trên SLA: throughput-oriented → G1; latency-oriented → ZGC.

---

### Tình huống C: Node.js service leak (TypeScript)

**Bối cảnh:** Service Node.js 24/7, crash hàng tuần với `JavaScript heap out of memory`.

**Điều tra:**

```bash
# Chạy với heap snapshot định kỳ
node --inspect --max-old-space-size=4096 server.js

# Mở Chrome DevTools → Memory tab → Take heap snapshot mỗi 10 phút
# So sánh 2 snapshot: tìm object tăng tuyến tính
```

**Phát hiện:**

- `EventEmitter` listeners tăng tuyến tính theo thời gian.
- Closure giữ reference tới request context lớn.
- Không dùng `WeakRef` cho cache.

**Fix:**

```typescript
// 1. Dùng WeakRef cho cache
const cache = new Map<string, { ref: WeakRef<Response>; ts: number }>();

function getCached(key: string): Response | undefined {
    const entry = cache.get(key);
    if (!entry) return undefined;
    const val = entry.ref.deref();
    if (!val) {
        cache.delete(key);  // đã bị GC
        return undefined;
    }
    return val;
}

// 2. Cleanup listener
emitter.on('data', handler);
// Khi destroy:
emitter.off('data', handler);

// 3. Monitor memory
setInterval(() => {
    const mem = process.memoryUsage();
    metrics.gauge('heap_used', mem.heapUsed);
    if (mem.heapUsed > 0.85 * mem.heapTotal) {
        alert('Heap usage > 85%');
    }
}, 10_000);
```

**Bài học:**

- Node.js cũng có memory leak, dù có GC.
- Closure + EventEmitter là combo nguy hiểm.
- `WeakRef` (ES2021) và `FinalizationRegistry` cho cache.
- Heap snapshot trong Chrome DevTools là công cụ chuẩn.

---

### Câu hỏi monitor

> Bạn sẽ alert trên metric nào?

Gợi ý:

- `jvm.memory.heap.used.percent` > 85% trong 5 phút.
- `jvm.gc.pause` p99 > 200ms.
- `jvm.gc.allocation.rate` tăng đột biến.
- `process_open_fds` / `jvm_threads_live` tăng bất thường.

---

## PART 8 — Failure Scenarios

### Lỗi 1 — Memory leak

**Dấu hiệu:**

- `heapUsed` tăng tuyến tính theo thời gian, không plateau.
- GC chạy thường xuyên nhưng không thu hồi được nhiều.
- Cuối cùng: `OutOfMemoryError: Java heap space`.

**Nguyên nhân phổ biến:**

- `static` collection không bounded.
- `ThreadLocal` không `remove()`.
- Listener/callback không unregister.
- Unclosed resources (Connection, InputStream) — tuy nhiên Java 7+ try-with-resources giảm thiểu.

**Công cụ chẩn đoán:**

```bash
# Heap dump
jmap -dump:live,format=b,file=heap.hprof <pid>

# GC log
java -Xlog:gc*:file=gc.log:time

# VisualVM (real-time monitor)
visualvm  # GUI, connect tới process
```

**Cách fix:**

- Dùng bounded cache (Caffeine, Guava Cache).
- `ThreadLocal.remove()` trong `finally`.
- WeakReference cho cache không quan trọng.
- Profile bằng MAT, tìm dominator tree.

**Verify đã fix:**

- Chạy load test 1 giờ, `heapUsed` phải plateau.
- MAT không còn retention path từ GC root tới object nghi ngờ.

---

### Lỗi 2 — Dangling reference / use-after-free

**Trong Java:**

- Không xảy ra trực tiếp vì GC không free thủ công.
- Nhưng có **logical dangling**: reference trỏ tới object đã bị mutate/replaced → stale cache.

```java
// Stale cache
Map<String, User> cache = new HashMap<>();
cache.put("u1", user);
user.setEmail("new@example.com");  // mutate object trong cache
// Cache vẫn giữ object cũ với email mới → logic sai
```

**Trong JNI/native:**

- JNI có thể giữ pointer tới Java object. Nếu GC di chuyển object (compact), pointer trở thành dangling.
- Fix: dùng `GetObjectField` mỗi lần, hoặc `NewGlobalRef` để pin object.

**Trong TypeScript:**

- Reference tới DOM element đã detached.
- Closure giữ reference tới variable đã reassigned.

```typescript
let data = { big: new Array(1000000) };
const closure = () => console.log(data.big.length);
data = null;  // rebind, nhưng closure vẫn giữ reference cũ
// data cũ không được GC vì closure tham chiếu
```

---

### Lỗi 3 — StackOverflowError

**Dấu hiệu:**

```
Exception in thread "main" java.lang.StackOverflowError
    at com.example.Service.recurse(Service.java:42)
    at com.example.Service.recurse(Service.java:42)
    ...
```

**Nguyên nhân:**

- Đệ quy không có base case, hoặc base case không đạt được.
- Đệ quy quá sâu (>10,000 levels với stack mặc định).

**Cách xử lý:**

1. **Tăng stack size:**

```bash
java -Xss4m MyApp  # 4MB thay vì 1MB mặc định
```

2. **Chuyển sang iterative:**

```java
// Đệ quy
int factorial(int n) {
    if (n <= 1) return 1;
    return n * factorial(n - 1);
}

// Iterative
int factorial(int n) {
    int result = 1;
    for (int i = 2; i <= n; i++) result *= i;
    return result;
}
```

3. **Dùng explicit stack:**

```java
int factorial(int n) {
    Deque<Integer> stack = new ArrayDeque<>();
    while (n > 1) { stack.push(n); n--; }
    int result = 1;
    while (!stack.isEmpty()) result *= stack.pop();
    return result;
}
```

**Lưu ý:** Java **KHÔNG** có tail-call optimization (theo JVM spec). Mọi đệ quy đều tốn stack frame.

---

### Lỗi 4 — Buffer overflow & race condition

**Off-heap memory:**

```java
// Direct ByteBuffer dùng native memory
ByteBuffer buf = ByteBuffer.allocateDirect(1024 * 1024);  // 1MB off-heap

// Nếu allocate quá nhiều:
// OutOfMemoryError: Direct buffer memory
```

**Giới hạn:**

- `-XX:MaxDirectMemorySize` (mặc định = `-Xmx`).
- Direct buffer được giải phóng bởi `Cleaner` (chạy khi GC), không ngay lập tức.

**Race condition với reference:**

```java
class SharedState {
    Object ref;

    void writer() {
        ref = new Object();  // thread A
    }

    void reader() {
        Object r = ref;  // thread B — có thể thấy null hoặc object
        // Không có volatile/synchronized → visibility không đảm bảo
    }
}
```

**Fix:**

- Dùng `volatile` cho reference nếu cần visibility.
- Dùng `AtomicReference` cho atomic update.
- Liên hệ: Stage 2 Lesson 7 (Concurrency).

---

### Lỗi 5 — GC overhead limit exceeded

**Dấu hiệu:**

```
java.lang.OutOfMemoryError: GC overhead limit exceeded
```

**Nguyên nhân:**

- JVM dành >98% thời gian cho GC nhưng thu hồi <2% heap.
- Thường do: memory leak, heap quá nhỏ cho live set, hoặc tạo quá nhiều temporary object.

**Cách xử lý:**

1. **Giảm heap** (nghịch lý nhưng có lý):

```bash
java -Xmx1g MyApp  # thay vì -Xmx8g
# Heap nhỏ → GC nhanh hơn, phát hiện leak sớm hơn
```

2. **Đổi GC:**

```bash
java -XX:+UseZGC MyApp  # ZGC pause thấp, throughput cao
```

3. **Fix leak** (ưu tiên):

- Heap dump + MAT.
- Tìm object chiếm nhiều bộ nhớ nhất.
- Truy vết GC root giữ object.

**Verify:**

- GC log cho thấy frequency giảm, reclaimed bytes tăng.
- `heapUsed` ổn định sau khi fix.

---

### Bảng tóm tắt lỗi — triệu chứng — tool

| Lỗi | Triệu chứng | Tool chẩn đoán | Cách fix |
|-----|-------------|----------------|----------|
| Memory leak | heapUsed tăng tuyến tính | jmap + MAT | Bounded cache, ThreadLocal.remove() |
| Dangling ref | Logic sai, stale data | Code review, test | Immutable objects, cache invalidation |
| StackOverflow | Stack trace đệ quy lặp | Stack trace | Iterative, tăng -Xss |
| Buffer overflow | OOM: Direct buffer | GC log, jmap | Giảm allocateDirect, tăng MaxDirectMemorySize |
| GC overhead | OOM: GC overhead | GC log (-Xlog:gc*) | Fix leak, đổi GC, giảm heap |

---

## PART 9 — Engineering Trade-offs

### Bảng 1: Mô hình quản lý bộ nhớ

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **Manual (C/C++ free/delete)** | Nhanh nhất, không GC pause, kiểm soát hoàn toàn | Dễ leak/dangling/double-free, nguy hiểm | Cao (developer phải nhớ) | Tối ưu được | Low runtime cost, debug cost cao | Game engine, embedded, hệ thống latency cực thấp |
| **Reference counting (Python/Obj-C/TS)** | Deterministic destruction, ít pause | Circular reference leak, overhead per assignment | Trung bình | Pause nhỏ, overhead constant | Trung bình | Cần deterministic destruction, hệ thống nhỏ |
| **Tracing GC Java (G1)** | An toàn, developer productivity cao, không leak thủ công | GC pause, không kiểm soát thời điểm | Thấp khi viết code | Throughput cao, có pause spike | Medium (tuning GC) | Phần lớn backend JVM |
| **Region-based / ZGC** | Pause sub-ms, scalability cao | Phức tạp, đòi tuning, overhead RAM | Cao | Latency ổn định | Cao (cần chuyên gia) | Low-latency trading, real-time systems |
| **Borrow checker (Rust)** | Không GC, an toàn bộ nhớ compile-time | Steep learning curve, compile time lâu | Cao (học ownership) | Tương đương C++ | Thấp runtime, cao training | Hệ thống đòi an toàn + hiệu năng, infrastructure |

### Bảng 2: Pass-by-value Java vs Pass-by-reference C++

| Aspect | Java (pass-by-value of reference) | C++ (pass-by-reference) |
|--------|----------------------------------|------------------------|
| **Syntax** | `void foo(Box b)` — không cú pháp đặc biệt | `void foo(Box& b)` — có `&` |
| **Rebind** | Không thể thay đổi reference của caller | Có thể rebind reference (nhưng hiếm) |
| **Mutate object** | Được, qua reference copy | Được, qua reference |
| **Aliasing** | Luôn có (nhiều reference trỏ cùng object) | Có thể tránh bằng value semantics |
| **Side-effect** | Khó kiểm soát (mutation qua reference) | Rõ ràng hơn (có const reference) |
| **Performance** | Copy reference (8 bytes) | Copy reference (8 bytes) — tương đương |
| **Safety** | Null pointer exception | Dangling reference (nguy hiểm hơn) |

### Khi nào dùng stack vs heap

| Tiêu chí | Stack | Heap |
|----------|-------|------|
| **Kích thước** | Nhỏ, biết trước | Lớn, dynamic |
| **Lifetime** | Ngắn (trong scope) | Dài, cross-scope |
| **Shared** | Không (mỗi thread) | Có (giữa các thread) |
| **Tốc độ** | Cực nhanh (bump pointer) | Nhanh (TLAB), nhưng GC overhead |
| **Ví dụ** | `int x`, `local var` | `new Object()`, collection |

### Object pooling vs allocation

**Khi nào pool:**

- GC pressure cao (allocate hàng triệu object ngắn hạn).
- Object đắt để tạo (connection, thread, buffer lớn).

**Khi nào KHÔNG pool:**

- JIT escape analysis đã tối ưu (scalar replacement).
- Object nhỏ, allocation rẻ (~2ns).
- Pool phức tạp, dễ bug (stale state).

**Benchmark JMH** sẽ chứng minh (Lab 2).

---

## PART 10 — Hands-on Labs

### Lab 1 — "Truy tìm rác trong service payment" (gần production)

**Problem:**

Service Java mô phỏng (Spring Boot nhỏ) crash OOM sau ~10 phút load test.

**Requirements:**

- Chạy load test, lấy heap dump, tìm leak bằng MAT/VisualVM, viết fix, chứng minh service chạy 1 giờ không OOM.

**Starter code:**

```java
// PaymentServiceApplication.java
import java.util.*;
import java.util.concurrent.*;

public class PaymentServiceApplication {
    // BUG 1: static cache không bounded
    private static final Map<String, byte[]> CACHE = new HashMap<>();

    // BUG 2: ThreadLocal không remove
    private static final ThreadLocal<List<byte[]>> BUFFER =
        ThreadLocal.withInitial(ArrayList::new);

    public static void main(String[] args) throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(50);

        for (int i = 0; i < 100_000; i++) {
            executor.submit(() -> {
                String txId = UUID.randomUUID().toString();
                byte[] data = new byte[1024];  // 1KB
                new Random().nextBytes(data);

                // BUG 1: thêm vào cache, không bao giờ xóa
                CACHE.put(txId, data);

                // BUG 2: thêm vào ThreadLocal, không remove
                BUFFER.get().add(data);

                // "Xử lý" transaction
                processTransaction(txId, data);
            });
        }

        executor.shutdown();
        executor.awaitTermination(1, TimeUnit.HOURS);
    }

    private static void processTransaction(String txId, byte[] data) {
        // Giả lập xử lý
        if (data.length < 0) throw new RuntimeException("Invalid");
    }
}
```

**Tasks:**

1. Chạy với `-XX:+HeapDumpOnOutOfMemoryError -Xmx256m`.
2. Sau khi OOM, mở heap dump bằng MAT (Eclipse Memory Analyzer).
3. Phân tích Dominator Tree, tìm object chiếm nhiều bộ nhớ nhất.
4. Truy vết GC root giữ object (Histogram → List Objects → Paths to GC Roots).
5. Fix code: thay `HashMap` bằng Caffeine cache bounded, thêm `BUFFER.remove()` trong `finally`.
6. Re-run load test, chứng minh heapUsed ổn định.

**Expected behavior:**

- Trước fix: heapUsed tăng tuyến tính, OOM sau ~10 phút.
- Sau fix: heapUsed plateau ở ~60% heap, chạy 1 giờ ổn định.

**Test cases:**

- Load test 10 phút: heapUsed < 60%.
- Unit test: cache có `maximumSize`, ThreadLocal có `remove()`.

**Hints:**

- Tìm `static` field trong MAT.
- Tìm `ThreadLocal` trong dominator tree.

**Acceptance criteria:**

- OOM không xảy ra sau 1 giờ load.
- MAT không còn retention path từ GC root tới object leak.

**Extension:**

- Thêm alert theo `heapUsed %` (dùng Micrometer gauge).
- Viết unit test xác nhận cache eviction hoạt động.

---

### Lab 2 — "Đo thật chi phí của con trỏ và object" (benchmark)

**Problem:**

Junior dev khẳng định "tạo object trong vòng lặp chẳng tốn gì". Bạn phải chứng minh/sập bằng số liệu.

**Requirements:**

- Viết benchmark JMH so sánh:
  - (a) Primitive array vs Integer boxing.
  - (b) Allocate object mới mỗi iteration vs reuse.
  - (c) Pass object qua 10 layers hàm.

**Starter code (Maven project):**

```xml
<!-- pom.xml -->
<dependencies>
    <dependency>
        <groupId>org.openjdk.jmh</groupId>
        <artifactId>jmh-core</artifactId>
        <version>1.37</version>
    </dependency>
    <dependency>
        <groupId>org.openjdk.jmh</groupId>
        <artifactId>jmh-generator-annprocess</artifactId>
        <version>1.37</version>
    </dependency>
</dependencies>
```

```java
// AllocationBenchmark.java
import org.openjdk.jmh.annotations.*;
import org.openjdk.jmh.infra.Blackhole;
import java.util.concurrent.TimeUnit;

@BenchmarkMode(Mode.AverageTime)
@OutputTimeUnit(TimeUnit.NANOSECONDS)
@Warmup(iterations = 5, time = 1)
@Measurement(iterations = 5, time = 1)
@Fork(3)
@State(Scope.Thread)
public class AllocationBenchmark {

    @Benchmark
    public void primitiveArray(Blackhole bh) {
        int[] arr = new int[1000];
        for (int i = 0; i < arr.length; i++) arr[i] = i;
        bh.consume(arr);
    }

    @Benchmark
    public void boxedArray(Blackhole bh) {
        Integer[] arr = new Integer[1000];
        for (int i = 0; i < arr.length; i++) arr[i] = i;  // boxing!
        bh.consume(arr);
    }

    @Benchmark
    public void allocateNewEachTime(Blackhole bh) {
        for (int i = 0; i < 1000; i++) {
            byte[] obj = new byte[64];
            bh.consume(obj);
        }
    }

    @Benchmark
    public void reuseObject(Blackhole bh) {
        byte[] obj = new byte[64];
        for (int i = 0; i < 1000; i++) {
            // reuse cùng object
            bh.consume(obj);
        }
    }

    @Benchmark
    public void passThrough10Layers(Blackhole bh) {
        byte[] obj = new byte[64];
        bh.consume(layer1(obj));
    }

    private byte[] layer1(byte[] o) { return layer2(o); }
    private byte[] layer2(byte[] o) { return layer3(o); }
    private byte[] layer3(byte[] o) { return layer4(o); }
    private byte[] layer4(byte[] o) { return layer5(o); }
    private byte[] layer5(byte[] o) { return layer6(o); }
    private byte[] layer6(byte[] o) { return layer7(o); }
    private byte[] layer7(byte[] o) { return layer8(o); }
    private byte[] layer8(byte[] o) { return layer9(o); }
    private byte[] layer9(byte[] o) { return layer10(o); }
    private byte[] layer10(byte[] o) { return o; }
}
```

**Tasks:**

1. Chạy `mvn clean package`.
2. Chạy `java -jar target/benchmarks.jar`.
3. Phân tích score (ops/s, error bar).
4. Viết báo cáo 1 trang: benchmark nào chậm nhất, tại sao, liên hệ lý thuyết (boxing cost, allocation cost, escape analysis).

**Expected behavior:**

- `boxedArray` chậm hơn `primitiveArray` ~5-10x (boxing + object overhead).
- `allocateNewEachTime` vs `reuseObject`: chênh lệch nhỏ (JIT có thể optimize).
- `passThrough10Layers`: rất nhanh (JIT inline).

**Test cases:**

- Warmup 5 iterations, fork 3, cùng JVM flags.
- Dùng `Blackhole` để tránh dead-code elimination.

**Hints:**

- Đọc JMH userguide: github.com/openjdk/jmh.
- So sánh với `-XX:-DoEscapeAnalysis` để thấy JIT optimize.

**Acceptance criteria:**

- Có bảng số liệu với unit ops/s ± error bar.
- Báo cáo giải thích được tại sao kết quả như vậy.

**Extension:**

- Thử escape analysis bật/tắt: `-XX:-DoEscapeAnalysis`.
- Thêm benchmark: `String` vs `StringBuilder` trong loop.

---

### Lab 3 — "Tối ưu GC cho API p99 < 100ms" (production-like)

**Problem:**

API có p99 = 400ms do GC pauses 300ms mỗi 30 giây.

**Requirements:**

- Baseline bằng JFR (Java Flight Recorder) hoặc `-Xlog:gc*`.
- Tuning G1 (young gen size, `-XX:MaxGCPauseMillis`, heap size).
- So sánh trước/sau, cân nhắc ZGC.

**Tasks:**

1. Đo baseline: chạy API dưới load 500 RPS, 10 phút, thu thập GC log.
2. Phân tích GC log: phase nào chiếm thời gian (Young GC, Mixed GC, Remark)?
3. Thử 3 lần tune:
   - Tune 1: `-XX:MaxGCPauseMillis=200`.
   - Tune 2: `-XX:G1NewSizePercent=40 -XX:G1MaxNewSizePercent=70`.
   - Tune 3: `-XX:+UseZGC -Xmx8g`.
4. Benchmark lại mỗi lần, đo p50/p99/p999.
5. Quyết định config production, ghi vào runbook.

**Expected behavior:**

- p99 giảm ≥ 50% (từ 400ms → < 200ms).
- Throughput không giảm quá 5%.

**Test cases:**

- Load 500 RPS, 10 phút.
- Đo p50/p99/p999 bằng wrk hoặc JMeter.

**Hints:**

- Đừng chỉ tăng heap — hiểu tại sao pause lớn (old gen promotion failure?).
- ZGC cần Java 17+, RAM lớn hơn G1 ~10%.

**Acceptance criteria:**

- Bảng before/after có số liệu.
- Config được giải thích bằng trade-off (tại sao chọn G1 tune vs ZGC).

**Extension:**

- Viết ADR (Architecture Decision Record) cho chọn GC.
- Liên kết bài sau: JVM Internals (Stage 2 Lesson 8).

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

- **Đọc được GC log & heap dump**: xác định object nào giữ bộ nhớ, GC root nào giữ object.
- **Sửa leak**: bounded cache, `ThreadLocal.remove()`, unregister listener.
- **Biết khi nào object là vấn đề**: allocation trong hot loop, boxing trong collection, large temporary buffer.
- **Viết code "GC-friendly"**: tránh allocation không cần thiết, nhưng không premature optimization.

**Ví dụ:**

```java
// Senior biết tránh:
for (int i = 0; i < 1_000_000; i++) {
    String s = "prefix_" + i;  // tạo String mới mỗi iteration
    map.put(s, i);
}

// Senior viết:
StringBuilder sb = new StringBuilder();
for (int i = 0; i < 1_000_000; i++) {
    sb.setLength(0);
    sb.append("prefix_").append(i);
    map.put(sb.toString(), i);  // vẫn tạo String, nhưng giảm intermediate
}
```

### Staff cần sâu hơn gì

- **Capacity planning**: heap size = f(allocation rate, live set size, pause SLA).
- **Tuning cho service cụ thể**: không có config universal, phải đo và tune.
- **Review design**: pattern nào tạo pressure lên GC (immutable objects, shared mutable state, cache strategy).
- **Phối hợp SRE**: định nghĩa SLO latency, alert threshold, runbook cho OOM.

**Ví dụ:**

```
Capacity planning formula:
heap_size = live_set_size * 2 + allocation_rate * gc_pause_time * safety_margin

Ví dụ:
- live_set = 2GB
- allocation_rate = 500MB/s
- gc_pause_time = 0.05s (Young GC)
- safety_margin = 1.5

heap_size = 2GB * 2 + 500MB/s * 0.05s * 1.5 = 4GB + 37.5MB ≈ 4.5GB
→ Chọn -Xmx6g (có buffer)
```

### Principal quan tâm chiến lược gì

- **Quyết định ngôn ngữ/runtime**: JVM vs Go vs Rust vs Node dựa trên memory profile & latency requirement.
  - JVM: throughput cao, pause có thể tune, ecosystem mạnh.
  - Go: GC pause thấp hơn JVM, nhưng throughput thấp hơn.
  - Rust: không GC, latency cực thấp, nhưng development cost cao.
  - Node: development nhanh, nhưng memory limit, leak dễ xảy ra.

- **Trade-off tổ chức**:
  - Chi phí đào tạo: Rust khó tuyển, JVM dễ tuyển.
  - Ecosystem: JVM có Spring, Hibernate; Go có cloud-native; Node có frontend shared.
  - Risk: JVM GC pause có thể tune; Rust compile time lâu.

- **Chuẩn hóa observability**:
  - Mọi team phải có GC/heap dashboard.
  - Alert threshold chuẩn: heapUsed > 85% trong 5 phút.
  - Runbook chuẩn cho OOM.

- **Quyết định buy vs build**:
  - Off-heap cache: Redis thay vì heap trong-process khi data > 10GB.
  - Distributed cache vs local memory: trade-off latency vs consistency.

- **Rủi ro kiến trúc**:
  - Memory-aware autoscaling: scale theo heapUsed, không chỉ CPU.
  - Multi-tenancy: isolate heap per tenant để tránh noisy neighbor.

**Khuyến nghị:**

Mọi quyết định gắn với "tại sao" và "ai bị ảnh hưởng" — không gán cứng checklist.

---

## PART 12 — Knowledge Assessment

> **KHÔNG HIỆN ĐÁP ÁN** — tự làm, sau đó đối chiếu với tài liệu.

### 5 câu hiểu biết

1. **Vẽ và chú thích 4 vùng nhớ** của một process JVM. Biến `static int counter`, biến local `int x`, `new Object()` nằm ở đâu?

2. **Pass-by-value trong Java áp dụng cho reference thế nào?** Đoạn code:

```java
void swap(Object a, Object b) {
    Object temp = a;
    a = b;
    b = temp;
}
```

Có swap được không? Vì sao?

3. **Giải thích vòng đời object** từ `new` đến bị GC. Vì sao Young Gen chiếm ~1/3 heap nhưng chứa phần lớn object?

4. **`ThreadLocal` trong servlet container tại sao có thể gây leak?** Cơ chế nào giữ reference?

5. **Phân biệt `StackOverflowError` và `OutOfMemoryError: Java heap space`** — nguyên nhân, dấu hiệu, cách xử lý khác nhau?

### 3 câu phân tích tình huống

6. Service có `heapUsed` luôn ở 95% nhưng GC log cho thấy allocation rate 500MB/s, pause nhỏ. Bạn kết luận gì? Phân biệt "high live set" với "memory leak".

7. Trong benchmark, dev thấy việc `new` object 1000 lần trong vòng lặp không tốn thời gian. Giải thích bằng **escape analysis** và **scalar replacement**. Khi nào optimization này không còn hiệu lực (hint: object escape method, virtual call)?

8. Một service dùng `ByteBuffer.allocateDirect` cho network IO, bị `OutOfMemoryError: Cannot allocate memory` dù heap còn trống. Giải thích tại sao và 2 cách xử lý.

### 2 bài thiết kế hệ thống

9. **Thiết kế cache in-process** cho service xử lý 10K req/s, dữ liệu 10M key × 1KB:
   - Chọn heap size bao nhiêu?
   - Dùng structure nào (`ConcurrentHashMap` vs Caffeine với eviction)?
   - Làm gì để tránh OOM?
   - Cách monitor và plan khi cache vượt dung lượng cho phép?
   - Trình bày trade-off giữa cache trong heap và cache ngoài process (Redis).

10. **Đổi cần migrate service từ Node.js** (đang leak, crash hàng tuần) sang Java 17:
    - Lập kế hoạch phân tích memory profile hiện tại.
    - Dự báo hành vi bộ nhớ mới.
    - Chiến lược rolling migration và rollback.
    - Tiêu chí nghiệm thu (SLO latency, heap ổn định 72h).

### 1 bài tổng hợp

11. **Bạn là Staff Engineer nhận on-call 24/7** cho hệ thống payment: đêm qua OOM 2 lần, GC log 5000 dòng, heap dump 8GB.

Viết **postmortem kỹ thuật** gồm:

- Timeline sự cố.
- Root cause.
- Contributing factors.
- Action items ngắn hạn/dài hạn.
- Metrics sẽ thêm vào dashboard.

Đề xuất thay đổi kiến trúc dài hạn để sự cố không lặp lại — gắn với các khái niệm trong bài (GC roots, generational hypothesis, ThreadLocal lifecycle, capacity planning).

---

## PART 13 — Flashcards

### Card 1

**Q:** Stack và Heap khác nhau về tốc độ cấp phát/thu hồi, kích thước, và ai quản lý?

**A:** Stack — tự động, ~1 ns, nhỏ (thường 512KB-1MB/thread), LIFO theo frame. Heap — GC quản lý, lớn (GB), allocation nhanh (~2-3 ns) nhưng thu hồi không xác định thời điểm.

---

### Card 2

**Q:** "Java pass-by-reference" là đúng hay sai?

**A:** Sai — luôn pass-by-value. Giá trị được copy là reference (địa chỉ object), nên trỏ chung object nhưng không thể rebind biến của caller.

---

### Card 3

**Q:** GC root gồm những gì?

**A:** Local variables trong stack frame của thread sống, static fields, JNI references, thread objects, class loaders. (Đây là lý do static giữ object sống mãi.)

---

### Card 4

**Q:** Generational Hypothesis phát biểu gì?

**A:** Object đa số chết trẻ (weak generational hypothesis) → chia Young/Old Gen. Young GC nhanh (copy live objects), ít quét cả heap. Object đã sống lâu càng khó chết (strong generational hypothesis).

---

### Card 5

**Q:** "GC overhead limit exceeded" nghĩa là gì?

**A:** JVM >98% thời gian GC nhưng thu hồi <2% heap → thường do leak hoặc heap cấu hình sai. JVM throw OOM để fail-fast thay vì chạy chậm.

---

### Card 6

**Q:** Dangling pointer khác use-after-free trong Java thế nào?

**A:** C/C++ truy cập memory đã free (undefined behavior). Java không free thủ công nhưng vẫn có logical stale reference (JNI/native) và stale cache/logic.

---

### Card 7

**Q:** Khi nào object có thể bị JIT allocate trên stack thay vì heap?

**A:** Escape analysis chứng minh object không escape khỏi method → scalar replacement (biến object thành primitive trên stack). (Nên benchmark phải cẩn thận, dùng Blackhole.)

---

### Card 8

**Q:** `-Xss` kiểm soát gì, và hậu quả tăng/giảm?

**A:** Kích thước stack mỗi thread. Quá nhỏ → StackOverflowError sớm. Quá lớn → mỗi thread tốn RAM, số thread tối đa giảm. Mặc định 1MB, tăng lên 4-8MB cho đệ quy sâu.

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **4 vùng nhớ**: Code Cache, Metaspace, Heap (Young/Old), Thread Stacks.
- **Reference vs object**: reference nằm trên stack, object nằm trên heap. Reference là con trỏ được ẩn đi.
- **Pass-by-value**: Java luôn copy giá trị; với object, giá trị đó là reference.
- **JVM heap layout**: Eden, Survivor, Old Gen. Generational Hypothesis.
- **GC roots & mark-sweep**: object reachable từ root = live.
- **Generational GC / G1**: Young GC, Concurrent Mark, Mixed GC.
- **Leak patterns**: static collection, ThreadLocal, listener, unclosed resource.
- **Công cụ chẩn đoán**: GC log (`-Xlog:gc*`), `jmap`, MAT, VisualVM, JFR.

### Takeaways

1. **GC không thay thế việc hiểu bộ nhớ** — bạn vẫn phải biết object sống ở đâu, ai giữ reference.
2. **Leak phần lớn là "reference bạn quên"** — static, ThreadLocal, listener.
3. **Đo trước khi tối ưu** — dùng JMH, GC log, heap dump.
4. **Pause là trade-off, không phải lỗi tuyệt đối** — chọn GC dựa trên SLA (throughput vs latency).

### Checklist tự đánh giá

- [ ] Tự chạy được 4 demo trong PART 3 (AddressDemo, StackHeapDemo, StackOverflowDemo, leak.ts).
- [ ] Phân tích được 1 heap dump bằng MAT (tìm dominator tree, GC root).
- [ ] Giải thích được GC log 1 trang (phase nào chiếm thời gian, tại sao pause lớn).
- [ ] Hoàn thành Lab 1 (fix leak) và Lab 3 (tune GC).
- [ ] Trả lời đúng ≥ 8/11 câu assessment khi tự kiểm tra sau.
- [ ] Viết được 1 đoạn "memory contract" cho service của mình (heap size, GC config, alert threshold, runbook OOM).

### Liên kết tiếp

- **Stage 2 Lesson 6 — Java Collections Framework Deep Dive**: object layout trong Collections, boxing cost, tại sao `ArrayList<Integer>` tốn bộ nhớ hơn `int[]`.
- **Stage 2 Lesson 8 — JVM Internals: Memory Model, GC**: chuyên sâu JVM, JMM, happens-before, GC tuning nâng cao.

---

**Nguồn tham khảo chính:**

- Java Virtual Machine Specification SE 17: docs.oracle.com/javase/specs/jvms/se17/html
- OpenJDK G1 GC Tuning: docs.oracle.com/en/java/javase/17/gctuning/garbage-collector-implementation.html
- Eclipse MAT docs: eclipse.org/mat/documentation.php
- JMH (Java Microbenchmark Harness): github.com/openjdk/jmh
- Caffeine docs: github.com/ben-manes/caffeine/wiki
- Node.js `process.memoryUsage`: nodejs.org/api/process.html#processmemoryusage
- Chrome DevTools Memory: developer.chrome.com/docs/devtools/memory

---

*Bài trước: [Bài 4 — Complexity Analysis: Big O Notation](lesson_04.html) | Bài sau: [Bài 6 — Java Collections Framework Deep Dive](../stage-02/lesson_06.html)*
