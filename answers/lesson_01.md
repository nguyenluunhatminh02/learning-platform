# Answer Key – Lesson 01: Data Structures Nền Tảng

**Stage 01 | Computer Science Fundamentals | Lesson 01**  
**Ngày tạo:** 2026-12-22  
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + PART 10 (labs) + self-check trong bài

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu hỏi hiểu biết (5 câu)

#### Câu 1: Array random access O(1) vs Linked list search O(n)

**Đáp án:**

**Array O(1):**
- **Address arithmetic:** `address(i) = base + i × elementSize` – chỉ 1 phép nhân + 1 phép cộng → CPU tính trực tiếp địa chỉ byte, không cần duyệt
- **Cache:** contiguous memory → hardware prefetcher đoán được pattern (sequential stride) → load trước vào L1/L2 cache line (64B chứa ~16 int)

**Linked list O(n):**
- **Pointer chasing:** mỗi node chứa `data + next`, muốn đến index i phải đi qua i node trước → i phép đọc memory, mỗi phép phụ thuộc kết quả phép trước (data dependency chain)
- **Cache miss:** node phân mảnh trên heap → mỗi `next` pointer trỏ đến địa chỉ ngẫu nhiên → cache miss ~100 cycles mỗi bước (so với ~1 cycle cho L1 hit)

**Kết luận:** Cùng big-O O(n) search, nhưng array nhanh hơn list ~10-100× do cache locality.

---

#### Câu 2: Amortized O(1) của dynamic array (n=16, doubling)

**Đáp án:**

Với n=16, capacity doubles: 2 → 4 → 8 → 16

**Số lần resize:** 3 lần (tại size=2, 4, 8)  
**Tổng phần tử copy:** 2 + 4 + 8 = 14  
**Amortized cost:** 14 / 16 = 0.875 ≈ O(1)

**Giải thích bằng geometric series:**
- Resize tại size = 2^k: copy 2^k phần tử
- Tổng copy = 2 + 4 + 8 + ... + 2^(k-1) = 2^k - 2 < 2n
- Amortized = (tổng copy) / n < 2 → hằng số → O(1)

**Dân dã:** "Thỉnh thoảng trả đắt (copy toàn bộ khi đầy), nhưng chia đều theo chuỗi thao tác thì mỗi lần chỉ tốn ~hằng số – như quỹ dự phòng."

---

#### Câu 3: Stack vs Queue – ADT khác nhau, cùng implementation được không?

**Đáp án:**

**Khác nhau về ADT:**
- **Stack (LIFO):** push/pop ở cùng một đầu (top) – "hành động gần nhất trước"
- **Queue (FIFO):** enqueue ở đuôi (tail), dequeue ở đầu (head) – "đến trước xử lý trước"

**Cùng implementation được:**
- **Array-based:** cả hai đều dùng mảng + index
  - Stack: `top` index, push = `data[top++] = x`, pop = `data[--top]`
  - Queue: `head` + `tail` index, circular buffer để wrap-around
- **Linked list-based:**
  - Stack: push/pop ở head (O(1))
  - Queue: enqueue ở tail, dequeue ở head (cần tail pointer)

**Kết luận:** ADT = interface (tập thao tác + semantics), implementation = cách cài. Đổi implementation không đổi caller – miễn cost model không tệ đi.

---

#### Câu 4: Vì sao `java.util.Stack` bị khuyến nghị thay bằng `ArrayDeque`?

**Đáp án:**

**`java.util.Stack` (legacy, Java 1.0):**
- Kế thừa `Vector` → **tất cả method đều synchronized** (thread-safe nhưng chậm)
- Trong single-thread hoặc khi dùng lock ngoài → synchronization thừa → overhead
- API cũ, không nhất quán (có `push/pop` nhưng cũng có `add/remove` từ Vector)

**`ArrayDeque` (Java 6+):**
- **Không synchronized** → nhanh hơn trong hot path (caller tự quản lý concurrency nếu cần)
- **Resizable array** → cache-friendly, ít allocation hơn linked list
- **Amortized O(1)** cho push/pop, poll/offer
- Oracle docs khuyến nghị: "This class is likely to be faster than Stack when used as a stack, and faster than LinkedList when used as a queue."

