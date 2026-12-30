# Stage 02 | Java Mastery | Lesson 06: Java Collections Framework Deep Dive

> **Bài trước:** stage-01/lesson_05.html — Memory Management and Pointers
> **Bài sau:** stage-02/lesson_07.html — Concurrency in Java: Threads, Executors, CompletableFuture

---

## PART 1 – Learning Objectives

**Tên bài:** Java Collections Framework Deep Dive — Từ interface đến implementation, từ O(1) đến O(n)
**Module:** Java Mastery (Stage 02)

### Objectives

1. Nắm toàn bộ hierarchy của Collection Framework: Collection vs Map, List vs Set vs Queue vs Deque
2. Hiểu internals của ArrayList (dynamic array), HashMap (bucket + linked list/tree), LinkedList (doubly-linked), TreeMap (red-black tree)
3. Phân biệt fail-fast (ArrayList, HashMap) vs fail-safe (CopyOnWriteArrayList, ConcurrentHashMap) iterator
4. Chọn đúng collection dựa trên access pattern, thread-safety requirement, memory trade-off
5. Implement custom collection (ví dụ: bounded blocking queue) dùng interface chuẩn
6. Tránh antipattern: dùng `Vector`/`Hashtable` (legacy), `HashMap` không synchronize, `ArrayList` trong loop xóa phần tử

### Prerequisites

- Object-oriented programming, generics basics
- Basic understanding of arrays & linked structures từ bài 05 (Memory Management and Pointers)

### Estimated time

90–120 phút

### Liên hệ bài trước / bài sau

- **Bài trước (Memory Management):** cách objects được allocate trên heap → collection elements đều là references, hiểu escape analysis khi pass collection qua methods. Bài 05 giải thích tại sao `Integer` trong `ArrayList<Integer>` là object reference chứ không phải primitive — đây là điểm bắt đầu cho phần autoboxing trong bài này.
- **Bài sau (Concurrency):** ConcurrentHashMap, CopyOnWriteArrayList, synchronized collections — bridge sang thread-safety. Bài này xây nền semantics (fail-fast/fail-safe), bài 07 đi sâu vào happens-before, locks và CompletableFuture.

---

## PART 2 – Problem First

### Một incident production thực tế

> Một e-commerce service xử lý flash-sale. Team dùng `ArrayList<Order>` để track orders đang xử lý. Khi load 50k orders, hệ thống:
>
> 1. **OOM (OutOfMemoryError)** — ArrayList capacity growth 1.5x không kiểm soát
> 2. **ConcurrentModificationException** khi 3 threads cùng add/remove orders
> 3. **Lookup `order.findById()` bằng loop duyệt toàn bộ** — O(n), response time 2s → customer complaint

### Câu hỏi Socratic

- Vì sao `ArrayList` không phù hợp cho cả 3 use case này?
- Collection nào sẽ solve từng problem? Vì sao?
- Bạn sẽ đo cái gì để chứng minh collection mới tốt hơn?

### Phân tích nhanh từng điểm

| Triệu chứng | Root cause (preview) | Collection phù hợp |
|---|---|---|
| OOM | capacity growth không bounded, toàn bộ orders giữ trong memory | bounded queue / disk-backed / windowing |
| ConcurrentModificationException | fail-fast iterator + structural modification từ nhiều thread | ConcurrentHashMap / CopyOnWriteArrayList / synchronized list |
| Lookup 2s | O(n) linear scan thay vì hash-based lookup | HashMap (O(1) average) |

**Kết nối:** Bài này sẽ giải thích bản chất từng collection để bạn tự trả lời, không phải memorize. Sau khi đọc xong Part 4–5, bạn sẽ trace được tại sao từng failure xảy ra ở level source code.

---

## PART 3 – Runnable Code First

### Code Example 1: Khám phá ArrayList growth strategy

```java
// ArrayListDemo.java - chạy: javac ArrayListDemo.java && java --add-opens java.base/java.util=ALL-UNNAMED ArrayListDemo
import java.util.ArrayList;
import java.util.List;

public class ArrayListDemo {
    public static void main(String[] args) {
        List<Integer> list = new ArrayList<>();
        // Quan sát capacity qua reflection — in mỗi lần capacity thay đổi thực sự
        int prevCapacity = -1;
        for (int i = 0; i < 40; i++) {
            list.add(i);
            int capacity = getCapacity(list);
            if (capacity != prevCapacity) {
                System.out.println("Size=" + list.size() + ", Capacity=" + capacity);
                prevCapacity = capacity;
            }
        }
    }

    static int getCapacity(List<?> list) {
        try {
            var field = list.getClass().getDeclaredField("elementData");
            field.setAccessible(true);
            return ((Object[]) field.get(list)).length;
        } catch (Exception e) {
            return -1;
        }
    }
}
```

**Cách chạy:**

```bash
javac ArrayListDemo.java && java --add-opens java.base/java.util=ALL-UNNAMED ArrayListDemo
```

**Expected output (một phần):**

```
Size=1, Capacity=10
Size=11, Capacity=15
Size=16, Capacity=22
Size=23, Capacity=33
Size=34, Capacity=49
...
```

**Giải thích từng bước:**

1. `new ArrayList<>()` khởi tạo `elementData = DEFAULTCAPACITY_EMPTY_ELEMENTDATA` (mảng rỗng), capacity thực sự ghi nhận là 0 hoặc 10 tùy version — phần lớn version JDK 8+ đặt default capacity 10 khi `add()` đầu tiên.
2. Khi `size == capacity`, `ensureCapacityInternal()` được gọi → `grow()` → `Arrays.copyOf(elementData, newCapacity)`.
3. `newCapacity = oldCapacity + (oldCapacity >> 1)` — tức tăng thêm 50% (1.5x). Nếu 1.5x vẫn chưa đủ cho element sắp thêm, dùng minCapacity làm newCapacity.
4. `Arrays.copyOf()` là O(n) — allocate mảng mới + copy reference. Đây là lý do `ArrayList.add()` là O(1) amortized: thao tác hiếm khi phải copy, nhưng khi copy thì tốn O(n).
5. **Cách kiểm tra:** capacity nhảy 10 → 15 → 22 → 33 → 49 → 73... xác nhận tỷ lệ 1.5x.

**Tại sao 1.5x chứ không 2x?** (quan trọng cho interview): 2x giảm tần suất copy (tốt hơn về CPU) nhưng lãng phí trung bình 50% memory; 1.5x cân bằng giữa copy overhead và memory waste. Đây là trade-off cố ý của JDK.

---

### Code Example 2: HashMap internals — bucket collision

```java
// HashMapInternals.java - chạy: javac HashMapInternals.java && java HashMapInternals
import java.util.HashMap;
import java.util.Map;

public class HashMapInternals {
    public static void main(String[] args) {
        Map<String, Integer> map = new HashMap<>();
        // Key có hash collide cố ý: "Aa" và "BB" cùng hash
        map.put("Aa", 1);
        map.put("BB", 2);

        System.out.println("hash(\"Aa\") = " + "Aa".hashCode());
        System.out.println("hash(\"BB\") = " + "BB".hashCode());
        System.out.println("equal? " + ("Aa".hashCode() == "BB".hashCode()));

        // Sau khi put, inspect bucket index với table size mặc định 16
        int n = 16; // default capacity HashMap
        int h1 = "Aa".hashCode();
        int h2 = "BB".hashCode();
        System.out.println("index(Aa) = " + (h1 & (n - 1)));
        System.out.println("index(BB) = " + (h2 & (n - 1)));

        System.out.println("map = " + map);
    }
}
```

**Cách chạy:**

```bash
javac HashMapInternals.java && java HashMapInternals
```

**Expected output:**

```
hash("Aa") = 2112
hash("BB") = 2112
equal? true
index(Aa) = 0
index(BB) = 0
map = {Aa=1, BB=2}
```

**Giải thích từng bước:**

1. `hashCode()` của String tính theo `s[0]*31^(n-1) + ...` — "Aa" và "BB" là cặp collision kinh điển: 65*31+98 = 66*31+97 = 2112.
2. HashMap lưu elements trong `Node<K,V>[] table` — mảng các bucket. Mỗi bucket là linked list (hoặc TreeNode nếu được treeify).
3. Index của key trong table: `(n - 1) & hash` với `n` là capacity (luôn power of 2). Đây là lý do capacity luôn là 2^k: phép AND với `n-1` tương đương modulo `n` nhưng nhanh hơn nhiều so với `%`.
4. Để giảm collision, HashMap áp `spread(h) = h ^ (h >>> 16)` — trộn 16 bit cao xuống 16 bit thấp, vì index chỉ dùng các bit thấp.
5. Hai key cùng index → collision → nối vào cùng bucket dưới dạng singly linked list (Java 8: thêm `next` field). Khi bucket > 8 nodes **và** table capacity ≥ 64 → treeify thành red-black tree (O(log n) thay vì O(n)).
6. **Cách kiểm tra:** cả hai key cùng index 0 → cùng bucket → `map` vẫn lưu đúng 2 entries vì `equals()` phân biệt "Aa" ≠ "BB".

---

### Code Example 3: Fail-fast iterator demonstration

```java
// FailFastDemo.java - chạy: javac FailFastDemo.java && java FailFastDemo
import java.util.*;

public class FailFastDemo {
    public static void main(String[] args) {
        List<String> list = new ArrayList<>(List.of("a", "b", "c", "d"));

        // SAI: ConcurrentModificationException
        try {
            for (String s : list) {
                if (s.equals("b")) list.remove(s); // structural modification
            }
        } catch (ConcurrentModificationException e) {
            System.out.println("Fail-fast caught: " + e.getMessage());
        }

        // ĐÚNG 1: Iterator.remove()
        List<String> list2 = new ArrayList<>(List.of("a", "b", "c", "d"));
        Iterator<String> it = list2.iterator();
        while (it.hasNext()) {
            if (it.next().equals("c")) it.remove();
        }
        System.out.println("After iterator.remove(): " + list2);

        // ĐÚNG 2: removeIf (Java 8+)
        List<String> list3 = new ArrayList<>(List.of("a", "b", "c", "d"));
        list3.removeIf(s -> s.equals("a"));
        System.out.println("After removeIf(): " + list3);
    }
}
```

