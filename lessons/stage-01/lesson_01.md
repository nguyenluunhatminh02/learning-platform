# Lesson 01 — Data Structures Nền Tảng: Arrays, Linked Lists, Stacks & Queues — Từ Bộ Nhớ Đến Kiến Trúc Hệ Thống

> **Stage 01 | Computer Science Fundamentals | Lesson 01**
> Ngôn ngữ: Tiếng Việt · Code: Java 17 (chính) + TypeScript/Node.js (đối chiếu)
> Estimated time: 90–120 phút (đọc 40' · lab 50' · assessment 30')
> Bài trước: không có (đầu chương) · Bài sau: [lesson_02 — Trees and Graphs: Traversal Algorithms](lesson_02.md)

---

## PART 1 – Learning Objectives

**Tên bài:** Data Structures Nền Tảng: Arrays, Linked Lists, Stacks & Queues — Từ Bộ Nhớ Đến Kiến Trúc Hệ Thống

**Module:** Computer Science Fundamentals (Stage 1, Lesson 1 — bài mở đầu toàn chương)

**Objectives — sau bài này bạn có thể:**

1. Giải thích được **big-O và cost model** của 4 cấu trúc (array, linked list, stack, queue) — không chỉ nhớ công thức mà hiểu *vì sao*.
2. Chạy được code Java 17 chứng minh **O(1) vs O(n) trong thực tế** bằng benchmark micro (số mẫu đã được chạy thật trên máy của agent).
3. Chọn đúng cấu trúc cho problem cụ thể: **LIFO / FIFO / random access / insert-middle**.
4. Nhận diện failure modes: **array resize thrashing, linked-list cache miss, stack overflow, queue starvation**.
5. Vận dụng vào production: **rate limiter (queue), undo/redo (stack), session store (array), task pipeline**.

**Prerequisites:** biến/loop/function, khái niệm bộ nhớ cơ bản (stack vs heap — nhắc nhẹ), biết chạy `java` / `node`.

**Estimated time:** 90–120 phút (đọc 40' + lab 50' + assessment 30').

**Liên hệ bài trước/sau:**

- **Bài trước:** không có — đây là bài mở đầu. Lý do data structures là bài đầu tiên: mọi hệ thống (database, message queue, cache, compiler, kernel) cuối cùng đều là 4 cấu trúc + biến thể của chúng. Không có cost model, bạn không thể đọc log latency, không thể review code đồng nghiệp, không thể design API.
- **Bài sau — Trees and Graphs: Traversal Algorithms:** node + pointer chính là building blocks bạn học hôm nay. Linked list = tree thoái hoá (mỗi node chỉ có 1 con). Stack và queue chính là **traversal engines** của DFS/BFS ở lesson 02.

---

## PART 2 – Problem First

### Vấn đề mở đầu (production story)

Một API thanh toán xử lý **10.000 giao dịch/giây** bỗng chậm. Triệu chứng:

- p99 latency tăng từ ~12ms lên **~850ms**.
- CPU service gần như luôn **100%** trên một core.
- GC bình thường, network bình thường, DB bình thường.

**Root cause:** team dùng `ArrayList.remove(0)` để lấy giao dịch **cũ nhất** (mô hình FIFO — xử lý job theo thứ tự đến):

```java
// Anti-pattern trong payment worker
List<Transaction> pending = new ArrayList<>();
// producer: pending.add(tx);
Transaction oldest = pending.remove(0); // O(n) — shift toàn bộ mảng mỗi lần!
```

Mỗi `remove(0)` phải dịch chuyển toàn bộ n phần tử về trái bằng `System.arraycopy` — **O(n)**. Với n ≈ vài chục nghìn, mỗi poll tốn hàng chục micro đến hàng nghìn micro; nhân với 10k QPS → CPU chết.

**Fix:** đổi sang `ArrayDeque` (queue đích thực, dequeue đầu = O(1) amortized):

```java
ArrayDeque<Transaction> pending = new ArrayDeque<>();
pending.add(tx);
Transaction oldest = pending.poll(); // O(1)
```

Sau fix: **p99 từ 850ms → 12ms** (số liệu minh hoạ của case study; số thực tế phụ thuộc workload — đo lại trên máy bạn).

### Câu hỏi Socratic mở bài

> **"Bạn sẽ lưu 1 triệu sessionId, cần lấy ngẫu nhiên theo index, và cần chèn/xoá giữa — dùng cấu trúc gì? Tại sao?"**

Dừng 60 giây tự trả lời trước khi đọc tiếp. Gợi ý: hai yêu cầu đó **xung đột nhau** — random access → array; insert-middle nhanh → linked list. Không có "cấu trúc tốt nhất", chỉ có **cấu trúc đúng với pattern truy cập**.

### Big question của bài: cost model

Big-O nói *tương đối* (O(1) vs O(n)), nhưng production hỏi thêm: **mỗi thao tác tốn bao nhiêu CPU cycle / cache line / byte copy?** — đó là **cost model**: tập thao tác hợp lệ + giá tiền của từng thao tác trên phần cứng thật.

---

## PART 3 – Runnable Code First

Ba file code dưới đây **đã được chạy thật** trên máy viết bài (OpenJDK 21, chạy được cả trên Java 17+; Node v24). Số benchmark là **số mẫu — chạy lại trên máy bạn sẽ khác**.

### Code A (Java 17) — chứng minh problem: `FifoBenchmark.java`

**Cách chạy:**

```bash
java FifoBenchmark.java 200000
```

(single-file source launcher — JEP 330, Java 11+; không cần Maven/compile tay)

**Source:**

```java
// FifoBenchmark.java — Java 17, zero dependencies
import java.util.*;

public class FifoBenchmark {

    static long drainWithArrayList(int n) {
        List<Integer> list = new ArrayList<>(n);
        for (int i = 0; i < n; i++) list.add(i);
        long sum = 0;
        long t0 = System.nanoTime();
        while (!list.isEmpty()) {
            sum += list.remove(0); // O(n) shift mỗi lần
        }
        long t1 = System.nanoTime();
        if (sum < 0) throw new IllegalStateException(); // chống dead-code elimination
        return (t1 - t0) / 1_000_000; // ms
    }

    static long drainWithArrayDeque(int n) {
        ArrayDeque<Integer> q = new ArrayDeque<>(n);
        for (int i = 0; i < n; i++) q.add(i);
        long sum = 0;
        long t0 = System.nanoTime();
        while (!q.isEmpty()) {
            sum += q.poll(); // O(1) amortized
        }
        long t1 = System.nanoTime();
        if (sum < 0) throw new IllegalStateException();
        return (t1 - t0) / 1_000_000;
    }

    public static void main(String[] args) {
        int n = args.length > 0 ? Integer.parseInt(args[0]) : 200_000;

        // Warmup JIT (chạy trước, lấy kết quả lần đo chính)
        drainWithArrayList(Math.min(n, 50_000));
        drainWithArrayDeque(Math.min(n, 50_000));

        long msArrayList = drainWithArrayList(n);
        long msArrayDeque = drainWithArrayDeque(n);

        System.out.println("N = " + n + " phần tử");
        System.out.println("ArrayList.remove(0) : " + msArrayList + " ms");
        System.out.println("ArrayDeque.poll()   : " + msArrayDeque + " ms");
        System.out.println("Tỷ lệ              : "
            + (msArrayList / Math.max(msArrayDeque, 1)) + "x (ArrayDeque nhanh hơn)");
        System.out.println("Kết luận: dequeue đầu trên ArrayList là O(n) shift — đổi sang ArrayDeque để có O(1).");
    }
}
```

**Expected output (số mẫu trên máy agent, N=200000 — máy bạn sẽ khác):**

```text
N = 200000 phần tử
ArrayList.remove(0) : 1603 ms
ArrayDeque.poll()   : 1 ms
Tỷ lệ              : 1603x (ArrayDeque nhanh hơn)
Kết luận: dequeue đầu trên ArrayList là O(n) shift — đổi sang ArrayDeque để có O(1).
```

**Giải thích từng bước:**

1. **Data:** tạo 200k phần tử trong `ArrayList` vs `ArrayDeque` — cùng dữ liệu, cùng số lượng.
2. **Operation:** `remove(0)` vs `poll()` — cả hai đều "lấy phần tử đầu và xoá", nhưng khác cost model: cái đầu shift O(n), cái sau đổi reference head O(1).
3. **Đo:** `System.nanoTime()` bọc quanh vòng drain toàn bộ — đo tổng thời gian drain, không đo từng phần tử (tránh overhead timer chi phối).
4. **Kết luận:** chênh lệch ~3 số nhân chứng minh big-O trên giấy đúng với thực nghiệm.

**Cách kiểm tra:** đổi N (100k, 400k, 800k) — thời gian `ArrayList` tăng ~quadratic (tổng Θ(n²) phần tử bị shift), `ArrayDeque` tăng linear. Tự verify: `t(2n)/t(n)` ≈ 4 cho ArrayList drain, ≈ 2 cho ArrayDeque.

**Chống chết code:** JIT có thể eliminate toàn bộ computation nếu kết quả không dùng → `if (sum < 0) throw` buộc JIT giữ phép tính. Đây là lý do benchmark "ngây thơ" hay sai.

### Code B (Java 17) — array internals: `ArrayResizeDemo.java`

**Cách chạy:**

```bash
java ArrayResizeDemo.java 16
```

**Source:**

```java
// ArrayResizeDemo.java — Java 17, zero dependencies
import java.util.Arrays;

public class ArrayResizeDemo {

    static class DynamicArray {
        int[] data;
        int size;
        int resizeCount;
        long totalCopied; // tổng số phần tử đã copy

        DynamicArray() {
            data = new int[2];
            size = 0;
        }

        void add(int value) {
            if (size == data.length) {
                int newCap = data.length * 2; // doubling
                System.out.printf("  resize: capacity %d -> %d (copy %d phần tử)%n",
                        data.length, newCap, size);
                data = Arrays.copyOf(data, newCap);
                resizeCount++;
                totalCopied += size;
            }
            data[size++] = value;
        }

        int get(int i) {
            if (i < 0 || i >= size) throw new IndexOutOfBoundsException();
            return data[i];
        }
    }

    public static void main(String[] args) {
        int n = args.length > 0 ? Integer.parseInt(args[0]) : 16;
        System.out.println("=== Dynamic array growth (doubling), n = " + n + " ===");
        DynamicArray a = new DynamicArray();
        for (int i = 0; i < n; i++) a.add(i);

        System.out.println("Số lần resize   : " + a.resizeCount);
        System.out.println("Tổng phần tử copy: " + a.totalCopied);
        System.out.println("2n (đường trên) : " + (2L * n));
        System.out.println("Amortized cost   : total copy / n = "
                + String.format("%.2f", (double) a.totalCopied / n) + " (≈ O(1))");
        System.out.println("get(" + (n - 1) + ") = " + a.get(n - 1) + " (O(1) random access)");
        System.out.println("Kết luận: tổng copy < 2n → chi phí trung bình mỗi add là hằng số.");
    }
}
```

**Expected output (đã chạy thật):**

```text
=== Dynamic array growth (doubling), n = 16 ===
  resize: capacity 2 -> 4 (copy 2 phần tử)
  resize: capacity 4 -> 8 (copy 4 phần tử)
  resize: capacity 8 -> 16 (copy 8 phần tử)
Số lần resize   : 3
Tổng phần tử copy: 14
2n (đường trên) : 32
Amortized cost   : total copy / n = 0.88 (≈ O(1))
get(15) = 15 (O(1) random access)
Kết luận: tổng copy < 2n → chi phí trung bình mỗi add là hằng số.
```

**Giải thích từng bước:**

1. Capacity bắt đầu = 2, doubles khi đầy: 2→4→8→16…
2. Mỗi lần resize copy đúng `size` phần tử cũ (`Arrays.copyOf`).
3. Tổng copy = 2+4+8 = 14 < 2n = 32 — bất biến `tổng copy < 2n` với doubling.
4. `totalCopied / n` hội tụ về hằng số (~1) → **amortized O(1)** mỗi `add`.

**Cách kiểm tra:** chạy với n=100000 — số lần resize ≈ log₂(n), tổng copy vẫn < 2n. Thử growth 1.5× (Lab 2) để so sánh.

### Code C (TypeScript) — đối chiếu: `stackQueue.ts`

**Cách chạy:**

```bash
node --experimental-strip-types stackQueue.ts   # Node 22.6+
# hoặc: npx tsx stackQueue.ts
```

**Source:**

```typescript
// stackQueue.ts — Stack & Queue bằng linked list nodes
class Node<T> {
  value: T;
  next: Node<T> | null;
  constructor(value: T, next: Node<T> | null = null) {
    this.value = value;
    this.next = next;
  }
}

class Stack<T> {
  private top: Node<T> | null = null;
  private _size = 0;
  push(value: T): void { this.top = new Node(value, this.top); this._size++; }
  pop(): T | undefined {
    if (!this.top) return undefined;
    const v = this.top.value; this.top = this.top.next; this._size--; return v;
  }
  peek(): T | undefined { return this.top ? this.top.value : undefined; }
  get size(): number { return this._size; }
  isEmpty(): boolean { return this._size === 0; }
}

class Queue<T> {
  private head: Node<T> | null = null;
  private tail: Node<T> | null = null;
  private _size = 0;
  enqueue(value: T): void {
    const n = new Node(value);
    if (this.tail) this.tail.next = n; else this.head = n;
    this.tail = n; this._size++;
  }
  dequeue(): T | undefined {
    if (!this.head) return undefined;
    const v = this.head.value; this.head = this.head.next;
    if (!this.head) this.tail = null;
    this._size--; return v;
  }
  get size(): number { return this._size; }
  isEmpty(): boolean { return this._size === 0; }
}

class UndoRedoManager {
  private undoStack = new Stack<string>();
  private redoStack = new Stack<string>();
  private current = "";
  edit(newText: string): void {
    this.undoStack.push(this.current);
    this.redoStack = new Stack<string>(); // edit mới → clear redo
    this.current = newText;
  }
  undo(): boolean {
    const prev = this.undoStack.pop();
    if (prev === undefined) return false;
    this.redoStack.push(this.current); this.current = prev; return true;
  }
  redo(): boolean {
    const next = this.redoStack.pop();
    if (next === undefined) return false;
    this.undoStack.push(this.current); this.current = next; return true;
  }
  getText(): string { return this.current; }
}

function bfs(start: string, graph: Map<string, string[]>): string[] {
  const visited = new Set<string>([start]);
  const q = new Queue<string>();
  q.enqueue(start);
  const order: string[] = [];
  while (!q.isEmpty()) {
    const node = q.dequeue()!;
    order.push(node);
    for (const nei of graph.get(node) ?? []) {
      if (!visited.has(nei)) { visited.add(nei); q.enqueue(nei); }
    }
  }
  return order;
}

const ur = new UndoRedoManager();
ur.edit("hello"); ur.edit("hello world"); ur.edit("hello world!");
console.log("After 3 edits :", ur.getText());
ur.undo();
console.log("After undo    :", ur.getText());
ur.redo();
console.log("After redo    :", ur.getText());
ur.undo();
ur.edit("hi");
console.log("Edit after undo:", ur.getText());
console.log("Redo attempt   :", ur.redo() ? "should not happen" : "redo cleared (expected)");

const g = new Map<string, string[]>([
  ["A", ["B", "C"]], ["B", ["A", "D"]], ["C", ["A", "E"]],
  ["D", ["B"]], ["E", ["C"]],
]);
console.log("BFS from A    :", bfs("A", g).join(" -> "));
console.log("Stack/Queue demo OK");
```

**Expected output (đã chạy thật):**

```text
After 3 edits : hello world!
After undo    : hello world
After redo    : hello world!
Edit after undo: hi
Redo attempt   : redo cleared (expected)
BFS from A    : A -> B -> C -> D -> E
Stack/Queue demo OK
```

**Giải thích từng bước:**

1. `Stack` LIFO: `push` thêm head, `pop` lấy head — undo/redo dùng đúng semantics "hành động gần nhất trước".
2. `Queue` FIFO head/tail: `enqueue` ở tail, `dequeue` ở head — BFS thăm đúng thứ tự tầng.
3. Edit mới **clear redo stack** — hành vi chuẩn của mọi text editor.
4. BFS in `A -> B -> C -> D -> E` — queue đảm bảo FIFO theo thời điểm phát hiện node.

---

## PART 4 – First Principles Explanation

### Bản chất

**Data structure = cách tổ chức dữ liệu trong memory + tập thao tác hợp lệ + cost model của từng thao tác.**

Ba thành phần luôn đi cùng nhau. Thiếu cost model, bạn chỉ có "tên gọi"; thiếu tập thao tác, bạn chỉ có "cách xếp bytes".

### Array — địa chỉ tính bằng phép nhân

- **Contiguous memory block:** một dải byte liền nhau.
- **Random access:** `address(i) = base + i × elementSize` — chỉ một phép nhân + cộng → **O(1)**.
- Fixed size ở mức hardware; **dynamic array** (`ArrayList`, JS `Array`) là wrapper: `capacity` (dải đã cấp phát), `size` (số phần tử đang dùng), growth policy (doubling).
- **JVM `int[]` layout:** header 16 bytes (mark word + klass), length 4 bytes, padding, rồi elements — alignment 8 bytes. Boxing `Integer[]` mỗi phần tử là object header 16B riêng → **rất đắt** về memory và cache so với `int[]`.
- **TypeScript/V8:** `Array` không phải linked list — là mảng (hoặc dictionary) trong heap. Elements kind (`PACKED_SMI_ELEMENTS` → `HOLEY_ELEMENTS` khi sparse/`delete arr[i]`) khiến V8 chuyển sang slower path / deopt. Đây là lý do `delete arr[i]` tạo "hole" và làm chậm mảng.

### Linked list — mua O(1) insert bằng O(n) lookup

- Nodes rời rạc: `data + next` (đôi khi `prev`), mỗi node một allocation.
- **Insert/delete O(1)** *khi đã có reference node* — chỉ đổi pointer.
- **Lookup theo index/value O(n)** — phải đi qua từng node (**pointer chasing**).
- Không random access: `address` không tính được từ index.

### Stack (LIFO) & Queue (FIFO) — ADT tách khỏi implementation

- **ADT (Abstract Data Type):** mô tả *tập thao tác* (push/pop; enqueue/dequeue) + *thiết lập truy cập* (LIFO/FIFO), không nói cách cài.
- Cả hai cài được bằng **array** (circular buffer cho queue) hoặc **linked list**.
- Đây là **bài học abstraction đầu tiên:** interface ≠ implementation. Đổi implementation không đổi caller — miễn cost model không tệ đi quá nhiều.

### Internals & lifecycle (memory)

| Khía cạnh | Array | Linked list |
|---|---|---|
| Allocation | 1 block lớn (dynamic array: có thể copy khi resize) | N node nhỏ, phân mảnh |
| Layout | contiguous → prefetch được | rời rạc → cache miss mỗi node |
| Stack frame vs heap | `int[]` trên heap (reference trên frame) | node trên heap |
| GC pressure | 1 object lớn | N object → nhiều pointer bắt, G1/ZGC theo dõi nhiều |

### Performance & benchmark methodology

- **Cache line 64B (typical x86):** duyệt array 100 phần tử `int` = 400B ≈ 7 cache lines; duyệt linked list 100 node = 100+ cache miss (mỗi node ~24–32B nhưng nằm rải rác).
- **Spatial locality:** array traversal **prefetch được** hardware; list thì không.
- **Benchmark đúng:** warmup JIT (several vòng trước khi đo), tránh dead-code elimination, dùng `System.nanoTime` quanh bulk operation, chạy lại nhiều lần. Production serious → **JMH** (microbenchmark framework của OpenJDK) — nhắc nhẹ, không dùng trong lab.
- **Giả định của phần này:** CPU little-endian, memory không phân mảnh quá mức, **single-thread** (concurrency sang PART 5).

---

## PART 5 – Deep Technical Exploration

### Architecture: ADT layer vs implementation layer

```
  Ứng dụng (caller)
        │  chỉ biết: push/pop, enqueue/dequeue
        ▼
  ┌─────────────┐     ┌──────────────────────────┐
  │  Stack ADT  │     │      Queue ADT           │
  └──────┬──────┘     └────────────┬─────────────┘
         │                         │
    ┌────┴────┐              ┌─────┴─────┐
    ▼         ▼              ▼           ▼
 array-based  list-based   circular    linked
   stack       stack       array q     queue q
```

**Interface segregation:** caller không nên biết "queue của bạn là array hay list" — nhưng caller *nên* biết cost (bounded? lock-free? allocation per op?) để đặt SLO và backpressure.

### Algorithms

1. **Dynamic array growth — doubling vs 1.5×:**
   - Doubling: copy `n + n/2 + n/4 + … < 2n` → tổng copy < 2n → amortized O(1).
   - 1.5×: tổng copy < 3n (xấp xỉ), memory waste nhỏ hơn, resize frequent hơn một chút.
   - Growth **hình học** (≥1+ε) là điều kiện để amortized O(1); growth cộng (n+k) sẽ thành O(n²).

2. **Circular buffer cho queue:** mảng `capacity`, hai index `head`, `tail`; `next = (i + 1) % capacity`. Full vs empty phân biệt bằng **`size` field** hoặc **hy sinh 1 slot** (tail==head+1 khi full, tail==head khi empty).

3. **Two-pointer / sliding window trên array:** kỹ thuật O(n) cho cặp sum, container water… — nhờ random access + locality. Liên hệ mạnh ở bài sau và interview.

### Data structures nâng cao (nhắc nhẹ)

- **Singly vs doubly linked list:** thêm `prev` → xóa node O(1) khi *chỉ có* node đó (không cần node trước), đổi cost: +8B/node, tăng viết pointer (cache dirtier), duyệt ngược được.
- **Sentinel/dummy node:** node giả đầu → xoá "node đầu" cũng chỉ `next = next.next` — bỏ nhánh null-check, ít bug hơn.
- **Unrolled linked list:** mỗi node chứa nhiều phần tử (mảng nhỏ) — giảm pointer chasing, tăng locality — dùng trong một số kernel/buffer.

### Concurrency

- **Array + resize + nhiều thread:** race — thread A đọc `elementData` trong lúc thread B `copyOf` → mất update / thấy null. `ArrayList` **không thread-safe**.
- **`ArrayBlockingQueue`:** bounded, bằng `ReLock` — đặt **backpressure** tự nhiên cho producer (offer đầy → false / block).
- **`ConcurrentLinkedQueue`:** lock-free, thuật toán **Michael–Scott queue** (Michael & Scott, 1996) — CAS trên head/tail; throughput cao nhiều producer nhưng **unbounded** và mỗi node một allocation.
- **Treiber stack:** lock-free stack bằng CAS — nhắc nhẹ cho PART 11.

### Failure handling (exceptions & leaks)

| Failure | Nguồn |
|---|---|
| `IndexOutOfBoundsException` | get/set/remove index sai |
| `EmptyStackException` / `NoSuchElementException` | pop/dequeue rỗng (`Stack.pop` ném; `ArrayDeque.poll` trả null — chọn API!) |
| Memory leak | giữ `head`/`tail` không clear → node rác sống mãi (hoặc reference vòng) |
| OOM khi resize | capacity × elementSize vượt heap; `ArrayList` grow dần vẫn có thể OOM lúc spike |
| ConcurrentModificationException | iterator fail-fast thấy modCount đổi giữa chừng |

### Scalability

- **Queue là đơn vị cơ bản** của message buffer, rate limiting, producer–consumer, ingest pipeline.
- Array **cache-friendly** hơn khi data lớn nhưng duyệt sequential; list tốt khi thao tác point-update chen giữa liên tục (ít gặp trong backend hot path hơn bạn tưởng).

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Quyết định chọn cấu trúc

```mermaid
flowchart TD
    A[Bắt đầu: cần lưu N phần tử] --> B{Cần random access theo index?}
    B -->|Có, get(i) thường xuyên| C{Cần chèn/xoá giữa khi đã có node?}
    B -->|Không, chủ yếu duyệt/đi theo thứ tự| D{Thiết lập truy cập?}
    C -->|Không, append/get đầu-cuối| E[Array / Dynamic array<br/>ArrayList, JS Array]
    C -->|Có| F[Linked List<br/>O(1) insert-middle nếu có ref]
    D -->|LIFO: hành động gần nhất trước| G[Stack<br/>undo, DFS, parser]
    D -->|FIFO: đến trước xử lý trước| H[Queue<br/>BFS, job queue, rate limiter]
```

**Đọc sơ đồ thế nào:** đi từ câu hỏi *pattern truy cập* (không phải từ "tên cấu trúc quen thuộc"). Mọi nhánh cuối đều là implementation cụ thể; nếu sau đó đổi yêu cầu (thêm concurrency, thêm bounded) → quay lại root.

### Sơ đồ 2 — Memory layout: contiguous vs pointer chasing

```mermaid
graph LR
    subgraph Array["Array: contiguous"]
        A0["base+0"] --> A1["base+4"] --> A2["base+8"] --> A3["base+12"]
    end
    subgraph List["Linked list: scattered"]
        N0["node@0x1000<br/>data=1<br/>next→"] -.-> N1["node@0x2A40<br/>data=2<br/>next→"]
        N1 -.-> N2["node@0x0F80<br/>data=3<br/>next→null"]
    end
```

**Đọc:** arrow đặc trong array = thứ tự địa chỉ tăng đều (prefetch dễ). Arrow nét đứt trong list = nhảy địa chỉ ngẫu nhiên → mỗi bước một **cache miss** tiềm tàng. Đây là "hidden cost" mà big-O không thấy.

### Sơ đồ 3 — Dynamic array append khi hết capacity (amortized)

```mermaid
sequenceDiagram
    participant C as Caller
    participant DA as DynamicArray
    participant M as Heap
    C->>DA: add(x)  [size == capacity]
    DA->>M: Arrays.copyOf(old, capacity*2)
    Note over DA,M: copy n phần tử — O(n) THẾ NHƯNG chỉ xảy ra khi size=2^k
    DA->>DA: capacity *= 2
    DA->>M: data[size++] = x
    Note over C,DA: Các add còn lại: O(1). Tổng copy &lt; 2n → amortized O(1)
```

**Đọc:** "đau" không xảy ra mỗi lần add — chỉ log n lần. Amortized = **trung bình theo chuỗi thao tác**, không phải mỗi thao tác.

### Sơ đồ 4 — Circular queue: EMPTY → FULL → wrap-around

```mermaid
stateDiagram-v2
    [*] --> EMPTY
    EMPTY --> ONE: enqueue
    ONE --> MORE: enqueue
    MORE --> FULL: enqueue (đến capacity-1 nếu hy sinh 1 slot)
    FULL --> FULL: offer → false (bounded / reject)
    FULL --> MORE: dequeue
    MORE --> EMPTY: dequeue (head == tail + size=0)
    EMPTY --> MORE: enqueue
    MORE --> ONE: dequeue
    ONE --> EMPTY: dequeue
    note right of FULL
        head/tail dùng modulo capacity
        wrap-around: tail quay về index 0
        phân biệt FULL/EMPTY bằng size field
        hoặc hy sinh 1 slot
    end note
```

### Sơ đồ 5 — Stack undo/redo & Queue producer–consumer với backpressure

```mermaid
flowchart LR
    subgraph UndoRedo["Stack: Undo/Redo"]
        E[User edit] --> US[undo stack]
        E --> RS[redo stack<br/>cleared on new edit]
        U[Undo] --> US
        R[Redo] --> RS
    end
    subgraph PQ["Queue: Producer → Buffer → Consumer"]
        P[Producer<br/>giao dịch] --> Q[Bounded queue<br/>capacity N]
        Q --> C[Consumer<br/>worker]
        Q -->|full| B[Backpressure<br/>reject / block / drop]
    end
```

**Đọc:** trái — LIFO đúng cho "hoàn tác theo thứ tự ngược". Phải — bounded queue biến "không đủ chỗ" thành **policy có chủ đích** (reject sớm, block, drop) thay vì OOM âm thầm.

### Bổ sung HTML/CSS — cache-line layout & stack frame vs heap

*(Sơ đồ minh hoạ; khi dựng lesson HTML có thể render bằng div CSS.)*

```text
Array int[8] trong 1–2 cache line:
┌──────────────────────────────────────────┐
│ 1 │ 2 │ 3 │ 4 │ 5 │ 6 │ 7 │ 8           │  ← sequential, prefetch OK
└──────────────────────────────────────────┘

Linked list nodes phân mảnh:
node@0x1000 ──► node@0x7F30 ──► node@0x2100
   [miss]           [miss]          [miss]

Stack frame (thread stack)          Heap
┌────────────────────┐      ┌─────────────────────┐
│ locals, return addr│      │ array / nodes / obj │
│ grows ↓            │      │ GC quản lý          │
└────────────────────┘      └─────────────────────┘
```

---

## PART 7 – Real-World Engineering

### Tình huống 1 — Payment gateway: bounded retry queue (high-traffic)

**Context:** worker retry giao dịch thất bại (timeout bank). Nếu dùng unbounded list → traffic spike → heap đầy → **OOM giết container** → mất toàn bộ trong-flight.

**Pattern:** `ArrayDeque` **bounded** + fail-fast:

```java
// Java 17 — bounded retry queue cho payment worker
import java.util.*;

public class PaymentRetryQueue {
    private final ArrayDeque<String> queue;
    private final int capacity;
    private long rejected = 0;

    public PaymentRetryQueue(int capacity) {
        this.capacity = capacity;
        this.queue = new ArrayDeque<>(capacity);
    }

    /** Trả về false khi queue đầy → reject sớm (fail-fast), KHÔNG OOM. */
    public boolean offer(String txId) {
        if (queue.size() >= capacity) {
            rejected++;
            return false;
        }
        queue.add(txId);
        return true;
    }

    public String poll() {
        return queue.poll(); // null nếu rỗng — caller phân biệt
    }

    public int size() { return queue.size(); }
    public long rejectedCount() { return rejected; }

    public static void main(String[] args) {
        PaymentRetryQueue q = new PaymentRetryQueue(3);
        System.out.println(q.offer("tx1")); // true
        System.out.println(q.offer("tx2")); // true
        System.out.println(q.offer("tx3")); // true
        System.out.println(q.offer("tx4")); // false — bounded reject
        System.out.println("size=" + q.size() + " rejected=" + q.rejectedCount());
        System.out.println("poll=" + q.poll());
    }
}
```

**Expected (đã cân logic; chạy `java PaymentRetryQueue.java`):**

```text
true
true
true
false
size=3 rejected=1
poll=tx1
```

**Trade-off nghiệp vụ:** reject sớm = khách thấy lỗi ngay (dễ retry sau) vs block producer = giữ đúng thứ tự nhưng có thể kéo sập upstream. Đa số payment chọn **reject + metric alert**.

### Tình huống 2 — Undo/redo & transaction log (distributed/editor)

- **Editor / IDE / spreadsheet:** 2 stack undo/redo — giống Code C. History limit = cap stack size (memory bound).
- **Kafka-like log:** append-only **segment file** — đọc như "log vĩ đại nhất" (tham chiếu triết lý log trong tài liệu Apache Kafka: log là cấu trúc append sequence các record; consumer offset = chỉ đọc tuần tự). Queue/streaming đều built trên idea "điều hướng theo thứ tự" — chính là FIFO bạn đang học.
- **DB transaction / WAL:** ghi append trước, replay khi crash — không random-edit file giữa chừng (giữ contiguous sequential I/O).

### Tình huống 3 — E-commerce: sliding-window rate limiter (queue timestamp)

```typescript
// rateLimiter.ts — sliding window log bằng queue timestamp
// Chạy: node --experimental-strip-types rateLimiter.ts
class SlidingWindowRateLimiter {
  private timestamps: number[] = []; // có thể cài bằng queue thực sự
  constructor(private maxReq: number, private windowMs: number) {}

  allow(now: number = Date.now()): boolean {
    // bỏ request cũ trôi khỏi cửa sổ
    while (this.timestamps.length > 0 && now - this.timestamps[0] >= this.windowMs) {
      this.timestamps.shift(); // ở Java: poll() trên ArrayDeque — O(1)
    }
    if (this.timestamps.length >= this.maxReq) return false;
    this.timestamps.push(now);
    return true;
  }
}

const rl = new SlidingWindowRateLimiter(3, 1000);
console.log(rl.allow(0)); // true
console.log(rl.allow(100)); // true
console.log(rl.allow(200)); // true
console.log(rl.allow(300)); // false — vượt 3 req/1000ms
console.log("demo rate limiter OK");
```

**Java tương đương:** `ArrayDeque<Long>` + `pollWhile` đầu trôi khỏi window — chính là pattern `ArrayList.remove(0)` bị giết ở PART 2, nhưng với `ArrayDeque` thì `poll()` O(1).

**Lưu ý:** JS `Array.shift()` cũng O(n) — production high-rate nên dùng ring buffer hoặc library; minh hoạ teaching.

---

## PART 8 – Failure Scenarios

| # | Lỗi | Triệu chứng | Root cause | Fix | Test chống tái diễn |
|---|---|---|---|---|---|
| 1 | `remove(0)` thrashing | p99 spike, CPU 100% | O(n) shift mỗi dequeue | `ArrayDeque.poll()` | Benchmark n=200k phải ≥20× nhanh hơn |
| 2 | Stack overflow | `StackOverflowError` | Recursion sâu + stack ADT thủ công | BFS/đổi sang heap (explicit stack), tăng bound có kiểm soát | Test depth 10k+ không crash |
| 3 | Unbounded queue OOM | Heap spike giờ cao điểm | Không bounded, producer nhanh consumer | Bounded + backpressure | Test: offer vượt capacity → reject/block theo policy |
| 4 | Xoá node cuối linked list | tail dangling, enqueue mất data | Không set `tail = null` khi last node bị xoá | Sentinel hoặc cập nhật tail đúng | Test remove last rồi enqueue |
| 5 | Circular buffer off-by-one | Ghi đè dữ liệu khi full/empty | nhầm full == empty | `size` field hoặc hy sinh 1 slot | Test fill 0→capacity-1→capacity |
| 6 | V8 array holey deopt | Mảng JS chậm bất thường sau `delete` | `delete arr[i]` tạo hole → `HOLEY_ELEMENTS` | `splice` / swap-pop / typed array | Perf test so sánh delete vs splice |
| 7 | Concurrent resize race | NPE / mất phần tử | `ArrayList` nhiều thread | `CopyOnWriteArrayList` / concurrent queue / lock | Stress test multi-thread |
| 8 | `java.util.Stack` chậm hơn cần | Không crash nhưng throughput kém | Legacy thread-safe (synchronized thừa) | `ArrayDeque` (Oracle docs khuyên dùng) | Benchmark push/pop hot path |
| 9 | Iterator fail-fast | `ConcurrentModificationException` | modCount đổi khi duyệt | Copy-on-iterate / concurrent collection | Test iterate + mutate |

**Cách phát hiện chung:**

- Profiling: async-profiler / JFR (Java), Chrome DevTools / `--cpu-prof` (Node).
- Metric: `queue.size`, `queue.reject_total`, p99 per endpoint, allocation rate.
- Code review checklist: unbounded container? `remove(0)`/`shift` trong loop? thread-shared mutable list?
- Unit test edge: empty, single element, wrap-around, capacity exact.

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — So sánh tổng thể

| Solution | Advantages | Disadvantages | Complexity (time/space) | Performance (cache, const) | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Static array (`int[]`) | Rất nhanh, cache-friendly, ít overhead | Fixed size, không grow | O(1) get/set; space = n | Tốt nhất (prefetch) | Thấp | Biết chắc size (buffer, matrix) |
| Dynamic array / `ArrayList` | Random access + grow linh hoạt | Insert-middle/head O(n); resize copy | amortized O(1) append; O(n) insert-middle | Tốt khi duyệt | Phân mảnh khi hay remove(0) | Default list đa số backend |
| Singly linked list | Insert/delete đầu O(n) nếu có ref? → đầu O(1); không copy | Lookup O(n), pointer chasing, nhiều allocation | O(n) search | Kém (cache miss) | GC pressure | Stack list-based, pool free-list |
| Doubly linked list | Xoá node O(1) khi có ref; duyệt ngược | +1 pointer, nặng hơn | O(n) search | Kém hơn singly | Cao hơn | LRU (cùng list + map) |
| Array-based stack | push/pop O(1), 1 allocation, cache tốt | Resize khi đầy | amortized O(1) | Rất tốt | Thấp | Stack mặc định |
| Linked stack | Push không resize | Mỗi push 1 node alloc | O(1) push/pop | Kém hơn array stack | GC nhiều hơn | Khi size không đoán được & không quan tâm alloc |
| Circular-queue array | FIFO O(1), locality tốt | Cần capacity / mod | O(1) enqueue/dequeue | Tốt | Thấp | Bounded buffer, ring, rate limiter |
| Linked queue (head/tail) | Unbounded tự nhiên, O(1) cả hai đầu | Alloc/node, miss cache | O(1) | Kém hơn ring | GC | Đơn giản, không hard-bound |
| `ArrayDeque` (JDK) | Stack+Queue, không sync thừa, nhanh nhất cho đa số | Không thread-safe | amortized O(1) | Rất tốt | Thấp | **Default stack/queue Java** |
| `java.util.Stack` / `LinkedList` as Queue | API cũ quen | Stack: sync thừa; LinkedList: alloc từng node | O(1) lý thuyết | Kém / overhead | Không nên | Tránh trong code mới |
| `ConcurrentLinkedQueue` | Lock-free nhiều producer | Unbounded, node alloc, không có blocking | O(1) amortized | Trung bình | Ít lock contention | Đọc-ghi song song cao |
| `ArrayBlockingQueue` | Bounded → backpressure; dễ reason | 1 lock, capacity cố định | O(1) | Tốt | Có thể bottleneck nếu contention cao | Worker pool, ingest |

### Bảng 2 — Chi phí thao tác

| Thao tác | Array (static) | Dynamic array | Singly list | Doubly list | Array stack | Circular queue |
|---|---|---|---|---|---|---|
| get/set theo index | O(1) | O(1) | O(n) | O(n) | — (chỉ đầu) | O(1) nếu index thật sự (hiếm) |
| insert đầu | O(n) shift | O(n) | O(1) | O(1) | O(1) push | O(1) enqueue (tail) |
| insert giữa (có ref) | O(n) | O(n) | O(1)* | O(1)* | — | — |
| insert cuối | O(1) nếu có chỗ | amortized O(1) | O(1) với tail ptr; O(n) nếu chỉ có head | O(1) | O(1) | O(1) nếu chưa full |
| delete đầu | O(n) | O(n) | O(1) | O(1) | O(1) pop | O(1) dequeue |
| delete giữa (có ref) | O(n) | O(n) | O(1) cần prev | O(1) | — | — |
| search | O(n) | O(n) | O(n) | O(n) | — | — |

\*O(1) khi **đã có reference** node; tìm reference vẫn O(n).

**Kết luận:** *Không có cấu trúc tốt nhất — chỉ có cấu trúc đúng với pattern truy cập.* Pattern = (random access? | insert-middle? | LIFO? | FIFO? | bounded? | concurrent?).

---

## PART 10 – Hands-on Labs

### Lab 1 — "Cứu hệ thống FIFO khỏi O(n)" (gần production)

**Problem:** service xử lý job bằng `ArrayList.remove(0)`, p99 vượt SLO.

**Requirements:** viết lại bằng `ArrayDeque`, giữ interface `JobQueue` (offer/poll/size), thêm bounded capacity + reject policy.

**Starter code (sai — để bạn fix):**

```java
import java.util.*;

interface JobQueue {
    boolean offer(String job); // false nếu full
    String poll();             // null nếu rỗng
    int size();
}

// BẢN SAI — không dùng
class BrokenJobQueue implements JobQueue {
    private final List<String> list = new ArrayList<>();
    private final int capacity;
    BrokenJobQueue(int capacity) { this.capacity = capacity; }
    public boolean offer(String job) {
        if (list.size() >= capacity) return false;
        list.add(job);
        return true;
    }
    public String poll() {
        if (list.isEmpty()) return null;
        return list.remove(0); // O(n)!!! 
    }
    public int size() { return list.size(); }
}

// HARNESS benchmark
public class Lab1 {
    static long drain(JobQueue q) {
        long t0 = System.nanoTime();
        long sink = 0;
        String s;
        while ((s = q.poll()) != null) sink += s.length();
        return (System.nanoTime() - t0) / 1_000_000;
    }
    public static void main(String[] args) {
        int n = 200_000;
        JobQueue broken = new BrokenJobQueue(n + 1);
        for (int i = 0; i < n; i++) broken.offer("job" + i);
        long tBroken = drain(broken);
        System.out.println("Broken (ArrayList.remove(0)): " + tBroken + " ms");

        JobQueue fixed = new FixedJobQueue(n + 1); // bạn implement
        for (int i = 0; i < n; i++) fixed.offer("job" + i);
        long tFixed = drain(fixed);
        System.out.println("Fixed (ArrayDeque.poll)    : " + tFixed + " ms");
        System.out.println("Speedup: " + tBroken + " / " + Math.max(tFixed, 1));
    }
}
```

**Tasks:**

- (a) Implement `FixedJobQueue` bằng `ArrayDeque`.
- (b) Chạy benchmark trước/sau.
- (c) Test edge: `poll` khi rỗng → null; `offer` khi đầy → false; size đúng sau mix offer/poll.
- (d) Giải thích tại sao `poll` O(1) — trỏ đến cost model.

**Expected behavior:** fixed ≥20× nhanh hơn với n=200k (trên máy agent là ~1600× — số mẫu).

**Test cases (assert):**

```java
JobQueue q = new FixedJobQueue(2);
assert q.poll() == null;
assert q.offer("a") && q.offer("b");
assert !q.offer("c"); // full
assert "a".equals(q.poll()) && q.size() == 1;
```

**Hints:** `ArrayDeque` không capacity cứng mặc định — kiểm `size() >= capacity` trước `add`. `poll()` trả `null` khi rỗng.

**Acceptance criteria:** all assert green + benchmark ≥20× với n=200k + viết 3 dòng giải thích amortized/O(1).

**Extension:** thêm metric `rejected_total` (long counter) và log sample mỗi 1000 reject.

---

### Lab 2 — Dynamic Array tự xây (hiểu amortized)

**Problem:** viết `MyArrayList<E>` — hiểu bằng tay tại sao amortized O(1).

**Starter skeleton:**

```java
import java.util.Iterator;
import java.util.ConcurrentModificationException;

public class MyArrayList<E> implements Iterable<E> {
    private Object[] elementData;
    private int size;
    private int copyOps;      // đếm số phần tử bị copy
    private int resizeOps;    // đếm số lần resize

    public MyArrayList() {
        elementData = new Object[4];
        size = 0;
    }

    public void add(E e) { /* TODO: grow 2x hoặc 1.5x */ }
    public E get(int i) { /* TODO: bounds check */ }
    public E set(int i, E e) { /* TODO */ }
    public E remove(int i) { /* TODO: shift */ }
    public int size() { return size; }
    public int copyOps() { return copyOps; }
    public int resizeOps() { return resizeOps; }
    public int capacity() { return elementData.length; }

    @Override
    public Iterator<E> iterator() {
        // fail-fast: capture modCount — làm nhánh chính, modCount++ ở mọi mutate
        // throw new ConcurrentModificationException() nếu lệch
        ...
    }
}
```

**Tasks:**

- Implement `add` với growth 2× và (biến thể) 1.5× — đếm `copyOps`.
- Test 100k `add` — in `resizeOps`, `copyOps`, `copyOps/n`.
- So sánh 1.5× vs 2×: bảng copy count.
- `get/set/remove` + `IndexOutOfBoundsException`.
- Iterator fail-fast: mutate giữa chừng → CME.

**Test cases:**

```java
MyArrayList<Integer> a = new MyArrayList<>();
for (int i = 0; i < 100_000; i++) a.add(i);
assert a.size() == 100_000;
assert a.get(99_999) == 99_999;
assert a.copyOps() < 2 * 100_000; // bất biến amortized
try { a.get(100_000); assert false; } catch (IndexOutOfBoundsException ok) {}
```

**Acceptance:** all green + bảng:

| Growth | resizeOps (n=100k) | copyOps | copyOps/n |
|---|---|---|---|
| 2.0× | ~15 | < 2n | < 2 |
| 1.5× | ~17 | < 3n | < 3 |

**Extension:** shrink khi size < capacity/4 (như `ArrayList` trimToSize — cân nhắc lại khi nào worth it).

---

### Lab 3 — Stack & Queue cho hệ thống thực (gần production)

**Problem:** `UndoRedoManager` (2 stack) + `SlidingWindowRateLimiter` (queue timestamp).

**TypeScript chính** (đã có mẫu chạy được ở PART 3 — mở rộng):

```typescript
// Yêu cầu Lab 3:
// 1) UndoRedoManager: cap history (ví dụ 100) — khi undo stack > cap, drop action CŨ NHẤT
// 2) SlidingWindowRateLimiter: windowMs=10_000, max=100 → allow()=false khi vượt
// 3) Test: undo khi rỗng → false; redo cleared sau edit; window trượt đúng
```

**Java tương đương:** `Deque<String>` × 2 cho undo/redo; `ArrayDeque<Long>` cho rate limiter.

**Test cases:**

```typescript
const ur = new UndoRedoManager(100);
assert(ur.undo() === false);          // rỗng
ur.edit("a"); ur.edit("b");
assert(ur.undo() === true);
assert(ur.redo() === true);
ur.edit("c");
assert(ur.redo() === false);          // cleared

const rl = new SlidingWindowRateLimiter(3, 1000);
assert(rl.allow(0) && rl.allow(100) && rl.allow(200));
assert(!rl.allow(300));
assert(rl.allow(1001));               // window 0 đã trôi
```

**Acceptance:** all green + giải thích vì sao `redo` phải clear khi edit mới (thiết kế tree lịch sử vs linear history).

**Extension:** persist history ra file JSON; expose metric text kiểu Prometheus (`rate_limiter_rejected_total`).

---

## PART 11 – Staff Engineer Perspective

### Senior cần gì

- Dùng đúng cấu trúc từ **stdlib** trước khi tự viết: `ArrayDeque`, `ArrayList`, `ArrayBlockingQueue`.
- Biết **benchmark** đúng (warmup, anti DCE) — không tuyên bố "nó chậm" theo cảm tính.
- Tránh anti-pattern: `Stack` class legacy, `remove(0)` trong loop, `LinkedList` as queue, unbounded queue trong hot path.

### Staff cần sâu hơn gì

- Chọn implementation theo **workload thật:** cache locality, allocation rate, GC pressure (TLAB, escape analysis — object có thể scalar-replace không?).
- Thiết kế **bounded queues làm backpressure** xuyên service mesh: queue đầy không phải bug — là *tín hiệu* để shed load có kiểm soát.
- **Amortized analysis khi review code:** hỏi "tổng copy/alloc theo chuỗi n thao tác là bao nhiêu?" thay vì chỉ nhìn 1 call.
- Quyết định **tự viết vs dùng thư viện:** tự viết ring buffer có thể OK (nhỏ, hiểu được); tự viết lock-free queue gần như luôn sai (hãy để JDK/`ConcurrentLinkedQueue`/Disruptor).

### Principal quan tâm chiến lược gì

- Data structure là **ngôn ngữ chung** giữa team: một từ "queue" trong design doc phải nghĩa giống nhau (bounded? durable? priority?).
- **Standardise primitives:** chuẩn hoá `BoundedJobQueue` dùng chung cho payment/retry/ingest thay vì mỗi team tự chọn — giảm bus factor, giảm surprise trong incident.
- **Ảnh hưởng đa-team** khi đổi queue library: operational cost (dependency, oncall runbook), migration risk (rolling deploy, dual-write), training.
- **Build vs buy** cho infra primitives; **capacity planning** dựa trên cost model (mỗi job bao nhiêu byte, queue giữ 1 giờ = bao nhiêu RAM → quyết định capacity limit).

**Câu chuyện quyết định (không phải checklist):** *"Chúng tôi chuẩn hoá `BoundedJobQueue` (interface nhỏ: offer/poll/size/metrics) cho 5 service thay vì mỗi team tự chọn ArrayList, LinkedList, hay custom ring. Khi incident payment năm ngoái root cause là `remove(0)`, một interface chung cho phép fix một lần và code review pattern nhận ra ngay."*

---

## PART 12 – Knowledge Assessment

> **KHÔNG có đáp án trong bài.** Tự chấm bằng cách viết đáp án của riêng bạn rồi đối chiếu với tài liệu/đo lại code.

### A. Câu hỏi hiểu biết (5)

1. Tại sao array random access O(1) còn linked list search O(n)? Giải thích bằng cả address arithmetic lẫn cache.
2. Amortized O(1) của dynamic array hoạt động thế nào? (Miêu tả bằng số cụ thể cho n=16 với doubling.)
3. Stack và Queue khác nhau ở đâu về mặt ADT — cùng implementation (array) được không?
4. Vì sao `java.util.Stack` bị khuyến nghị thay bằng `ArrayDeque`?
5. Circular buffer xử lý full vs empty ra sao? (Hai cách.)

### B. Phân tích tình huống (3)

1. p99 spike do `remove(0)` — phân tích root cause & đề xuất cách đo lường chứng minh (benchmark design).
2. Queue không giới hạn bị OOM lúc traffic spike — đề xuất bounded + backpressure; so sánh reject vs block vs drop.
3. Linked list chậm hơn array dù cùng O(n) tìm kiếm — giải thích bằng cache locality, prefetch, cache line.

### C. Thiết kế hệ thống (2)

1. Thiết kế **job retry queue** cho payment service: bounded? idempotent? priority? Chọn cấu trúc & giải thích trade-off (ArrayDeque vs PriorityQueue vs external broker).
2. Thiết kế **undo/redo + history limit** cho collaborative editor: stack nào, memory cap, concurrency giữa 2 user edit cùng lúc?

### D. Bài tổng hợp (1)

So sánh toàn diện 4 cấu trúc và lập **decision guide** cho team: khi nào chuyển từ array sang queue, từ list sang array, từ unbounded sang bounded — tối đa 1 trang, có ví dụ code thay thế.

---

## PART 13 – Flashcards

| # | Q | A (tự lật khi nhớ chưa chắc) |
|---|---|---|
| 1 | ADT vs implementation? | ADT = tập thao tác + thiết lập (Stack = LIFO push/pop); implementation = array/list/circular… cùng ADT. |
| 2 | Amortized O(1) bằng ngôn ngữ dân dã? | "Thỉnh thoảng trả đắt (copy khi resize), nhưng chia đều theo chuỗi thao tác thì mỗi lần chỉ tốn ~hằng số — như quỹ dự phòng." |
| 3 | Array vs Linked List: 3 khác biệt cốt lõi? | (1) Memory contiguous vs rời rạc; (2) get(i) O(1) vs O(n); (3) insert-middle O(n) shift vs O(1) khi có ref. |
| 4 | Vì sao dequeue đầu ArrayList là O(n)? | `remove(0)` phải `arraycopy` dịch chuyển n-1 phần tử về trái. |
| 5 | Circular queue wrap-around thế nào? | `next = (i+1) % capacity`; phân biệt full/EMPTY bằng size hoặc hy sinh 1 slot. |
| 6 | LIFO vs FIFO ứng dụng? | LIFO: undo, DFS, parse. FIFO: rate limiter, job queue, BFS, ingest. |
| 7 | Trade-off singly vs doubly list? | Doubly: xóa O(1) có ref + duyệt ngược, nhưng +8B/node và ghi nhiều pointer hơn. |
| 8 | Bounded queue đầy → gì? | Policy: backpressure (block), reject (fail-fast), drop (metrics) — hoặc OOM nếu unbounded (sai). |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Cost model:** giá tiền từng thao tác trên phần cứng — không chỉ big-O.
- **Contiguous vs pointer-chasing:** cache locality quyết định "nhanh chậm thật" khi cùng big-O.
- **ADT / implementation:** tách interface khỏi cách cài.
- **Amortized analysis:** tổng chi phí theo chuỗi < 2n (doubling).
- **FIFO / LIFO:** hai thiết lập truy cập của queue/stack.
- **Bounded queue / backpressure:** biến sự cố memory thành chính sách hệ thống.

### Takeaways

1. **Chọn cấu trúc theo pattern truy cập** — không theo thói quen gõ `new ArrayList<>()`.
2. **Stdlib thường đủ** — hiểu cost để dùng đúng (`ArrayDeque` > `Stack`, `poll` > `remove(0)`).
3. **Queue là backbone** của hệ thống phân phối (retry, ingest, rate limit, BFS).
4. **Đo lường trước khi tối ưu** — benchmark đúng (warmup, anti-DCE), số trên máy này chỉ là số mẫu.

### Checklist tự đánh giá

- [ ] Giải thích được O(1) amortized (kể cả khi copy O(n) thỉnh thoảng xảy ra).
- [ ] Chạy được 3 code sample (`FifoBenchmark`, `ArrayResizeDemo`, `stackQueue`) và tự verify output.
- [ ] Hoàn thành Lab 1–3 đạt acceptance criteria.
- [ ] Trả lời được 11 câu assessment (tự chấm, đáp án do bạn viết — không có trong bài).
- [ ] Vẽ được sơ đồ quyết định chọn cấu trúc từ memory.
- [ ] Liên hệ được với bài 02: stack/queue làm công cụ traversal tree/graph (DFS/BFS); linked list = cây thoái hoá 1 nhánh.

### Nguồn tham khảo (dẫn nguồn thật)

- Oracle Java SE Docs — `java.util.ArrayDeque`, `java.util.ArrayList`, `java.util.Stack` (javadoc khuyến nghị dùng `ArrayDeque` thay `Stack`).
- CLRS — *Introduction to Algorithms*, chương về amortized analysis (phân tích tổng chi phí copy geometric series).
- Oracle/OpenJDK — JEP 330 (single-file source launcher); JMH (microbenchmark) khi cần đo nghiêm túc.
- Michael & Scott — *Simple, Fast, and Practical Non-Blocking and Blocking Concurrent Queue Algorithms* (1996) — cơ sở `ConcurrentLinkedQueue`.
- Apache Kafka Documentation — log append-only như nền tảng streaming (liên hệ PART 7).
- V8 Blog / tài liệu V8 — Elements kinds khi mảng chuyển sang holey (PART 4).

---

**Bài tiếp theo:** [lesson_02 — Trees and Graphs: Traversal Algorithms](lesson_02.md) — biến node+pointer hôm nay thành cây, và dùng stack/queue làm engine cho DFS/BFS.