**Kết luận:** Dùng `ArrayDeque` cho stack/queue mới. Chỉ dùng `Stack` khi cần backward compatibility.

---

#### Câu 5: Circular buffer xử lý full vs empty (2 cách)

**Đáp án:**

Circular buffer dùng mảng `capacity`, hai index `head` và `tail`, wrap-around bằng `next = (i + 1) % capacity`.

**Vấn đề:** Khi `head == tail`, không phân biệt được EMPTY hay FULL (cả hai đều có head trùng tail).

**Cách 1: Dùng `size` field**
- Biến `size` đếm số phần tử
- EMPTY: `size == 0`
- FULL: `size == capacity`
- Ưu: dùng hết capacity, không waste slot
- Nhược: thêm 1 biến, cần update mỗi enqueue/dequeue

**Cách 2: Hy sinh 1 slot**
- Không bao giờ fill đầy hoàn toàn
- EMPTY: `head == tail` (và size ngầm hiểu = 0)
- FULL: `(tail + 1) % capacity == head` (chừa 1 slot trống)
- Ưu: không cần size field, chỉ cần head/tail
- Nhược: waste 1 slot, capacity thực tế = capacity - 1

**Kết luận:** Cách 1 phổ biến hơn (dễ reason, không waste). Cách 2 dùng khi muốn tiết kiệm memory (ví dụ embedded system).

---

### B. Phân tích tình huống (3 câu)

#### Câu 1: p99 spike do `remove(0)` – root cause & benchmark design

**Đáp án:**

**Root cause:**
- `ArrayList.remove(0)` phải dịch chuyển n-1 phần tử về trái bằng `System.arraycopy` → **O(n)**
- Với n ~ vài chục nghìn, mỗi poll tốn hàng chục micro đến hàng nghìn micro
- Nhân với 10k QPS → CPU core 100%, p99 spike

**Benchmark design để chứng minh:**
```java
// 1. Warmup JIT (tránh đo lần đầu chậm do compile)
for (int i = 0; i < 10; i++) drainWithArrayList(50_000);

// 2. Đo bulk operation (tránh overhead timer chi phối)
long t0 = System.nanoTime();
for (int i = 0; i < n; i++) list.remove(0);
long t1 = System.nanoTime();

// 3. Anti dead-code elimination (JIT có thể xóa nếu không dùng kết quả)
long sum = 0;
while (!list.isEmpty()) sum += list.remove(0).hashCode();
if (sum == -1) throw new IllegalStateException(); // buộc JIT giữ phép tính

// 4. Chạy nhiều lần, lấy median (tránh outlier do GC, context switch)
// 5. So sánh với ArrayDeque.poll() – expected: ArrayDeque nhanh hơn ≥20×
```

**Kết luận:** Benchmark phải có warmup, anti-DCE, đo bulk, chạy nhiều lần. Số trên máy agent (1603×) chỉ là số mẫu – đo lại trên máy bạn.

---

#### Câu 2: Queue không giới hạn bị OOM – bounded + backpressure

**Đáp án:**

**Vấn đề:**
- Producer nhanh hơn consumer → queue tăng vô hạn → heap đầy → OOM
- OOM giết container → mất toàn bộ in-flight transactions

**Giải pháp: Bounded queue + backpressure**

**3 policy khi queue đầy:**

| Policy | Hành vi | Ưu | Nhược | Khi dùng |
|--------|---------|-----|-------|----------|
| **Reject** (fail-fast) | `offer()` trả `false`, caller retry sau | Khách thấy lỗi ngay, dễ retry | Khách phải retry, tăng latency | Payment, transaction (idempotent) |
| **Block** (backpressure) | `put()` block cho đến khi có chỗ | Giữ đúng thứ tự, không mất data | Producer bị block, có thể kéo sập upstream | Worker pool, ingest pipeline |
| **Drop** (shed load) | Bỏ request cũ/mới, log metric | Không block, không OOM | Mất data, cần metric alert | Real-time stream, non-critical |

**Trade-off nghiệp vụ:**
- **Payment:** reject + metric alert (khách retry, không mất tiền)
- **Ingest pipeline:** block (không mất data, nhưng cần monitor queue size)
- **Real-time analytics:** drop oldest + alert (chấp nhận mất một số điểm)