**Cách chạy:**

```bash
javac FailFastDemo.java && java FailFastDemo
```

**Expected output:**

```
Fail-fast caught: null
After iterator.remove(): [a, b, d]
After removeIf(): [b, c, d]
```

**Giải thích từng bước:**

1. Java Compiler biến `for (String s : list)` thành `Iterator` loop. Mỗi lần `next()`, iterator gọi `checkForComodification()` so sánh `expectedModCount` (snapshot tại lúc tạo iterator) với `modCount` của list.
2. `list.remove(s)` bên trong vòng lặp gọi `modCount++` (structural modification) — iterator phát hiện `modCount != expectedModCount` → ném `ConcurrentModificationException`.
3. **Vì sao tên "fail-fast"?** "Fast" = fail ngay lập tức tại thời điểm detect, thay vì để data inconsistency xảy ra âm thầm rồi crash ở nơi khác khó debug hơn. Đây là **feature**, không phải bug — nó bắt lỗi sớm.
4. `Iterator.remove()` cập nhật cả `modCount` và `expectedModCount` → không exception.
5. `removeIf()` dùng `bulkRemove` — một lần duyệt với logic tương đương, cập nhật modCount đúng cách.
6. **Cách kiểm tra:** chạy, thấy exception → trace source `ArrayList$Itr.checkForComodification()` để xác nhận.

---

### Code Example 4: TreeMap sorted operations

```java
// TreeMapDemo.java - chạy: javac TreeMapDemo.java && java TreeMapDemo
import java.util.*;

public class TreeMapDemo {
    public static void main(String[] args) {
        TreeMap<String, Integer> scores = new TreeMap<>();
        scores.put("Alice", 95);
        scores.put("Bob", 87);
        scores.put("Charlie", 92);

        // Sorted traversal (theo natural ordering của String)
        scores.forEach((k, v) -> System.out.println(k + " = " + v));

        // Range queries - O(log n)
        System.out.println("Submap B..C: " + scores.subMap("B", true, "C", false));
        System.out.println("First key: " + scores.firstKey());
        System.out.println("Last key: " + scores.lastKey());
        System.out.println("Floor of 'Bb': " + scores.floorEntry("Bb").getKey());
        System.out.println("Ceiling of 'Bb': " + scores.ceilingEntry("Bb").getKey());

        // headMap / tailMap
        System.out.println("HeadMap (< C): " + scores.headMap("C"));
    }
}
```

**Cách chạy:**

```bash
javac TreeMapDemo.java && java TreeMapDemo
```

**Expected output:**

```
Alice = 95
Bob = 87
Charlie = 92
Submap B..C: {Bob=87}
First key: Alice
Last key: Charlie
Floor of 'Bb': Bob
Ceiling of 'Bb': Bob
HeadMap (< C): {Alice=95, Bob=87}
```

**Giải thích từng bước:**

1. TreeMap underlying structure là **red-black tree** — self-balancing BST, guarantee O(log n) cho put/get/remove.
2. Ordering xác định bởi `compareTo()` (natural ordering) hoặc `Comparator` truyền vào constructor. **Không** dùng `equals()` — đây là điểm khác biệt quan trọng với HashMap.
3. `subMap`, `headMap`, `tailMap` trả về view O(log n) để find boundary + O(k) để iterate k elements — cực kỳ mạnh cho range query.
4. `floorEntry(key)` = largest key ≤ given key; `ceilingEntry(key)` = smallest key ≥ given key — O(log n).
5. **Null key bị từ chối:** `compareTo()` sẽ gọi method trên key → NPE nếu key null (khác HashMap cho phép null key).
6. **Cách kiểm tra:** output sorted theo alphabet (Alice < Bob < Charlie) xác nhận ordering.

---

## PART 4 – First Principles Explanation

### Bản chất Collections Framework

**Tại sao cần Collections?**
- Arrays cố định size sau khi tạo, chỉ chứa primitive hoặc một type cụ thể, không có operations built-in (search, sort, queue ops).
- Collections = **abstraction layer** trên data structures: generic type-safe (`List<Order>` thay vì raw array), polymorphic (nhận interface `List` ở parameter, truyền `ArrayList`/`LinkedList` tùy context), cung cấp API thống nhất (`add`, `remove`, `contains`, `iterator`).

**Collection vs Map:**

```
Iterable
├── Collection (single-element elements)
│   ├── List, Set, Queue, Deque
└── Map (key-value pairs)  ← KHÔNG extends Iterable
```

- `Collection extends Iterable` → traverse được bằng for-each.
- `Map` **không** extends Iterable → không traverse trực tiếp bằng for-each; phải qua `keySet()`, `entrySet()`, hoặc `values()` (đều là Collection views).

**Lifecycle:** Interface (`List`) → Abstract class (`AbstractList`) → Concrete implementation (`ArrayList`). Abstract classes implement các method phụ trợ (iterator, toString, contains...) để concrete class chỉ override method cốt lõi (`get`, `size`, `add`). Đây là template method pattern.

**Data flow & memory:**
- Elements stored as **references** (objects trên heap) — liên hệ bài 05: `ArrayList<Integer>` lưu reference 4-8 bytes trỏ tới `Integer` object 16 bytes.
- **Boxing/unboxing** overhead với primitives: `list.add(1)` tự động `Integer.valueOf(1)`.
- **Generics erasure:** `List<String>` và `List<Integer>` cùng class `List` lúc runtime → type safety chỉ ở compile-time.

**Memory/Performance trade-off cốt lõi:**

| | ArrayList | LinkedList | HashMap |
|---|---|---|---|
| Memory layout | Contiguous array | Scattered nodes (2 refs + data/node) | Array of buckets + nodes |
| Random access | O(1) cache-friendly | O(n) cache-unfriendly | O(1) average |
| Insert/Remove middle | O(n) shift | O(1) if đã có pointer | O(1) average |
| Cache behavior | Excellent (prefetch) | Poor (pointer chasing) | Good (bucket array) |

**Giả định mặc định của Framework:**
- **Single-threaded** (fail-fast iterators) — multi-thread phải dùng concurrent collections hoặc explicit synchronization.
- **Elements immutable preferred** cho hash-based collections: nếu `hashCode()` thay đổi sau khi put vào HashSet/HashMap → mất track element (không tìm lại được).
- **Comparator/compareTo consistency:** `compareTo() == 0` nên tương thích `equals()` (violation → TreeSet/TreeMap coi 2 keys "equal" dù `equals()` false).

---

## PART 5 – Deep Technical Exploration

### Architecture: Hierarchy đầy đủ

```
Iterable
├── Collection
│   ├── List (ordered, duplicates allowed, index-based)
│   │   ├── ArrayList — dynamic array
│   │   ├── LinkedList — doubly-linked (implements Deque too)
│   │   └── Vector — legacy, synchronized (tránh dùng)
│   ├── Set (no duplicates)
│   │   ├── HashSet — HashMap wrapper (null allowed)
│   │   ├── LinkedHashSet — insertion order preserved
│   │   └── TreeSet — Red-Black tree (sorted, null NOT allowed)
│   └── Queue / Deque
│       ├── PriorityQueue — binary min-heap (array-based)
│       ├── ArrayDeque — circular array (null NOT allowed)
│       ├── LinkedList (as Queue/Deque)
│       └── BlockingQueue variants (concurrent, bài 07)
└── Map (key-value, NOT Iterable)
    ├── HashMap — bucket + linked list/tree
    ├── LinkedHashMap — insertion/access order (LRU support)
    ├── TreeMap — Red-Black tree sorted keys
    ├── ConcurrentHashMap — thread-safe (bài 07)
    ├── WeakHashMap — weak keys (GC-aware)
    └── Hashtable — legacy, synchronized (tránh dùng)
```

### Algorithms & Data Structures chi tiết

**1. HashMap — hash function & collision resolution**

```
put(K key, V value):
  1. hash = spread(key.hashCode())        // h ^ (h >>> 16)
  2. index = (n - 1) & hash               // n = table.length (power of 2)
  3. if table empty → resize (16 default)
  4. if table[index] == null → create Node
  5. else traverse bucket:
       - if key equals existing → replace value
       - if end of list → append Node; if list length > 8 AND n >= 64 → treeify
  6. size++ ; if size > threshold (= n * 0.75) → resize (double n)
```

- **Load factor 0.75:** cân bằng — quá thấp (0.5) waste memory +频繁 resize; quá cao (1.0) tăng collision chain length → worst-case O(n).
- **Treeify threshold = 8:** bucket > 8 nodes → TreeNode (red-black tree). Nếu table < 64, resize thay vì treeify (tránh treeify trên table nhỏ vì resize rẻ hơn).
- **Resize:** tạo mảng 2x, rehash mọi entries. O(n) nhưng amortized O(1) vì xảy ra cách quãng.

**2. TreeMap — Red-Black tree**

- Self-balancing BST: guarantee height ≤ 2 log(n+1) → mọi operation O(log n).
- Operations: `put` (insert + rotate để balance), `get` (binary search-like), `remove` (complex: replace + rebalance).
- Ordering qua `compareTo()`/`Comparator` — KHÔNG dùng `equals()`.

**3. PriorityQueue — Binary heap**

- Array-based min-heap: `parent(i) = i/2`, `left(i) = 2i`, `right(i) = 2i+1`.
- `offer()` = siftUp O(log n); `poll()` = swap root with last + siftDown O(log n); `peek()` = O(1).
- **Không guarantee order** giữa elements cùng priority (không stable).
- **Không support random access** (`get(i)` không có — chỉ `toArray()`).

**4. ArrayDeque — Circular buffer**