**Implementation:**
```java
ArrayDeque<Transaction> queue = new ArrayDeque<>(capacity);
public boolean offer(Transaction tx) {
    if (queue.size() >= capacity) {
        rejectedCounter.increment();
        return false; // reject policy
    }
    queue.add(tx);
    return true;
}
```

---

#### Câu 3: Linked list chậm hơn array dù cùng O(n) search – cache locality

**Đáp án:**

**Cùng big-O O(n), nhưng khác "hằng số ẩn":**

**Array:**
- **Contiguous memory:** 100 int = 400B ≈ 7 cache lines (64B mỗi line)
- **Hardware prefetcher:** CPU đoán pattern sequential → load trước vào L1/L2
- **Cache hit rate:** ~95% (chỉ miss ở boundary cache line)
- **Latency:** ~1 cycle (L1 hit) + ~10 cycles (L2 hit) + ~100 cycles (RAM)

**Linked list:**
- **Scattered memory:** 100 node phân mảnh trên heap, mỗi node ~24-32B
- **Pointer chasing:** mỗi `next` trỏ đến địa chỉ ngẫu nhiên → không prefetch được
- **Cache miss rate:** ~80-90% (mỗi node một cache miss)
- **Latency:** ~100 cycles mỗi bước (RAM access) × n bước

**Ví dụ cụ thể:**
- Array 100 phần tử: ~100 cycles (L1 hit) + ~700 cycles (7 cache line fill) = ~800 cycles
- Linked list 100 node: ~100 × 100 cycles = ~10,000 cycles (100 cache miss)

**Kết luận:** Array nhanh hơn list ~10-100× dù cùng big-O. Đây là "hidden cost" mà big-O không thấy – phải đo benchmark thật.

---

### C. Thiết kế hệ thống (2 câu)

#### Câu 1: Job retry queue cho payment service

**Đáp án:**

**Yêu cầu:**
- Bounded (tránh OOM)
- Idempotent (retry không gây double-charge)
- Priority (optional: giao dịch lớn retry trước)

**Lựa chọn cấu trúc:**

| Cấu trúc | Ưu | Nhược | Khi dùng |
|----------|-----|-------|----------|
| **ArrayDeque bounded** | Đơn giản, nhanh, cache-friendly | Không priority, không durable | In-memory retry, < 1 phút |
| **PriorityQueue** | Priority theo amount/timestamp | O(log n) enqueue/dequeue, không bounded mặc định | Giao dịch lớn ưu tiên |
| **External broker (Kafka/RabbitMQ)** | Durable, distributed, backpressure | Phức tạp, latency network, ops cost | Production serious, > 1 service |

**Thiết kế khuyến nghị:**

**Phase 1 (MVP):** `ArrayDeque` bounded + in-memory
```java
class BoundedRetryQueue {
    private final ArrayDeque<Job> queue;
    private final int capacity;
    private final AtomicLong rejected = new AtomicLong();
    
    public boolean offer(Job job) {
        if (queue.size() >= capacity) {
            rejected.incrementAndGet();
            return false; // reject + alert
        }
        queue.add(job);
        return true;
    }
}
```

**Phase 2 (Production):** External broker (Kafka)
- **Topic:** `payment-retry`
- **Partition:** theo `userId` (giữ thứ tự cho cùng user)
- **Consumer group:** worker pool, offset commit sau khi xử lý thành công
- **Idempotency:** `jobId` unique, DB check trước khi charge

**Trade-off:**
- In-memory: nhanh, đơn giản, nhưng mất khi crash
- External broker: durable, distributed, nhưng phức tạp và ops cost

---

#### Câu 2: Undo/redo + history limit cho collaborative editor

**Đáp án:**

**Yêu cầu:**
- Stack undo/redo (LIFO)
- History limit (ví dụ 100 actions)
- Concurrency: 2 user edit cùng lúc

**Thiết kế:**

**1. Undo/Redo Manager (per-user):**
```typescript
class UndoRedoManager {
    private undoStack: Action[] = [];
    private redoStack: Action[] = [];
    private readonly cap: number;
    
    constructor(cap = 100) { this.cap = cap; }
    
    edit(action: Action): void {
        this.undoStack.push(action);
        if (this.undoStack.length > this.cap) {
            this.undoStack.shift(); // drop action CŨ NHẤT
        }
        this.redoStack = []; // edit mới → clear redo
    }
    
    undo(): boolean {
        const prev = this.undoStack.pop();
        if (!prev) return false;
        this.redoStack.push(prev);
        return true;
    }
    
    redo(): boolean {
        const next = this.redoStack.pop();
        if (!next) return false;
        this.undoStack.push(next);
        return true;
    }
}
```

**2. Concurrency (2 user edit cùng lúc):**

**Vấn đề:** User A undo, user B edit → conflict

**Giải pháp:**
- **Option 1: Lock per-document** (đơn giản nhưng giảm throughput)
  ```java
  synchronized (documentLock) {
      manager.undo();
  }
  ```
- **Option 2: Operational Transformation (OT)** (phức tạp, dùng trong Google Docs)
  - Mỗi action có `timestamp` + `userId`
  - Server merge theo thứ tự thời gian
  - Client reconcile khi conflict
- **Option 3: CRDT (Conflict-free Replicated Data Type)** (modern, distributed)
  - Mỗi edit là operation độc lập
  - Không cần lock, merge tự động
  - Dùng trong Figma, Notion

**Khuyến nghị:**
- Single-user: stack đơn giản (code trên)
- Multi-user small team: lock per-document
- Multi-user large scale: CRDT (Yjs, Automerge)

---

### D. Bài tổng hợp (1 câu)

#### Decision guide: Khi nào chuyển cấu trúc

**Đáp án:**

**Decision guide (1 trang):**

```
Bắt đầu: cần lưu N phần tử
│
├─ Cần random access theo index? (get(i) thường xuyên)
│  ├─ Có → Array / Dynamic array (ArrayList, JS Array)
│  │       └─ Nếu insert-middle nhiều → cân nhắc linked list
│  └─ Không → Cần chèn/xoá giữa khi đã có node?
│              ├─ Có → Linked List (O(1) insert-middle nếu có ref)
│              └─ Không → Thiết lập truy cập?
│                          ├─ LIFO (hành động gần nhất trước)
│                          │   └─ Stack (undo, DFS, parser)
│                          └─ FIFO (đến trước xử lý trước)
│                              └─ Queue (BFS, job queue, rate limiter)
│
├─ Cần bounded (tránh OOM)?
│  ├─ Có → Bounded queue (ArrayDeque + capacity check, ArrayBlockingQueue)
│  └─ Không → Unbounded OK (ArrayDeque, linked queue)
│
└─ Cần concurrent (nhiều thread)?
   ├─ Có → Concurrent collection
   │       ├─ Read-heavy → CopyOnWriteArrayList
   │       ├─ Producer-consumer → ArrayBlockingQueue (bounded), ConcurrentLinkedQueue (unbounded)
   │       └─ Lock-free cần → ConcurrentLinkedQueue, Treiber stack
   └─ Không → Non-concurrent OK (ArrayList, ArrayDeque)
```

**Ví dụ code thay thế:**

**Anti-pattern → Pattern:**
```java
// SAI: ArrayList.remove(0) trong loop
List<Job> queue = new ArrayList<>();
Job oldest = queue.remove(0); // O(n)

// ĐÚNG: ArrayDeque.poll()
Deque<Job> queue = new ArrayDeque<>();
Job oldest = queue.poll(); // O(1)
```

```java
// SAI: java.util.Stack (legacy, synchronized thừa)
Stack<String> stack = new Stack<>();
stack.push("x");

// ĐÚNG: ArrayDeque
Deque<String> stack = new ArrayDeque<>();
stack.push("x");
```

```java
// SAI: Unbounded queue (OOM risk)
List<Task> tasks = new ArrayList<>();
tasks.add(task); // tăng vô hạn

// ĐÚNG: Bounded queue + backpressure
Deque<Task> tasks = new ArrayDeque<>(1000);
if (tasks.size() >= 1000) {
    reject(task); // fail-fast
} else {
    tasks.add(task);
}
```

**Kết luận:** Không có cấu trúc tốt nhất – chỉ có cấu trúc đúng với pattern truy cập. Pattern = (random access? | insert-middle? | LIFO? | FIFO? | bounded? | concurrent?).

---

## PHẦN 2: ĐÁP ÁN PART 10 – HANDS-ON LABS (3 labs)

### Lab 1: "Cứu hệ thống FIFO khỏi O(n)"