- Mảng cố định + 2 pointers `head`, `tail`. Wrap-around khi hết capacity (modulo).
- Push/pop ở cả 2 đầu O(1). **Không implement `add(index, e)`** — không random access.
- Thường nhanh hơn LinkedList làm Stack/Queue: contiguous memory, không allocate node object.

**5. LinkedList — Doubly-linked list**

- Mỗi node: `{ E item; Node<E> next; Node<E> prev; }` — 3 fields + header.
- `get(i)`: duyệt từ đầu hoặc đuôi (dựa trên `i < size/2`) → O(n).
- `add(i, e)` / `remove(i)`: nếu đã có node pointer → O(1); tìm node → O(n).
- Implement cả `List` lẫn `Deque` — nhưng **không** optimize cho cả hai (trade-off).

### Concurrency (preview — chi tiết bài 07)

**Fail-fast (ArrayList, HashMap, TreeSet...):**

```
modCount++ on structural change (add/remove/clear)
iterator: expectedModCount = modCount (lúc tạo)
next(): if (modCount != expectedModCount) throw ConcurrentModificationException
```

- **"Fail-fast" = fail ngay khi detect** thay vì để corruption xảy ra.
- **Yếu điểm:** chỉ best-effort — nếu modification xảy ra trong thread khác mà happen-before không guarantee, có thể không detect ngay (vì không synchronize).

**Fail-safe (CopyOnWriteArrayList, ConcurrentHashMap):**

- **CopyOnWriteArrayList:** iterator iterate trên **snapshot array** copy lúc iterator tạo. Không exception, nhưng có thể **miss updates** sau snapshot (weakly consistent).
- **ConcurrentHashMap (Java 8):** iterator là **weakly consistent** — traverse được, reflect state tại từng thời điểm, không throw CME, có thể hoặc không reflect updates concurrent.

**Synchronized wrappers:** `Collections.synchronizedList()` — lock toàn bộ collection bằng mutex, bottleneck khi read nhiều (mọi read đều phải lock).

### Failure Handling

1. **HashMap infinite loop (pre-Java 8):** Multi-thread resize tạo circular linked list → `get()` loop vô hạn → CPU 100%. **Java 8 fix:** treeify + avoid circular via tree structure.
2. **StackOverflowError:** recursive traverse nested collections (depth 10k+). Fix: iterative với explicit stack/queue.
3. **Memory leak:** static collections không clear, listener lists không remove, cache không eviction → OOM dần.
4. **NPE:** `TreeMap.get(null)`, `TreeSet.contains(null)`, `Objects.requireNonNull` trong `List.of()` (Java 9+ — null bị reject).
5. **Autoboxing overhead:** `List<Integer>` 1M elements → 1M Integer objects → GC pressure. Fix: primitive collections (Eclipse Collections, HPPC) hoặc `int[]`.

### Scalability

- **ArrayList:** không thread-safe; resize O(n) copy — trong multi-thread phải wrap `synchronizedList` (bottleneck) hoặc dùng CopyOnWriteArrayList.
- **ConcurrentHashMap:** striped locking (Java 7) / per-bin synchronized (Java 8+) → O(1) concurrent operations với contention thấp.
- **Parallel streams + collections:** `collect(Collectors.toList())` an toàn (mỗi thread list riêng rồi merge); mutation trực tiếp trên shared collection → race condition.
- **Memory bound:** mọi collection đều giữ elements in heap — dataset lớn hơn heap → OOM. Cần external storage / streaming / windowing.

---

## PART 6 – Visual Explanation

### Mermaid Diagram 1: Collection Hierarchy

```mermaid
classDiagram
    Iterable <|-- Collection
    Collection <|-- List
    Collection <|-- Set
    Collection <|-- Queue
    Collection <|-- Deque
    List <|-- ArrayList
    List <|-- LinkedList
    List <|-- Vector
    Set <|-- HashSet
    Set <|-- LinkedHashSet
    Set <|-- TreeSet
    Queue <|-- PriorityQueue
    Queue <|-- ArrayDeque
    Deque <|-- ArrayDeque
    Deque <|-- LinkedList
    Map <|-- HashMap
    Map <|-- LinkedHashMap
    Map <|-- TreeMap
    Map <|-- ConcurrentHashMap
    Map <|-- Hashtable

    class ArrayList {
        +Object[] elementData
        +int size
        +add() O(1) amortized
        +get() O(1)
        +remove() O(n)
    }

    class HashMap {
        +Node[] table
        +int threshold
        +put() O(1) avg
        +get() O(1) avg
        +resize() O(n)
    }

    class LinkedList {
        +Node~E~ first
        +Node~E~ last
        +get() O(n)
        +addFirst() O(1)
    }
```

**Giải thích chi tiết:**
- `Iterable` là gốc → mọi Collection traverse được bằng for-each.
- `List` = ordered + duplicates + index. `Set` = no duplicates. `Queue` = FIFO (hoặc priority). `Deque` = double-ended queue (stack + queue).
- `Map` đứng riêng — không phải Collection vì semantics key-value khác hoàn toàn (không có `add(E)` mà có `put(K,V)`).
- `LinkedList` implements cả `List` và `Deque` — linh hoạt nhưng không optimize cho cả hai.
- `ArrayDeque` implements `Deque` — recommended thay `LinkedList`/`Stack` cho stack/queue ops.

### Mermaid Diagram 2: HashMap Bucket & Collision Resolution

```mermaid
graph LR
    A[Key "Aa" hash=2112] --> H[spread: h ^ h>>>16]
    B[Key "BB" hash=2112] --> H
    H --> IDX["index = (16-1) & hash = 0"]
    IDX --> Bucket[Table[0]]
    Bucket --> Node1["Node: Aa → 1"]
    Node1 --> Node2["Node: BB → 2"]

    style Bucket fill:#f9f,stroke:#333
    style Node1 fill:#bbf,stroke:#333
    style Node2 fill:#bbf,stroke:#333
```

**Giải thích chi tiết:**
1. Hai keys "Aa" và "BB" có cùng `hashCode()` = 2112 (collision kinh điển của String hash).
2. `spread(h) = h ^ (h >>> 16)` — trộn bit cao xuống thấp (vì index chỉ dùng bit thấp của n-1 & hash).
3. Index = `(16-1) & 2112 = 15 & 2112 = 0` → cùng bucket Table[0].
4. Bucket là linked list: `Node(Aa, next=Node(BB, next=null))`.
5. Nếu thêm tiếp và vượt 8 nodes + capacity ≥ 64 → chuyển thành TreeNode (red-black tree) → lookup từ O(n) xuống O(log n).
6. `get("BB")`: hash → index 0 → traverse bucket → so `equals()` → tìm thấy.

### Mermaid Diagram 3: ArrayList Dynamic Array Growth

```mermaid
graph TD
    A[Initial: capacity=0/10, size=0] --> B[Add element 1..10]
    B --> C[Add 11th → size==capacity → ensureCapacity]
    C --> D["Arrays.copyOf: 10 → 15 (1.5x)"]
    D --> E[Copy 10 refs O n)
    E --> F[Place element at index 10]
    F --> G[Size=11, capacity=15]
    G --> H[Add đến 16 → grow 15→22]
    H --> I[Amortized O 1 per add]
```

**Giải thích chi tiết:**
1. `add(e)` kiểm tra `size == capacity`?
2. Nếu chưa → append vào `elementData[size++]` — O(1), không copy.
3. Nếu bằng → `grow()`: `Arrays.copyOf(oldData, oldCapacity + oldCapacity/2)` — allocate mảng mới + copy O(n).
4. Growth 1.5x: amortized O(1) vì tổng copy từ 1 đến n elements = n + n/1.5 + n/1.5² + ... ≤ 3n → O(n) tổng → O(1) mỗi add.
5. **Trade-off 1.5x vs 2x:** 2x ít copy hơn nhưng memory waste trung bình cao hơn. 1.5x là sweet spot JDK chọn.

### Mermaid Diagram 4: Fail-fast vs Fail-safe Iterator

```mermaid
graph TD
    subgraph Fail-fast [Fail-fast: ArrayList, HashMap]
        A[Iterator created: expectedModCount = modCount] --> B[Call next]
        B --> C{modCount == expectedModCount?}
        C -->|Yes| D[Return next element]
        C -->|No| E[Throw ConcurrentModificationException]
        D --> B
        F[Structural modification: modCount++] --> C
    end

    subgraph Fail-safe [Fail-safe: CopyOnWriteArrayList, CHM]
        G[Iterator created: snapshot = array.clone] --> H[Iterate on snapshot]
        H --> I[Next element from snapshot]
        I --> H
        J[Concurrent modification] --> K[New array / bin update]
        K -.->|iterator vẫn trên snapshot| H
    end
```

**Giải thích chi tiết:**
- **Fail-fast:** chủ động phát hiện modification → throw sớm. Đây là **feature** — bắt bug sớm thay vì silent corruption. Best-effort (không guarantee 100% detect với multi-thread không synchronize).
- **Fail-safe:** iterate trên snapshot → không bao giờ throw, nhưng có thể **miss concurrent updates** (weakly consistent). Phù hợp read-heavy, write-rare.
- **ConcurrentHashMap:** weakly consistent iterator — reflect state tại từng thời điểm, không throw, có thể thấy hoặc không thấy concurrent update tùy timing.

---

## PART 7 – Real-World Engineering

### Production Scenario: E-commerce Order Processing System (flash-sale, 10k orders/second peak)

#### Problem 1: Order queue với priority (VIP xử lý trước)

```java
// Priority order queue: high priority first
PriorityQueue<Order> queue = new PriorityQueue<>(
    Comparator.comparing(Order::getPriority).reversed() // max-heap theo priority
);

queue.offer(new Order("ORD-1", Priority.HIGH));
queue.offer(new Order("ORD-2", Priority.NORMAL));
Order next = queue.poll(); // luôn lấy HIGH trước, O(log n) insert/extract
```

**Giải thích:** Binary heap guarantee `poll()` luôn trả về element có priority cao nhất — O(log n) thay vì sort toàn bộ O(n log n) mỗi lần lấy. Phù hợp job scheduler, order processing.

#### Problem 2: Session cache với LRU eviction

```java
import java.util.LinkedHashMap;
import java.util.Map;

public class LRUCache<K, V> extends LinkedHashMap<K, V> {
    private final int maxCapacity;

    public LRUCache(int capacity) {
        super(capacity, 0.75f, true); // accessOrder = true
        this.maxCapacity = capacity;
    }

    @Override
    protected boolean removeEldestEntry(Map.Entry<K, V> eldest) {
        return size() > maxCapacity; // auto-evict LRU khi vượt capacity
    }
}

// Usage
LRUCache<String, Session> cache = new LRUCache<>(10_000);
cache.put("user-1", session1);
cache.get("user-1"); // đánh dấu recently used
// khi size > 10_000 → eldest (ít dùng nhất) tự bị remove
```

**Giải thích:** `LinkedHashMap` với `accessOrder=true` maintain doubly-linked list theo access order. `removeEldestEntry()` hook — override để auto-evict. Đây là O(1) get/put + automatic LRU — rất phổ biến cho session cache.

#### Problem 3: Concurrent inventory tracking

```java
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

public class InventoryTracker {
    // Thay vì synchronized HashMap (lock toàn bộ)
    private final ConcurrentHashMap<String, AtomicInteger> stock = new ConcurrentHashMap<>();

    public void decrement(String productId, int qty) {
        stock.computeIfAbsent(productId, k -> new AtomicInteger(0))
             .addAndGet(-qty); // atomic, không lock toàn bộ map
    }

    public int getStock(String productId) {
        AtomicInteger s = stock.get(productId);
        return s == null ? 0 : s.get();
    }
}
```

**Giải thích:** `ConcurrentHashMap` + `AtomicInteger` = lock-free (CAS-based) counter per product. So với `synchronizedMap` — không bottleneck khi nhiều threads update **khác nhau** cùng lúc (per-bin locking / CAS).

#### Problem 4: Batch processing với immutable snapshot (listener list)

```java
import java.util.concurrent.CopyOnWriteArrayList;

public class EventBus {
    // Read-heavy (broadcast event), write-rare (subscribe/unsubscribe)
    private final CopyOnWriteArrayList<EventListener> listeners = new CopyOnWriteArrayList<>();

    public void subscribe(EventListener l) { listeners.add(l); }   // O(n) copy
    public void unsubscribe(EventListener l) { listeners.remove(l); }

    public void publish(Event e) {
        for (EventListener l : listeners) {  // iterate snapshot, KHÔNG exception
            l.onEvent(e);
        }
    }
}
```

**Giải thích:** Khi publish (read nhiều), iterate trên snapshot — không sợ thread khác subscribe/unsubscribe concurrently → không ConcurrentModificationException. Cost: mỗi subscribe/unsubscribe tạo full array copy O(n) — chấp nhận được vì write rất hiếm.

---

## PART 8 – Failure Scenarios

### 1. ConcurrentModificationException (phổ biến nhất)

```java
// LỖI: Duyệt và xóa cùng lúc bằng for-each
List<String> list = new ArrayList<>(List.of("temp-1", "keep", "temp-2"));
for (String item : list) {
    if (item.startsWith("temp")) list.remove(item); // CRASH: CME
}

// FIX 1: Iterator.remove() — chính xác, O(1) per removal
Iterator<String> it = list.iterator();
while (it.hasNext()) {
    if (it.next().startsWith("temp")) it.remove();
}

// FIX 2: removeIf (Java 8+) — cleanest cho bulk filter
list.removeIf(item -> item.startsWith("temp"));

// FIX 3: CopyOnWriteArrayList nếu read nhiều, write rất hiếm
// FIX 4: reverse iteration nếu chắc chắn remove theo index
for (int i = list.size() - 1; i >= 0; i--) {
    if (list.get(i).startsWith("temp")) list.remove(i);
}
```

**Detection:** exception stack trace trỏ `ArrayList$Itr.next()` → `checkForComodification()`.
**Root cause:** `modCount` mismatch giữa iterator snapshot và list state.

### 2. HashMap Infinite Loop (pre-Java 8)

- **Root cause:** Multi-thread `put()` cùng lúc khi resize → linked list tạo cycle → `get()` loop vô hạn → CPU 100%.
- **Detection:** Thread dump thấy thread kẹt trong `HashMap.get`/`HashMap.put` với CPU cao.
- **Fix:** Dùng `ConcurrentHashMap`; upgrade Java 8+ (treeify + no cycle trong resize).
- **Lesson:** HashMap **không** thread-safe — đã được document rõ, nhưng nhiều code legacy vẫn dùng sai.

### 3. NullPointerException với TreeMap/TreeSet null key

```java
// HashMap: cho phép null key
Map<String, String> hm = new HashMap<>();
hm.put(null, "value");  // OK
hm.get(null);           // "value"

// TreeMap: NPE với null key (compareTo gọi method trên null)
TreeMap<String, String> tm = new TreeMap<>();
tm.put(null, "value");  // NullPointerException
// vì String.compareTo(null) → NPE

// TreeSet: tương tự, null bị reject
// HashSet: cho phép null; LinkedHashSet: cho phép null
```

**Root cause:** `TreeMap` dùng `compare()` — natural ordering của String gọi `this.compareTo(other)` → nếu `this == null` → NPE. `HashMap` dùng `equals()`/`hashCode()` — String.hashCode() xử lý được null (null key特殊 case: hash = 0).

### 4. Memory Leak: Static Collections

```java
// LỖI: Không bao giờ clear, grows unbounded
public class AppCache {
    private static final List<CacheEntry> cache = new ArrayList<>();
    // Mỗi request thêm entry → OOM sau vài giờ

    public static void access(String key) {
        cache.add(new CacheEntry(key, loadData(key))); // never removed!
    }
}

// FIX 1: Bounded size + eviction
private static final Map<String, CacheEntry> cache =
    Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, false) {
        @Override
        protected boolean removeEldestEntry(Map.Entry eldest) {
            return size() > 10_000;
        }
    });

// FIX 2: WeakHashMap cho auto-GC khi key không còn reference
private static final Map<Key, Value> weakCache = new WeakHashMap<>();

// FIX 3: TTL-based (Caffeine, Guava Cache) — production standard
```

**Detection:** heap dump → `ArrayList`/`HashMap` size khổng lồ, dominated bởi static field. Dùng Eclipse MAT / VisualVM GC roots.

### 5. Autoboxing Overhead

```java
// LỖI: 1M Integer objects thay vì primitive int
List<Integer> list = new ArrayList<>();
for (int i = 0; i < 1_000_000; i++) {
    list.add(i); // boxing mỗi lần: Integer.valueOf(i)
}
// Memory: 1M × (16 bytes header + 4 bytes value + padding) ≈ 24MB+ cho Integer objects
// GC pressure lớn: mỗi Integer là 1 object cần GC

// FIX 1: primitive array
int[] arr = new int[1_000_000]; // 4MB contiguous, no GC pressure

// FIX 2: primitive collections (Eclipse Collections, HPPC, fastutil)
IntList list2 = IntLists.mutable.empty(); // không boxing

// FIX 3: nếu dùng Map<Integer, ...> nhiều → Int2ObjectOpenHashMap (fastutil)
```

**Chi phí:** `Integer` = 16 bytes (header) + 4 bytes (value) + 4 bytes padding = 24 bytes, vs `int` = 4 bytes → **6x memory overhead** + GC cost cho mỗi object.

### 6. StackOverflowError: Recursive Collection Traversal

```java
// LỖI: Recursive tree traversal với depth lớn
class TreeNode {
    String name;
    List<TreeNode> children = new ArrayList<>();
}

void printTree(TreeNode node) {
    if (node == null) return;
    System.out.println(node.name);
    for (TreeNode child : node.children) {
        printTree(child); // depth 10k+ → StackOverflowError
    }
}

// FIX: Explicit stack iteration (heap-based, không stack overflow)
void printTreeIterative(TreeNode root) {
    Deque<TreeNode> stack = new ArrayDeque<>();
    stack.push(root);
    while (!stack.isEmpty()) {
        TreeNode node = stack.pop();
        System.out.println(node.name);
        // push children (reverse để in đúng thứ tự nếu cần)
        for (int i = node.children.size() - 1; i >= 0; i--) {
            stack.push(node.children.get(i));
        }
    }
}
```

**Root cause:** Mỗi recursive call consume ~1 JVM stack frame (~1KB). Depth 10k → ~10MB → vượt default stack size (512KB-1MB).
**Detection:** `StackOverflowError` stack trace.
**Fix:** Iterative với explicit `ArrayDeque` as stack/queue.

### 7. Sorted Set/Map với compareTo inconsistent với equals

```java
// BUG: 2 keys "equal" theo compareTo nhưng KHÁC theo equals
TreeSet<String> ts = new TreeSet<>(String.CASE_INSENSITIVE_ORDER);
ts.add("Java");
ts.add("JAVA"); // compareTo == 0 → bị coi là duplicate → KHÔNG add!

System.out.println(ts.size()); // 1, không phải 2!
// "Java" và "JAVA" equals() == false nhưng compareTo(CASE_INSENSITIVE) == 0

// FIX: Dùng comparator consistent với equals, hoặc dùng HashSet thay TreeSet
```

**Root cause:** TreeSet/TreeMap dùng `compareTo()` (hoặc Comparator) để determine uniqueness/order, không dùng `equals()`. Violation của `Comparable` contract: `sgn(compareTo(x,y)) == -sgn(compareTo(y,x))` và `compareTo == 0` nên tương thích `equals()`.

---

## PART 9 – Engineering Trade-offs