**Thời gian ước lượng:** 20-25 phút

**Đáp án chi tiết:**

#### (a) Implement `FixedJobQueue` bằng `ArrayDeque`

```java
class FixedJobQueue implements JobQueue {
    private final ArrayDeque<String> queue;
    private final int capacity;
    
    FixedJobQueue(int capacity) {
        this.capacity = capacity;
        this.queue = new ArrayDeque<>(capacity);
    }
    
    public boolean offer(String job) {
        if (queue.size() >= capacity) {
            return false; // bounded reject
        }
        queue.add(job);
        return true;
    }
    
    public String poll() {
        return queue.poll(); // null nếu rỗng
    }
    
    public int size() {
        return queue.size();
    }
}
```

**Giải thích:**
- `ArrayDeque` dùng resizable array (không phải linked list) → cache-friendly
- `poll()` O(1): chỉ đổi `head` index, không copy
- Bounded: check `size() >= capacity` trước `add()`

#### (b) Benchmark trước/sau

**Expected output (số mẫu, máy bạn sẽ khác):**
```
Broken (ArrayList.remove(0)): 1603 ms
Fixed (ArrayDeque.poll)    : 1 ms
Speedup: 1603
```

**Kết luận:** Fixed nhanh hơn ≥20× (trên máy agent là ~1600×).

#### (c) Test edge cases

```java
JobQueue q = new FixedJobQueue(2);
assert q.poll() == null; // rỗng → null
assert q.offer("a") && q.offer("b"); // 2 items
assert !q.offer("c"); // full → false
assert "a".equals(q.poll()) && q.size() == 1; // FIFO: "a" ra trước
```

#### (d) Giải thích vì sao `poll()` O(1)

**Cost model:**
- `ArrayDeque` dùng circular buffer (array + head/tail index)
- `poll()`: đọc `data[head]`, đổi `head = (head + 1) % capacity` → 1 phép đọc + 1 phép modulo
- Không copy, không shift → O(1)

**So với `ArrayList.remove(0)`:**
- Phải `System.arraycopy(data, 1, data, 0, size - 1)` → copy n-1 phần tử → O(n)

**Amortized analysis:**
- `ArrayDeque` resize khi đầy (doubling) → amortized O(1) cho `add()`
- `poll()` không resize → worst-case O(1)

---

**Rubric chấm Lab 1:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|----------|------------|----------------|
| **Functional** | All assert green (poll rỗng, offer đầy, FIFO đúng) | Fail 1+ assert |
| **Performance** | Benchmark ≥20× (fixed nhanh hơn broken) | <20× |
| **Code quality** | Dùng `ArrayDeque`, bounded check, comment giải thích | Dùng `LinkedList`, không bounded, không comment |

**Điểm:** 3 tiêu chí × 33% = 99% (làm tròn 100%)

---

### Lab 2: Dynamic Array tự xây (hiểu amortized)

**Thời gian ước lượng:** 30-35 phút

**Đáp án chi tiết:**

#### Implement `MyArrayList<E>`

```java
import java.util.Iterator;
import java.util.ConcurrentModificationException;

public class MyArrayList<E> implements Iterable<E> {
    private Object[] elementData;
    private int size;
    private int copyOps;
    private int resizeOps;
    private int modCount; // cho fail-fast iterator
    
    public MyArrayList() {
        elementData = new Object[4];
        size = 0;
        copyOps = 0;
        resizeOps = 0;
        modCount = 0;
    }
    
    public void add(E e) {
        if (size == elementData.length) {
            resize(elementData.length * 2); // growth 2×
        }
        elementData[size++] = e;
        modCount++;
    }
    
    private void resize(int newCap) {
        Object[] newData = new Object[newCap];
        System.arraycopy(elementData, 0, newData, 0, size);
        elementData = newData;
        copyOps += size;
        resizeOps++;
        modCount++;
    }
    
    @SuppressWarnings("unchecked")
    public E get(int i) {
        if (i < 0 || i >= size) throw new IndexOutOfBoundsException("Index: " + i);
        return (E) elementData[i];
    }
    
    @SuppressWarnings("unchecked")
    public E set(int i, E e) {
        if (i < 0 || i >= size) throw new IndexOutOfBoundsException("Index: " + i);
        E old = (E) elementData[i];
        elementData[i] = e;
        modCount++;
        return old;
    }
    
    @SuppressWarnings("unchecked")
    public E remove(int i) {
        if (i < 0 || i >= size) throw new IndexOutOfBoundsException("Index: " + i);
        E old = (E) elementData[i];
        int numMoved = size - i - 1;
        if (numMoved > 0) {
            System.arraycopy(elementData, i + 1, elementData, i, numMoved);
        }
        elementData[--size] = null; // avoid memory leak
        modCount++;
        return old;
    }
    
    public int size() { return size; }
    public int copyOps() { return copyOps; }
    public int resizeOps() { return resizeOps; }
    public int capacity() { return elementData.length; }
    
    @Override
    public Iterator<E> iterator() {
        return new Iterator<E>() {
            private int cursor = 0;
            private int expectedModCount = modCount;
            
            @Override
            public boolean hasNext() {
                return cursor < size;
            }
            
            @SuppressWarnings("unchecked")
            @Override
            public E next() {
                if (modCount != expectedModCount) {
                    throw new ConcurrentModificationException();
                }
                if (cursor >= size) throw new java.util.NoSuchElementException();
                return (E) elementData[cursor++];
            }
        };
    }
}
```