### Trade-off Table: List Implementations

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|----------|------------|---------------|------------|-------------|------------------|-------------|
| **ArrayList** | O(1) random access, cache-friendly, memory efficient (chỉ reference array) | O(n) insert/remove middle (shift), not thread-safe | Low | Read: O(1), Write: O(1) amortized | Low | **Default choice**, random access heavy, append-heavy |
| **LinkedList** | O(1) insert/remove at known node pointer, implements Deque | O(n) random access, high memory overhead (2 refs + prev/next per node), cache-unfriendly | Medium | Access: O(n), Insert: O(1) if pointer known | Medium | Queue/Deque, frequent insert/remove at head/tail **và** không cần random access |
| **CopyOnWriteArrayList** | Thread-safe, no ConcurrentModificationException, iterator never fails (snapshot) | O(n) copy on write, memory spike, stale reads possible | Medium | Read: O(1), Write: O(n) | High (memory) | **Read-heavy, rare write** (listener list, config, feature flags) |
| **Vector** | Thread-safe (synchronized method), legacy compatibility | Synchronized toàn bộ method → lock contention, slow, obsolete | Low | Same as ArrayList but slower (lock overhead) | High (lock contention) | **Legacy only — avoid in new code** |

### Trade-off Table: Map Implementations

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|----------|------------|---------------|------------|-------------|------------------|-------------|
| **HashMap** | O(1) avg lookup/insert, allows null key/value, simplest | Not thread-safe, no ordering, resize O(n) spike, fail-fast iterator | Low | O(1) avg, O(n) worst (rare, treeify helps) | Low | **General purpose, single-threaded**, unordered OK |
| **LinkedHashMap** | Insertion/access order preserved, LRU support qua removeEldestEntry | Extra memory for linked list (prev/next per entry), slight overhead | Medium | O(1) same as HashMap (chậm hơn 1 chút) | Medium | LRU cache, ordered iteration,需要 insertion/access order |
| **TreeMap** | Sorted keys, O(log n) range queries (subMap, headMap, tailMap) | O(log n) lookup (vs O(1)), higher memory (tree nodes), no null key | High | O(log n) all ops | Medium | **Sorted data, range queries**, priority ordering |
| **ConcurrentHashMap** | Thread-safe, high concurrency (per-bin lock/CAS), no full synchronization, weakly consistent iterator | More memory, complex iteration semantics (weakly consistent), no null key/value | High | O(1) concurrent, scalable | Medium-High | **Multi-threaded cache, concurrent counters**, shared state |
| **Hashtable** | Thread-safe, legacy | Synchronized toàn bộ method → single lock bottleneck, slow, obsolete, no null key | Low | O(1) but lock contention serializes | High | **Legacy only — avoid** |

### Decision Flowchart

```
Cần thread-safe?
├─ Yes →
│    Write nhiều (update liên tục)?
│    ├─ Yes → ConcurrentHashMap (key-value) / synchronizedList (nếu phải dùng List)
│    └─ No, read nhiều write rất hiếm →
│         List? → CopyOnWriteArrayList
│         Map?  → ConcurrentHashMap (vẫn OK, hoặc synchronized wrapper nếu thực sự ít write)
└─ No →
     Cần sorted / range query?
     ├─ Yes → TreeMap / TreeSet
     └─ No →
          Cần insertion/access order (LRU, insertion-order iteration)?
          ├─ Yes → LinkedHashMap / LinkedHashSet
          └─ No →
               Collection type?
               ├─ Random access / append → ArrayList
               ├─ Queue / Stack → ArrayDeque
               ├─ Priority ordering → PriorityQueue
               ├─ Deduplication → HashSet
               └─ Key-value → HashMap (DEFAULT)
```

**Nguyên tắc vàng:** "Default to ArrayList + HashMap unless you need something else, và **benchmark trước khi optimize**."

---

## PART 10 – Hands-on Labs

### Lab 1: Collection Performance Analysis & Optimization

**Problem statement:** Benchmark và tối ưu hóa một batch-processing service đang dùng sai collections.

**Context:** Legacy code xử lý 1M log entries:

```java
// Current: SLOW - O(n²) vì errors.contains() là O(n) mỗi lần gọi
List<String> logs = new ArrayList<>();
for (int i = 0; i < 1_000_000; i++) {
    logs.add("log-" + i + (i % 10 == 0 ? " ERROR" : " INFO"));
}

List<String> errors = new ArrayList<>();
for (String log : logs) {
    if (log.contains("ERROR") && !errors.contains(log)) { // O(n²)!
        errors.add(log);
    }
}
```

**Requirements:**
1. Identify performance bottlenecks (O(n²) `contains` trên ArrayList)
2. Optimize: dùng `HashSet` cho O(1) lookup, `Stream API` cho cleaner code
3. Benchmark before/after dùng `JMH` hoặc `System.nanoTime()`
4. Phân tích memory: dùng `jmap`/`VisualVM` để thấy allocation difference

**Tasks:**
1. Viết benchmark harness chạy 10 iterations, lấy median
2. Implement 3 versions:
   - **V1 (original):** `ArrayList.contains()` — O(n²)
   - **V2 (HashSet-optimized):** `HashSet` để track seen errors — O(n)
   - **V3 (parallel stream):** `parallelStream()` + `Collectors.toSet()`
3. So sánh: execution time, GC count (via `GarbageCollectorMXBean`), memory footprint
4. Viết technical note giải thích trade-off (memory vs speed)

**Sample optimized version (V2):**

```java
import java.util.*;

public class LogDedupOptimized {
    public static List<String> dedupErrors(List<String> logs) {
        Set<String> seen = new HashSet<>();
        List<String> errors = new ArrayList<>();
        for (String log : logs) {
            if (log.contains("ERROR") && seen.add(log)) { // HashSet.add returns true if NEW
                errors.add(log);
            }
        }
        return errors;
    }

    // V3: parallel stream
    public static Set<String> dedupErrorsParallel(List<String> logs) {
        return logs.parallelStream()
                   .filter(l -> l.contains("ERROR"))
                   .collect(java.util.stream.Collectors.toSet());
    }

    public static void main(String[] args) {
        List<String> logs = new ArrayList<>();
        for (int i = 0; i < 1_000_000; i++) {
            logs.add("log-" + i + (i % 10 == 0 ? " ERROR" : " INFO"));
        }

        // Warm-up
        for (int i = 0; i < 3; i++) { dedupErrors(logs); dedupErrorsParallel(logs); }

        // Benchmark V1 vs V2 vs V3
        long t1 = System.nanoTime();
        List<String> v1 = dedupErrorsV1(logs); // original O(n²) — implement if needed
        long timeV1 = System.nanoTime() - t1;

        long t2 = System.nanoTime();
        List<String> v2 = dedupErrors(logs);
        long timeV2 = System.nanoTime() - t2;

        long t3 = System.nanoTime();
        Set<String> v3 = dedupErrorsParallel(logs);
        long timeV3 = System.nanoTime() - t3;

        System.out.printf("V1 (ArrayList.contains): %.2f ms, size=%d%n", timeV1 / 1e6, v1.size());
        System.out.printf("V2 (HashSet):            %.2f ms, size=%d%n", timeV2 / 1e6, v2.size());
        System.out.printf("V3 (parallel stream):    %.2f ms, size=%d%n", timeV3 / 1e6, v3.size());
    }

    static List<String> dedupErrorsV1(List<String> logs) {
        List<String> errors = new ArrayList<>();
        for (String log : logs) {
            if (log.contains("ERROR") && !errors.contains(log)) {
                errors.add(log);
            }
        }
        return errors;
    }
}
```

**Test cases:**
- 1M entries, 10% errors → verify correct unique error count (tất cả error logs đều unique theo index → size = 100k)
- Warm-up runs excluded from measurement
- Statistical significance: chạy 10 iterations, lấy median (không lấy 1 run duy nhất)

**Expected behavior:**
- V1: O(n²) → rất chậm (có thể 10+ giây với 1M entries)
- V2: O(n) → < 100ms, nhanh hơn V1 > 10x
- V3: O(n) parallel → nhanh hơn V2 nếu core nhiều, nhưng overhead stream/collect có thể khiến chậm hơn V2 với data nhỏ

**Acceptance criteria:**
- Optimized version (V2) > 10x faster so với V1
- Documented benchmark methodology (warm-up, median, không benchmark cold JVM)
- Trade-off analysis: khi nào parallel stream wins (data lớn, core nhiều, CPU-bound) / loses (data nhỏ, thread contention, allocation-heavy)

**Extension:** So sánh với Eclipse Collections primitive collections (`IntList`) cho integer-heavy workload; dùng JMH (`@Benchmark` annotation) thay vì `System.nanoTime()` cho production-grade benchmark.

---



### Lab 2: Build an LRU Cache with O(1) Operations

**Problem statement:** Implement `LRUCache<K, V>` với `get()` và `put()` O(1), capacity-based eviction.

**Requirements:**
- `get(key)`: O(1), đánh dấu key as recently used
- `put(key, value)`: O(1), thêm mới hoặc update, evict LRU khi vượt capacity
- Thread-safe với `ReadWriteLock` (multiple readers, exclusive writer)
- **Không dùng `LinkedHashMap` trực tiếp** — tự implement doubly-linked list + HashMap

**Starter code:**