#### Test 100k add

```java
MyArrayList<Integer> a = new MyArrayList<>();
for (int i = 0; i < 100_000; i++) a.add(i);

System.out.println("size: " + a.size()); // 100000
System.out.println("resizeOps: " + a.resizeOps()); // ~15
System.out.println("copyOps: " + a.copyOps()); // < 200000
System.out.println("copyOps/n: " + (double) a.copyOps() / 100_000); // < 2
```

**Expected output:**
```
size: 100000
resizeOps: 15
copyOps: 131068
copyOps/n: 1.31
```

#### So sánh 1.5× vs 2×

**Biến thể growth 1.5×:**
```java
private void resize1_5x() {
    int newCap = (int) (elementData.length * 1.5);
    resize(newCap);
}
```

**Bảng kết quả (n=100k):**

| Growth | resizeOps | copyOps | copyOps/n |
|--------|-----------|---------|-----------|
| 2.0× | ~15 | < 2n | < 2 |
| 1.5× | ~26 | < 3n | < 3 |

**Giải thích:**
- 2×: tổng copy = n + n/2 + n/4 + ... < 2n → amortized < 2
- 1.5×: tổng copy = n + n/1.5 + n/1.5² + ... < 3n → amortized < 3
- 1.5× resize nhiều hơn (26 vs 15) nhưng waste memory ít hơn

#### Iterator fail-fast

```java
MyArrayList<Integer> a = new MyArrayList<>();
a.add(1); a.add(2); a.add(3);

Iterator<Integer> it = a.iterator();
System.out.println(it.next()); // 1
a.add(4); // mutate giữa chừng → modCount++
try {
    System.out.println(it.next()); // throw ConcurrentModificationException
} catch (ConcurrentModificationException e) {
    System.out.println("Fail-fast OK");
}
```

---

**Rubric chấm Lab 2:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|----------|------------|----------------|
| **Functional** | All test green (add, get, set, remove, bounds check, iterator fail-fast) | Fail 1+ test |
| **Performance** | copyOps/n < 2 (2×) hoặc < 3 (1.5×), resizeOps đúng | copyOps/n > 3 |
| **Code quality** | Đếm copyOps/resizeOps, bounds check, fail-fast iterator, comment | Không đếm, không bounds check, không fail-fast |

**Điểm:** 3 tiêu chí × 33% = 99%

---

### Lab 3: Stack & Queue cho hệ thống thực

**Thời gian ước lượng:** 25-30 phút

**Đáp án chi tiết:**

#### (1) UndoRedoManager với history limit

```typescript
class UndoRedoManager {
    private undoStack: string[] = [];
    private redoStack: string[] = [];
    private current = "";
    private readonly cap: number;
    
    constructor(cap = 100) { this.cap = cap; }
    
    edit(newText: string): void {
        this.undoStack.push(this.current);
        
        // Drop action CŨ NHẤT khi vượt cap
        if (this.undoStack.length > this.cap) {
            this.undoStack.shift(); // O(n) nhưng chỉ xảy ra khi > cap
        }
        
        this.redoStack = []; // edit mới → clear redo
        this.current = newText;
    }
    
    undo(): boolean {
        const prev = this.undoStack.pop();
        if (prev === undefined) return false; // rỗng
        this.redoStack.push(this.current);
        this.current = prev;
        return true;
    }
    
    redo(): boolean {
        const next = this.redoStack.pop();
        if (next === undefined) return false; // rỗng
        this.undoStack.push(this.current);
        this.current = next;
        return true;
    }
    
    getText(): string { return this.current; }
}
```