```java
// LRUCache.java
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.locks.ReadWriteLock;
import java.util.concurrent.locks.ReentrantReadWriteLock;

public class LRUCache<K, V> {
    private static class Node<K, V> {
        K key; V value;
        Node<K, V> prev, next;
        Node(K key, V value) { this.key = key; this.value = value; }
    }

    private final int capacity;
    private final Map<K, Node<K, V>> map = new HashMap<>();
    private final Node<K, V> head, tail; // sentinel nodes (dummy head/tail)
    private final ReadWriteLock lock = new ReentrantReadWriteLock();
    private int hits = 0, misses = 0; // cho metrics extension

    public LRUCache(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException();
        this.capacity = capacity;
        head = new Node<>(null, null);
        tail = new Node<>(null, null);
        head.next = tail;
        tail.prev = head;
    }

    public V get(K key) {
        lock.readLock().lock();
        try {
            Node<K, V> node = map.get(key);
            if (node == null) { misses++; return null; }
            hits++;
            moveToHead(node); // cần write lock! → see note below
            return node.value;
        } finally {
            lock.readLock().unlock();
        }
    }

    // NOTE: moveToHead modify list → phải upgrade sang write lock.
    // Implement get() lại bằng write lock, hoặc dùng pattern:
    // read lock để lookup, nếu hit → release read, acquire write để moveToHead.

    // TODO Task 1: implement put(), moveToHead(), removeNode(), addNode()
    public void put(K key, V value) {
        lock.writeLock().lock();
        try {
            Node<K, V> node = map.get(key);
            if (node != null) {
                node.value = value;
                moveToHead(node);
                return;
            }
            node = new Node<>(key, value);
            map.put(key, node);
            addNode(node);
            if (map.size() > capacity) {
                Node<K, V> lru = tail.prev;
                removeNode(lru);
                map.remove(lru.key);
            }
        } finally {
            lock.writeLock().unlock();
        }
    }

    private void moveToHead(Node<K, V> node) {
        removeNode(node);
        addNode(node);
    }

    private void addNode(Node<K, V> node) {
        node.prev = head;
        node.next = head.next;
        head.next.prev = node;
        head.next = node;
    }

    private void removeNode(Node<K, V> node) {
        node.prev.next = node.next;
        node.next.prev = node.prev;
    }

    public int size() { lock.readLock().lock(); try { return map.size(); } finally { lock.readLock().unlock(); } }
}
```

**Tasks:**
1. Hoàn thành `put()`, `moveToHead()`, `removeNode()`, `addNode()` (sample code above — hiểu và fix issue về read/write lock upgrade trong `get()`)
2. Viết JUnit test: eviction đúng LRU order
3. Benchmark: so sánh với `LinkedHashMap(accessOrder=true)`

**Test cases:**
- capacity=2: `put(A)`, `put(B)`, `get(A)`, `put(C)` → B evicted (LRU)
- `get()` sau `put()` → không evict (được đánh dấu recently used)
- Update existing key (`put(A, newValue)`) → không tăng size, value updated
- `get()` missing key → null, không modify structure

**Expected behavior:**
- `get()`/`put()` O(1) average: HashMap lookup + doubly-linked list pointer update O(1)
- Khi vượt capacity → remove tail.prev (least recently used)
- Sentinel head/tail tránh null check special case

**Acceptance criteria:**
- Correct LRU order verified bằng test (sequence of puts/gets → expected evictions)
- Concurrency test: 4 threads read + 2 threads write, no exceptions (dùng ReadWriteLock)
- Benchmark result within 2x của LinkedHashMap (acceptable overhead từ manual implementation + lock)

**Extension:** Thêm `hitRate()` metrics (hits / (hits + misses)), `TTL` support per entry (expire sau X ms).

---



### Lab 3: Implement a Thread-safe Bounded Blocking Queue

**Problem statement:** Xây dựng `BoundedBlockingQueue<T>` cho producer-consumer pattern, capacity cố định, thread-safe.

**Requirements:**
- Implement subset của `BlockingQueue<T>`: `put`, `take`, `offer`, `poll`, `size`, `isEmpty`
- Capacity fixed, `put()` block khi full, `take()` block khi empty
- Thread-safe dùng `ReentrantLock` + `Condition` (**không** dùng `synchronized`)
- Không busy-wait (dùng `await()` thay vì spin)
- FIFO ordering

**Starter code:**

```java
// BoundedBlockingQueue.java
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.Condition;
import java.util.concurrent.locks.ReentrantLock;
import java.util.Collection;
import java.util.NoSuchElementException;

public class BoundedBlockingQueue<T> implements BlockingQueue<T> {
    private final Object[] elements;
    private int head = 0, tail = 0, count = 0;
    private final ReentrantLock lock = new ReentrantLock();
    private final Condition notFull = lock.newCondition();
    private final Condition notEmpty = lock.newCondition();

    public BoundedBlockingQueue(int capacity) {
        if (capacity <= 0) throw new IllegalArgumentException("capacity > 0");
        elements = new Object[capacity];
    }

    @Override
    public void put(T item) throws InterruptedException {
        if (item == null) throw new NullPointerException("null not allowed");
        lock.lockInterruptibly();
        try {
            while (count == elements.length) notFull.await(); // block nếu full
            elements[tail] = item;
            tail = (tail + 1) % elements.length; // circular buffer
            count++;
            notEmpty.signal();
        } finally {
            lock.unlock();
        }
    }

    // TODO Task 1: implement take() — block khi empty, trả về head element
    @Override
    public T take() throws InterruptedException {
        lock.lockInterruptibly();
        try {
            while (count == 0) notEmpty.await();
            @SuppressWarnings("unchecked")
            T item = (T) elements[head];
            elements[hend] = null; // help GC
            head = (head + 1) % elements.length;
            count--;
            notFull.signal();
            return item;
        } finally {
            lock.unlock();
        }
    }

    // TODO Task 1: offer(T item) — non-blocking, return false nếu full
    @Override
    public boolean offer(T item) {
        if (item == null) throw new NullPointerException();
        lock.lock();
        try {
            if (count == elements.length) return false;
            elements[tail] = item;
            tail = (tail + 1) % elements.length;
            count++;
            notEmpty.signal();
            return true;
        } finally {
            lock.unlock();
        }
    }

    // TODO Task 1: poll() — non-blocking, return null nếu empty
    @Override
    public T poll() {
        lock.lock();
        try {
            if (count == 0) return null;
            @SuppressWarnings("unchecked")
            T item = (T) elements[head];
            elements[head] = null;
            head = (head + 1) % elements.length;
            count--;
            notFull.signal();
            return item;
        } finally {
            lock.unlock();
        }
    }

    @Override public int size() { lock.lock(); try { return count; } finally { lock.unlock(); } }
    @Override public boolean isEmpty() { return size() == 0; }
    @Override public boolean offer(T item, long timeout, TimeUnit unit) throws InterruptedException {
        long nanos = unit.toNanos(timeout);
        if (item == null) throw new NullPointerException();
        lock.lockInterruptibly();
        try {
            while (count == elements.length) {
                if (nanos <= 0) return false;
                nanos = notFull.awaitNanos(nanos);
            }
            elements[tail] = item;
            tail = (tail + 1) % elements.length;
            count++;
            notEmpty.signal();
            return true;
        } finally {
            lock.unlock();
        }
    }

    // Stub các method khác của interface (drainTo, remove, element, peek...) — Task 3
    @Override public T remove() { T r = poll(); if (r == null) throw new NoSuchElementException(); return r; }
    @Override public T element() { T r = peek(); if (r == null) throw new NoSuchElementException(); return r; }
    @Override public T peek() { lock.lock(); try { return count == 0 ? null : (T) elements[head]; } finally { lock.unlock(); } }
    @Override public boolean remove(Object o) { throw new UnsupportedOperationException(); }
    @Override public boolean contains(Object o) { throw new UnsupportedOperationException(); }
    @Override public boolean add(T e) { try { put(e); return true; } catch (InterruptedException ex) { Thread.currentThread().interrupt(); throw new IllegalStateException(ex); } }
    @Override public boolean containsAll(java.util.Collection<?> c) { throw new UnsupportedOperationException(); }
    @Override public boolean addAll(java.util.Collection<? extends T> c) { throw new UnsupportedOperationException(); }
    @Override public boolean removeAll(java.util.Collection<?> c) { throw new UnsupportedOperationException(); }
    @Override public boolean retainAll(java.util.Collection<?> c) { throw new UnsupportedOperationException(); }
    @Override public void clear() { throw new UnsupportedOperationException(); }
    @Override public int drainTo(java.util.Collection<? super T> c) { throw new UnsupportedOperationException(); }
    @Override public int drainTo(java.util.Collection<? super T> c, int maxElements) { throw new UnsupportedOperationException(); }
    @Override public java.util.Iterator<T> iterator() { throw new UnsupportedOperationException(); }
    @Override public Object[] toArray() { throw new UnsupportedOperationException(); }
    @Override public <U> U[] toArray(U[] a) { throw new UnsupportedOperationException(); }
}
```

> **Lưu ý:** Có typo `elements[hend]` → sửa thành `elements[head]` khi implement.

**Tasks:**
1. Hoàn thành `take()`, `offer()`, `poll()`, `size()`, `isEmpty()` (đã có sample — hiểu và giải thích từng dòng)
2. Viết test với 2 threads (producer + consumer), verify không lost/no duplicate elements
3. Thêm `drainTo(Collection)` method

**Test cases:**
- Producer 100 items, consumer 100 items → count matches, không lost/no duplicate
- Capacity=1, rapid put/take → không deadlock
- `offer()` returns false khi full (non-blocking)
- Stress: 10 threads producer + 10 threads consumer × 10k items → tổng count chính xác

**Expected behavior:**
- FIFO: consumer nhận đúng thứ tự producer put (single producer) hoặc không mất element (multi producer)
- Không busy-wait: thread block trong `await()`, CPU idle
- Không deadlock: `signal()` luôn được gọi sau khi thay đổi count

**Acceptance criteria:**
- Pass stress test: 10 threads × 10k items, no exceptions, correct FIFO (single-producer scenario)
- No thread leak (all threads terminate sau khi join)
- Unit test coverage > 80% cho class này
- Giải thích được: vì sao `while` (không `if`) khi check condition (spurious wakeup)

**Extension:** Thêm `tryPut(T item, long timeout, TimeUnit unit)` với timed wait (đã có sample `offer(timeout)`); thêm metrics: `getPeakSize()`, `getTotalEnqueued()`.

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer cần gì:

- **Mechanical skill:** Biết API của từng collection, biết collection nào cho use case phổ biến, đọc được source `ArrayList`/`HashMap` (ít nhất trace được `grow()`, `put()` flow).
- **Debugging:** Trace `ConcurrentModificationException` → hiểu `modCount` mechanism; identify memory leak từ static collections qua heap dump.
- **Code review:** Phát hiện antipattern: `Vector` dùng trong code mới, `ArrayList` trong multi-thread context không synchronize, O(n²) loop với `contains()` trên List, unbounded collection không eviction.
- **Know the default:** "ArrayList + HashMap unless you need ordering/thread-safety/range query" — không cần suy nghĩ cho 80% cases.

### Staff Engineer cần sâu hơn gì:

- **Internals thực sự:** Không chỉ "HashMap O(1)" mà hiểu **WHY**: hash function design (`spread` với `>>> 16`), collision resolution trade-off (linked list vs treeify), resize policy impact trên latency (O(n) spike), load factor 0.75 rationale.
- **Concurrency model:** Fail-fast vs fail-safe iteration semantics ở level source; memory visibility (`happens-before` trong ConcurrentHashMap — volatile read/write, CAS); ABA problem trong concurrent data structures; weakly consistent iterator guarantees.
- **Performance engineering:** JMH benchmarking methodology (warm-up, fork,黑盒), GC impact của autoboxing (allocation rate, promotion), allocation patterns (escape analysis, scalar replacement — JIT có thể eliminate `new Integer()` nếu escape không).
- **Design decision:** Khi nào implement custom collection thay vì dùng sẵn (bounded queue với unique semantics, priority queue với custom comparator phức tạp, immutable collection cho API contract).

### Principal Engineer quan tâm chiến lược gì:

- **Architecture trade-off:** Collection selection ảnh hưởng hệ thống scalability: dùng `ArrayList` làm shared state → bottleneck khi scale to nhiều nodes (phải serialize/replicate); chọn `ConcurrentHashMap` cho distributed cache local layer (giảm contention giữa app threads).
- **Team standards:** Establish coding guidelines:
  - "Default to HashMap unless you need ordering"
  - "Never expose mutable internal collections" (return `List.copyOf()` / `Collections.unmodifiableList()`)
  - "Prefer immutable (`List.of()`) when not modifying"
  - "No `Vector`/`Hashtable` in new code"
  - "Benchmark before optimizing collection choice"
- **Technical debt:** Legacy code dùng `Vector`/`Hashtable` → migration plan (thay bằng `ArrayList` + explicit sync hoặc `ConcurrentHashMap`), risk assessment (thread-safety behavioral difference: `Vector` synchronized method-level vs `ConcurrentHashMap` striped — khác nhau về atomicity của compound operations).
- **Cross-team impact:** Collection API design ảnh hưởng service contracts: trả về `List` vs `ImmutableList` affect client code mutability assumptions; serialization format (JSON array vs object) ảnh hưởng backward compatibility; `null` policy (HashMap cho phép, ConcurrentHashMap không) ảnh hưởng error handling downstream.
- **Build vs Buy:** Khi nào dùng library sẵn (Eclipse Collections, Guava ImmutableMap, fastutil primitive collections) vs tự viết (performance-critical path với unique requirements, team maintain được). Default: **dùng library đã battle-tested**, tự viết chỉ khi profile chứng minh library không meet requirement.

### Quyết định kiến trúc mẫu:

> **Scenario:** Team đang design notification system, cần store subscriber list per event type.
>
> **Senior approach:** `Map<String, List<Subscriber>>` với `synchronizedMap` wrapper — đơn giản, function correct cho low concurrency.
>
> **Staff approach:** Phân tích access pattern: read-heavy (broadcast event → iterate list), write-rare (subscribe/unsubscribe) → `ConcurrentHashMap<String, CopyOnWriteArrayList<Subscriber>>`:
> - `ConcurrentHashMap`: concurrent subscribe/unsubscribe cho **khác nhau** event types không contention
> - `CopyOnWriteArrayList`: broadcast iterate không CME, snapshot semantics
>
> **Principal approach:** Xem xét broader context:
> - Nếu notification cần exactly-once delivery → collection chỉ là local buffer, cần persistent queue (Kafka/RabbitMQ) — collection không solve durability/ordering guarantee
> - Nếu scale to 100M subscribers → partitioning strategy (shard by user ID), collection per shard, không phải một global collection
> - Team ownership: platform team maintain generic event bus abstraction, product team chỉ subscribe qua API — collection implementation detail ẩn sau interface
> - Cost model: CopyOnWriteArrayList write O(n) — với 100k subscribers per event, mỗi unsubscribe copy 100k references → cần rethink (thay bằng immutable list + atomic swap, hoặc persistent structure)

---

## PART 12 – Knowledge Assessment

> **Lưu ý:** Không hiện đáp án. Tự trả lời rồi đối chiếu với Part 4–10.

### 5 câu hiểu biết

**1. ArrayList vs LinkedList:**
Giải thích tại sao `ArrayList.get(500_000)` nhanh hơn `LinkedList.get(500_000)` dù cả hai đều O(n) trên lý thuyết? Đâu là hidden constant factor? (Gợi ý: cache locality, pointer chasing, number of memory accesses per step.)

**2. HashMap internals:**
Một `HashMap` có 1000 elements, load factor 0.75. Khi nào resize xảy ra? Giải thích tại sao capacity luôn là power of 2, và `(n-1) & hash` hoạt động thế nào? (Gợi ý: threshold = capacity × 0.75, bitwise AND thay vì modulo.)

**3. Fail-fast vs Fail-safe:**
Cho code snippet gây `ConcurrentModificationException`. Giải thích 3 cách fix khác nhau, mỗi cách phù hợp scenario nào? (Gợi ý: Iterator.remove, removeIf, CopyOnWriteArrayList, reverse iteration.)

**4. TreeMap ordering:**
`TreeMap` sử dụng `compareTo()` thay vì `equals()`. Điều gì xảy ra nếu 2 keys `compareTo() == 0` nhưng `equals() == false`? Đây có phải bug? (Gợi ý: TreeSet/TreeMap coi 2 keys là duplicate → chỉ 1 được lưu; có phải bug không tùy contract violation.)

**5. ConcurrentHashMap Java 8:**
Trước Java 8, ConcurrentHashMap dùng striped locking (16 segments). Java 8 chuyển sang synchronized per-bin. Tại sao change này cải thiện performance? Trade-off là gì? (Gợi ý: finer-grained locking → less contention, nhưng memory overhead cho volatile reads, complexity.)

### 3 phân tích tình huống

**6. Scenario:** E-commerce flash-sale, cần track 100k concurrent users đang "hold" items trong giỏ hàng. Current code dùng `HashMap<String, Cart>` với `synchronized`. P99 latency 500ms. Phân tích: bottleneck ở đâu? Đề xuất tối thiểu 2 improvements, giải thích trade-off.

**7. Scenario:** Logging service nhận 10k log lines/giây, cần deduplicate theo hash trong window 5 phút. Developer đề xuất `Set<String>` + background thread xóa entries cũ. Đánh giá: có vấn đề gì với concurrent access? Memory usage ước tính? Đề xuất alternative.

**8. Scenario:** Team发现 production OOM, heap dump cho thấy `ArrayList<Order>` 5GB với 90% elements là `null`. Root cause: code catch exception rồi `list.add(null)` thay vì skip. Đề xuất: (a) immediate fix, (b) long-term prevention strategy, (c) how to add assertion trong CI/CD.

### 2 bài thiết kế hệ thống

**9. Thiết kế Rate Limiter:**
Dựa trên sliding window algorithm, cần store request timestamps per API key. Design data structures: (a) per-key storage, (b) cleanup strategy, (c) thread-safe operations, (d) memory bounds cho 1M API keys. Viết interface và core implementation.

**10. Thiết kế Feature Flag Service:**
Load feature flags từ remote config, cache locally với 30s TTL, support紧急 kill switch (propagate < 1s). Design: (a) cache structure, (b) refresh strategy (push vs pull), (c) thread-safety cho hot-reload, (d) fallback khi remote unavailable.

### 1 bài tổng hợp

**11. Case Study — Code Review:**
Đọc và review code snippet sau, tìm tối thiểu 5 issues (performance, thread-safety, memory, API design, error handling), đề xuất refactored version, giải thích từng thay đổi:

```java
public class UserManager {
    private static Map<String, User> users = new HashMap<>();
    private static List<LoginHistory> history = new ArrayList<>();

    public void login(String username) {
        User u = users.get(username); // NPE if null
        u.setLastLogin(new Date());
        history.add(new LoginHistory(username, new Date())); // unbounded growth
        for (LoginHistory h : history) { // O(n) mỗi login
            if (h.getUsername().equals(username)) {
                // found
            }
        }
    }

    public void delete(String username) {
        users.remove(username);
        // history không được cleanup
    }
}
```

*(Tự identify: NPE không check null, static mutable collections (testability + thread-safety), unbounded `history` → memory leak, O(n) linear scan mỗi login thay vì index/map, `Date` mutable thread-unsafe, không thread-safe cho concurrent login, `delete` không cleanup history — còn nhiều hơn 5 issues.)*

---

## PART 13 – Flashcards

### Card 1: ArrayList growth strategy
**Q:** ArrayList capacity tăng theo ratio nào? Tại sao chọn 1.5x thay vì 2x?
**A:** 1.5x (`newCapacity = oldCapacity + (oldCapacity >> 1)`). Trade-off: 2x nhanh hơn (fewer copies) nhưng lãng phí memory (trung bình ~50% unused); 1.5x cân bằng memory vs copy overhead. Amortized O(1) per add.