**Test:**
```typescript
const ur = new UndoRedoManager(100);
console.log(ur.undo()); // false (rỗng)

ur.edit("a");
ur.edit("b");
console.log(ur.undo()); // true, current = "a"
console.log(ur.redo()); // true, current = "b"

ur.edit("c");
console.log(ur.redo()); // false (redo cleared)
```

#### (2) SlidingWindowRateLimiter

```typescript
class SlidingWindowRateLimiter {
    private timestamps: number[] = [];
    
    constructor(private maxReq: number, private windowMs: number) {}
    
    allow(now: number = Date.now()): boolean {
        // Bỏ request trôi khỏi cửa sổ
        while (this.timestamps.length > 0 && now - this.timestamps[0] >= this.windowMs) {
            this.timestamps.shift(); // O(n) nhưng chỉ shift 1 phần tử mỗi lần
        }
        
        // Check limit
        if (this.timestamps.length >= this.maxReq) {
            return false; // vượt limit
        }
        
        this.timestamps.push(now);
        return true;
    }
}
```

**Test:**
```typescript
const rl = new SlidingWindowRateLimiter(3, 1000);
console.log(rl.allow(0));    // true
console.log(rl.allow(100));  // true
console.log(rl.allow(200));  // true
console.log(rl.allow(300));  // false (vượt 3 req/1000ms)
console.log(rl.allow(1001)); // true (window 0 đã trôi)
```

**Java tương đương:**
```java
class SlidingWindowRateLimiter {
    private final ArrayDeque<Long> timestamps = new ArrayDeque<>();
    private final int maxReq;
    private final long windowMs;
    
    SlidingWindowRateLimiter(int maxReq, long windowMs) {
        this.maxReq = maxReq;
        this.windowMs = windowMs;
    }
    
    boolean allow(long now) {
        while (!timestamps.isEmpty() && now - timestamps.peekFirst() >= windowMs) {
            timestamps.poll(); // O(1)
        }
        if (timestamps.size() >= maxReq) {
            return false;
        }
        timestamps.add(now);
        return true;
    }
}
```

#### (3) Giải thích vì sao `redo` phải clear khi edit mới

**Lý do:**
- Undo/redo mô hình **linear history** (không phải tree)
- Khi user undo rồi edit mới → tạo branch mới
- Nếu giữ redo stack → conflict: redo sẽ restore state cũ, nhưng user đã edit khác

**Ví dụ:**
```
State: "a" → "b" → "c"
Undo: "c" → "b"
Edit mới: "b" → "d"

Nếu giữ redo stack: redo sẽ restore "c" → nhưng user muốn "d"
→ Clear redo stack khi edit mới
```

**Alternative: Tree history**
- Mỗi edit tạo branch
- User chọn branch nào để redo
- Phức tạp hơn, dùng trong Git, Photoshop

---

**Rubric chấm Lab 3:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|----------|------------|----------------|
| **Functional** | All test green (undo rỗng, redo cleared, window trượt đúng) | Fail 1+ test |
| **Performance** | `shift()` O(n) nhưng chấp nhận được (chỉ shift 1 phần tử), hoặc dùng queue O(1) | Dùng vòng lặp O(n²) |
| **Code quality** | History limit, clear redo, comment giải thích, test edge | Không limit, không clear redo, không test edge |

**Điểm:** 3 tiêu chí × 33% = 99%

---

## PHẦN 3: ƯỚC LƯỢNG THỜI GIAN

| Lab | Thời gian | Ghi chú |
|-----|-----------|---------|
| Lab 1: Fix FIFO queue | 20-25 phút | Đọc starter code 5', implement 10', test 5', benchmark 5' |
| Lab 2: Dynamic Array | 30-35 phút | Đọc skeleton 5', implement 15', test 10', so sánh 5' |
| Lab 3: Stack & Queue | 25-30 phút | Đọc starter 5', implement 15', test 5', giải thích 5' |
| **Tổng labs** | **75-90 phút** | |