### Card 2: HashMap vs Hashtable vs ConcurrentHashMap
**Q:** Phân biệt 3 map implementations về thread-safety model, performance, và when to use.
**A:**
- **Hashtable:** synchronized toàn bộ method (single lock), legacy, bottleneck khi concurrency cao → avoid
- **ConcurrentHashMap:** Java 8+ synchronized per-bin + CAS, striped locking trước đó, high concurrency, weakly consistent iterator → multi-threaded cache
- **HashMap:** not thread-safe, fastest single-threaded, fail-fast iterator → default khi single-thread

### Card 3: Fail-fast iterator mechanism
**Q:** HashMap/ArrayList iterator phát hiện modification bằng field nào? Tại sao tên là "fail-fast"?
**A:** `modCount` field của collection so với `expectedModCount` snapshot trong iterator. "Fast" = fail sớm (throw ngay khi detect qua `checkForComodification()`), không chờ cho đến khi data inconsistency xảy ra ở nơi khác khó debug. Best-effort (không guarantee 100% với multi-thread không synchronize).

### Card 4: CopyOnWriteArrayList trade-off
**Q:** Khi nào dùng CopyOnWriteArrayList? Cost là gì?
**A:** Read-heavy, write-rare (listener list, configuration, feature flags). Cost: mỗi write tạo full array copy O(n) + memory spike. Iterator iterate trên snapshot → không bao giờ throw ConcurrentModificationException, nhưng có thể miss concurrent updates (weakly consistent). Không phù hợp nếu write frequently (O(n) per write → quadratic overall).

### Card 5: TreeMap vs HashMap ordering
**Q:** TreeMap giữ order theo gì? Null key được phép không?
**A:** Sorted theo `compareTo()` (natural ordering) hoặc `Comparator` truyền vào. **Null key bị reject (NPE)** vì `compare()` gọi method trên key. HashMap cho phép null key, không guarantee order. TreeSet tương tự TreeMap (null key NPE). HashSet cho phép null, LinkedHashSet cho phép null.

### Card 6: PriorityQueue implementation
**Q:** PriorityQueue underlying data structure? `offer()` complexity?
**A:** Array-based binary min-heap. `offer()`/`poll()` = O(log n) siftUp/siftDown. `peek()` = O(1). **Không guarantee order** among equal-priority elements (không stable). Không support random access (`get(i)` không có).

### Card 7: ArrayDeque vs LinkedList as Stack/Queue
**Q:** Tại sao ArrayDeque thường nhanh hơn LinkedList làm Stack/Queue?
**A:** Contiguous memory (cache-friendly, prefetch), circular buffer (no wrap-around overhead), no per-element node allocation (LinkedList: mỗi element = 1 node object với 2-3 references → GC pressure). ArrayDeque không implement `add(index, e)` (không random access) — trade-off có chủ đích.

### Card 8: HashMap treeify threshold
**Q:** Khi nào bucket trong HashMap chuyển từ linked list sang tree? Threshold là bao nhiêu?
**A:** > 8 nodes trong một bucket **AND** table capacity ≥ 64. Nếu capacity < 64, resize trước thay vì treeify (resize rẻ hơn treeify trên table nhỏ). Treeify: O(log n) lookup thay vì O(n) worst-case. TreeNode giữ cả hash value để so sánh nhanh.

### Card 9: Immutable collections
**Q:** `List.of()`, `Map.of()` (Java 9+) có gì khác `Arrays.asList()`?
**A:**
- **`List.of()` (Java 9+):** Immutable thật sự — throw UnsupportedOperationException on add/remove; **disallow null elements** (NPE nếu add null); safe publication cho multi-thread
- **`Arrays.asList()`:** fixed-size **view** backing array — `set()` allowed, add/remove throw UnsupportedOperationException; **cho phép null**
- **`List.copyOf()`:** immutable copy, disallow null
- **`Collections.unmodifiableList()`:** read-only view (chống accidental modify từ caller), nhưng backing list vẫn có thể thay đổi qua reference gốc

### Card 10: Autoboxing cost
**Q:** `List<Integer>` vs `int[]` cho 1M primitives, memory overhead?
**A:** `Integer` object = 16 bytes (header) + 4 bytes (value) + 4 bytes padding = 24 bytes, vs `int` = 4 bytes → **~6x memory overhead** + GC pressure (1M objects cần GC thay vì 1 array). Dùng primitive collections (Eclipse Collections `IntList`, fastutil `IntArrayList`) hoặc `int[]` nếu performance-critical.

---

## PART 14 – Summary & Completion Criteria

### Core Concepts

1. **Collection Hierarchy:** Collection (List/Set/Queue/Deque) vs Map — mỗi interface define contract cụ thể; Map KHÔNG extends Iterable.
2. **ArrayList:** Dynamic array, O(1) random access, 1.5x growth amortized O(1), fail-fast iterator qua `modCount`.
3. **HashMap:** Bucket array + hash function (`spread` = `h ^ (h >>> 16)`), index = `(n-1) & hash`, O(1) avg, treeify khi collision > 8 nodes (và capacity ≥ 64), resize 2x khi load > 0.75.
4. **TreeMap/TreeSet:** Red-Black tree, O(log n), sorted order theo `compareTo()`/`Comparator`, null key không cho phép (NPE).
5. **Concurrent collections:** ConcurrentHashMap (striped/per-bin locks + CAS), CopyOnWriteArrayList (snapshot iterator) — chi tiết bài 07.
6. **Trade-off framework:** Access pattern (random vs sequential), ordering (sorted vs insertion vs none), thread-safety (none vs weak vs strong), memory (contiguous vs linked), operation cost (read vs write optimization).

### Key Takeaways

- **Default choice:** ArrayList + HashMap cho大多数 use case, optimize sau khi benchmark chứng minh bottleneck — đừng optimize prematurely.
- **Thread-safety:** Không có "free lunch" — mỗi concurrency strategy có cost (lock contention, memory copy, stale reads, weak consistency).
- **Fail-fast là feature:** Giúp catch bug sớm thay vì silent data corruption — hiểu `modCount` để debug đúng nơi.
- **Immutable > Mutable:** `List.of()` thay vì `new ArrayList<>()` khi không cần modify — better for concurrency (safe publication), code clarity (intent rõ ràng), và defensive copy.
- **Benchmark, don't guess:** JMH để so sánh collection performance trong context cụ thể — microbenchmark sai cách cho kết quả sai.
- **Null policy:** Biết collection nào cho phép null (HashMap, ArrayList, HashSet) vs không (TreeMap, TreeSet, ConcurrentHashMap, List.of()) — tránh NPE production.

### Checklist tự đánh giá

- [ ] **Understand hierarchy:** Vẽ được Collection/Map hierarchy từ memory, giải thích được mỗi node (interface vs implementation, contract của từng interface)
- [ ] **ArrayList internals:** Giải thích được growth strategy, why 1.5x, trade-off vs 2x, amortized analysis
- [ ] **HashMap internals:** Trace được `put()` flow: `spread(hash)` → `(n-1) & hash` → collision → linked list → treeify (> 8, capacity ≥ 64) → resize (load > 0.75)
- [ ] **Thread-safety:** Phân biệt được fail-fast/fail-safe, chọn đúng collection cho multi-thread scenario (ConcurrentHashMap vs CopyOnWriteArrayList vs synchronized wrapper)
- [ ] **Trade-off analysis:** Cho bài toán cụ thể, đề xuất được 2+ solutions với pros/cons (không chỉ 1 answer)
- [ ] **Debug skills:** Trace được ConcurrentModificationException (modCount), identify memory leak từ static collections (heap dump analysis), NPE từ null key policy
- [ ] **Lab 1:** Benchmark được performance improvement (V1 → V2 > 10x), giải thích được GC impact của autoboxing
- [ ] **Lab 2:** Implement được LRU Cache O(1) (HashMap + doubly-linked list), verify eviction order đúng
- [ ] **Lab 3:** Implement được BoundedBlockingQueue với correct semantics (ReentrantLock + Condition, không busy-wait), pass stress test 10 threads × 10k items
- [ ] **Assessment:** Trả lời được 11 câu, có reasoning depth (không chỉ memorize — giải thích WHY, trade-off, failure scenario)
- [ ] **Real-world:** Kể được ít nhất 2 production scenarios đã thấy/bị ảnh hưởng bởi collection choice (LRU cache, concurrent inventory, listener list...)
- [ ] **Staff readiness:** Phân biệt được Senior (dùng đúng API, debug được common errors) vs Staff (hiểu internals, benchmark, design custom collection) vs Principal (chiến lược, team standards, technical debt, build-vs-buy)

### Completion Criteria

Hoàn thành khi:
1. Đọc xong toàn bộ 14 parts, hiểu được problem-first opening (flash-sale OOM/CME/O(n) lookup) và kết nối với các sections
2. Chạy được 4 code examples trong Part 3 (`ArrayListDemo`, `HashMapInternals`, `FailFastDemo`, `TreeMapDemo`), observe expected outputs
3. Hoàn thành tối thiểu 2/3 labs với acceptance criteria pass
4. Trả lời được assessment questions (tự check, không cần đáp án), có depth hơn "memorize definition"
5. Review lại flashcards sau 1 ngày, 3 ngày (spaced repetition) — đặc biệt Card 1 (growth), Card 2 (3 maps), Card 3 (fail-fast mechanism), Card 8 (treeify threshold)

---

**Estimated content length:** 4000–5000+ từ tiếng Việt
**Mermaid diagrams:** 4 diagrams (hierarchy, HashMap bucket, ArrayList growth, fail-fast/fail-safe)
**Code examples:** 4 runnable + 3 lab starters
**Trade-off tables:** 2 tables (List implementations, Map implementations)
**Assessment:** 11 questions (5 knowledge + 3 scenario + 2 system design + 1 code review)
**Flashcards:** 10 Q/A cards

**Bài trước:** [Memory Management and Pointers](stage-01/lesson_05.html) — objects allocation trên heap, reference semantics, escape analysis
**Bài sau:** [Concurrency in Java: Threads, Executors, CompletableFuture](stage-02/lesson_07.html) — đi sâu ConcurrentHashMap internals, happens-before, thread pools, async composition