**Thời gian tổng cộng lesson 01:**
- Đọc lý thuyết (PART 1-9): 40 phút
- Labs (PART 10): 75-90 phút
- Assessment (PART 12): 30 phút
- **Tổng:** 145-160 phút (~2.5-2.7 giờ)

---

## PHẦN 4: ĐÁP ÁN NHANH SELF-CHECK TRONG BÀI

### PART 2 – Socratic question

**Câu hỏi:** "Bạn sẽ lưu 1 triệu sessionId, cần lấy ngẫu nhiên theo index, và cần chèn/xoá giữa – dùng cấu trúc gì?"

**Đáp án:**
- **Không có cấu trúc tốt nhất** – hai yêu cầu xung đột:
  - Random access theo index → Array (O(1))
  - Insert/delete giữa → Linked List (O(1) nếu có ref)
- **Giải pháp:**
  - Nếu random access quan trọng hơn → Array + chấp nhận O(n) insert-middle
  - Nếu insert-middle quan trọng hơn → Linked List + chấp nhận O(n) lookup
  - Nếu cả hai đều quan trọng → cân nhắc cấu trúc khác (skip list, B-tree) hoặc redesign bài toán

---

### PART 3 – Cách kiểm tra benchmark

**Câu hỏi:** "Đổi N (100k, 400k, 800k) – thời gian ArrayList tăng thế nào?"

**Đáp án:**
- **ArrayList.remove(0):** tổng Θ(n²) phần tử bị shift → thời gian tăng ~quadratic
  - t(2n) / t(n) ≈ 4 (ví dụ: 100k = 100ms, 200k = 400ms, 400k = 1600ms)
- **ArrayDeque.poll():** O(1) mỗi poll → thời gian tăng ~linear
  - t(2n) / t(n) ≈ 2 (ví dụ: 100k = 1ms, 200k = 2ms, 400k = 4ms)

---

### PART 4 – JVM int[] layout

**Câu hỏi:** "JVM int[] layout thế nào? Boxing Integer[] đắt hơn int[] ra sao?"

**Đáp án:**
- **int[]:**
  - Header 16 bytes (mark word 8B + klass 4B + length 4B – compressed Oops)
  - Elements bắt đầu ở offset 16, mỗi int 4 bytes
  - 100 int = 16B header + 400B data = 416B ≈ 7 cache lines
- **Integer[]:**
  - Array header 16B + 100 references (8B mỗi ref trên 64-bit) = 816B
  - Mỗi Integer object: header 16B + value 4B + padding = ~24B
  - 100 Integer = 816B (array) + 100 × 24B = 3216B ≈ 50 cache lines
  - **Đắt hơn ~8× về memory, cache miss nhiều hơn**

---

### PART 14 – Checklist tự đánh giá

**Câu hỏi:** "Bạn có thể giải thích O(1) amortized không?"

**Đáp án ngắn:**
- Amortized O(1) = "thỉnh thoảng trả đắt (copy khi resize), nhưng chia đều theo chuỗi thao tác thì mỗi lần chỉ tốn ~hằng số"
- Ví dụ: 16 add với doubling → 3 lần resize, tổng copy 14 → amortized 14/16 = 0.875 ≈ O(1)

---

## KẾT LUẬN

**Đáp án key takeaways:**
1. **Chọn cấu trúc theo pattern truy cập** – không theo thói quen
2. **Stdlib thường đủ** – hiểu cost để dùng đúng (ArrayDeque > Stack, poll > remove(0))
3. **Queue là backbone** của hệ thống phân phối (retry, ingest, rate limit, BFS)
4. **Đo lường trước khi tối ưu** – benchmark đúng (warmup, anti-DCE)

**Liên hệ bài sau (Lesson 02):**
- Stack/Queue làm traversal engine cho DFS/BFS
- Linked list = tree thoái hoá (mỗi node chỉ có 1 con)
- Node + pointer hôm nay → building blocks cho tree/graph ngày mai

---

**File này tạo bởi:** Claude Code  
**Ngày:** 2026-12-22  
**Mục đích:** Answer key cho Lesson 01 – không sửa HTML gốc