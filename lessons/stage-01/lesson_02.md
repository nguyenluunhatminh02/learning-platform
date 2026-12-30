# Stage 01 — Computer Science Fundamentals — Lesson 02

# Trees & Graphs: Duyệt Cây và Đồ Thị — BFS, DFS và Những Bí Mật Không Ai Nói Với Bạn

> **Bài trước:** [Lesson 01 — Data Structures: Arrays, Linked Lists, Stacks, Queues](lesson_01.html)
> **Bài sau:** [Lesson 03 — Sorting and Searching Algorithms](lesson_03.html)

---

## PART 1 — Learning Objectives

- **Tên bài:** "Trees & Graphs: Duyệt Cây và Đồ Thị — BFS, DFS và Những Bí Mật Không Ai Nói Với Bạn"
- **Module:** Computer Science Fundamentals — Lesson 2 (Stage 1)
- **Objectives:**
  1. Mô hình hóa được tree vs graph, directed vs undirected, weighted;
  2. Viết được BFS/DFS bằng queue/stack (iterative) và recursion;
  3. Giải thích O(V+E), tại sao visited-set là bắt buộc với graph nhưng optional với tree;
  4. Áp dụng traversal vào 3 bài toán production: shortest path unweighted, cycle detection, topological sort;
  5. Nhận biết khi nào BFS vs DFS (trade-off depth vs level-order).
- **Prerequisites:** Lesson 01 (Stack, Queue, Linked List, Array); biết complexity Big-O cơ bản; Java basics (generics, `ArrayDeque`).
- **Estimated time:** 90–120 phút (đọc 40', code lab 50', assessment 30').
- **Liên hệ bài trước/sau:** BFS = Queue từ bài 01; DFS = Stack từ bài 01 (hoặc recursion = call stack); bài 03 sẽ dùng đệ quy trên tree khi nói binary search tree / divide & conquer.

---

## PART 2 — Problem First

**Câu chuyện production:** "Hệ thống gợi ý bạn bè tại một mạng xã hội 100 triệu users. Khi user A bấm *People You May Know*, backend phải tìm bạn của bạn (distance-2) trong vài trăm ms. Bạn sẽ duyệt graph thế nào? Duyệt toàn bộ 100 triệu nodes là không thể — vậy traversal đúng + cắt sớm (early termination) quyết định độ trễ API."

Cụ thể hóa:
- **Input:** adjacency list `Map<String, List<String>>` (mỗi user → danh sách bạn).
- **Output:** danh sách users cách A đúng 2 hop, chưa phải bạn direct, kèm số nodes đã thăm.
- **Ràng buộc:** fan-out mỗi node có thể lên tới 5000; graph có cycle (A ↔ B); depth giới hạn 2-hop.

**Gợi ý mở bài:** một DFS mù quáng chạy cả phút (thăm mọi node reachable), còn BFS 2-hop xong trong 50ms vì BFS thăm theo tầng và cắt sớm khi distance == 2. Chính câu chuyện này dẫn sang PART 3 — code BFS 2-hop chạy được.

---

## PART 3 — Runnable Code First

### Code chính (Java 17): `FriendSuggestionBFS.java`

```java
import java.util.*;

public class FriendSuggestionBFS {

    // Xây adjacency list cho graph nhỏ ~10 users, có cycle A <-> B
    static Map<String, List<String>> buildGraph() {
        Map<String, List<String>> g = new HashMap<>();
        g.put("A", List.of("B", "C"));
        g.put("B", List.of("A", "D"));      // cycle A <-> B
        g.put("C", List.of("A", "D", "E"));
        g.put("D", List.of("B", "C", "F"));
        g.put("E", List.of("C", "F"));
        g.put("F", List.of("D", "E", "G"));
        g.put("G", List.of("F"));
        g.put("X", List.of("Y"));           // component rời rạc
        g.put("Y", List.of("X"));
        g.put("Z", List.of());              // node cô lập
        return g;
    }

    /**
     * BFS 2-hop: tìm bạn của bạn của `start`.
     * Mark-on-enqueue: đánh dấu visited NGAY KHI enqueue,
     * tránh duplicate enqueue khi nhiều node cùng enqueue cùng 1 neighbor.
     */
    static List<String> bfsTwoHop(Map<String, List<String>> graph, String start) {
        Deque<String> queue = new ArrayDeque<>();
        Set<String> visited = new HashSet<>();
        Map<String, Integer> distance = new HashMap<>();

        queue.add(start);
        visited.add(start);
        distance.put(start, 0);

        List<String> result = new ArrayList<>();
        int visitedCount = 0;

        while (!queue.isEmpty()) {
            String u = queue.poll();
            visitedCount++;
            int d = distance.get(u);
            if (d >= 2) continue; // đã tới depth 2, không cần expand nữa

            for (String v : graph.getOrDefault(u, List.of())) {
                if (!visited.contains(v)) {
                    visited.add(v);                    // mark NGAY khi enqueue
                    distance.put(v, d + 1);
                    queue.add(v);
                    if (distance.get(v) == 2) {
                        result.add(v);                 // đúng 2-hop, chưa phải bạn direct
                    }
                }
            }
        }
        System.out.println("BFS visited " + visitedCount + "/" + graph.size() + " nodes");
        Collections.sort(result); // deterministic output
        return result;
    }

    /**
     * DFS đệ quy có giới hạn depth — so sánh số nodes thăm.
     */
    static Set<String> dfsDepth(Map<String, List<String>> graph, String start, int maxDepth) {
        Set<String> visited = new LinkedHashSet<>();
        dfsHelper(graph, start, 0, maxDepth, visited);
        return visited;
    }

    static void dfsHelper(Map<String, List<String>> graph, String u, int d, int maxDepth, Set<String> visited) {
        if (d > maxDepth || visited.contains(u)) return;
        visited.add(u);
        for (String v : graph.getOrDefault(u, List.of())) {
            dfsHelper(graph, v, d + 1, maxDepth, visited);
        }
    }

    public static void main(String[] args) {
        Map<String, List<String>> graph = buildGraph();

        List<String> suggestions = bfsTwoHop(graph, "A");
        System.out.println("Suggestions for A (2-hop): " + suggestions);

        Set<String> dfsVisited = dfsDepth(graph, "A", 2);
        System.out.println("DFS visited (depth<=2): " + dfsVisited + " count=" + dfsVisited.size());
    }
}
```

### Cách chạy

```bash
java FriendSuggestionBFS.java
```

(Java 11+ single-file source launch — không cần `javac` trước.)

### Expected output (đã test thật trên Java 17)

```
BFS visited 5/10 nodes
Suggestions for A (2-hop): [D, E]
DFS visited (depth<=2): [A, B, D, C, E] count=5
```

Giải thích: từ A, 1-hop = {B, C}, 2-hop = {D, E}. BFS chỉ thăm 5/10 nodes — F, G ở cùng component nhưng cách A 3-hop nên bị cắt sớm (depth limit); X, Y, Z ở component rời rạc, không reachable từ A — minh họa failure #4 (disconnected graph) trong PART 8. DFS (depth ≤ 2) cũng thăm đúng 5 nodes nhưng theo thứ tự khác: `A → B → D` (đi sâu, các node depth 3 bị chặn) rồi backtrack, sau đó thăm `C → E`.

### Đối chiếu TypeScript — performance trap với `shift()`

```typescript
type Graph = Map<string, string[]>;

// SAI: Array.shift() là O(n) -> BFS tổng O(V^2) thay vì O(V+E)
async function bfsTwoHopSlow(graph: Graph, start: string): Promise<string[]> {
  const queue: string[] = [start];
  const visited = new Set<string>([start]);
  const distance = new Map<string, number>([[start, 0]]);  // thiếu dòng này = bug
  const result: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;          // O(n) mỗi lần!
    const d = distance.get(u) ?? 0;
    if (d >= 2) continue;
    for (const v of graph.get(u) ?? []) {
      if (!visited.has(v)) {
        visited.add(v);
        distance.set(v, d + 1);
        queue.push(v);
        if (d + 1 === 2) result.push(v);
      }
    }
  }
  return result;
}

// ĐÚNG: dùng head-index, O(1) dequeue
function bfsTwoHop(graph: Graph, start: string): { suggestions: string[]; visited: number } {
  const queue: string[] = [start];
  const distance = new Map<string, number>([[start, 0]]);
  const visited = new Set<string>([start]);
  const suggestions: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    const d = distance.get(u)!;
    if (d >= 2) continue;
    for (const v of graph.get(u) ?? []) {
      if (!visited.has(v)) {
        visited.add(v);
        distance.set(v, d + 1);
        queue.push(v);
        if (d + 1 === 2) suggestions.push(v);
      }
    }
  }
  suggestions.sort();
  return { suggestions, visited: visited.size };
}
```

### Giải thích từng bước (BFS 2-hop)

1. **Enqueue start** `A`, mark visited + distance 0.
2. **Dequeue** `A` (distance 0) → duyệt neighbors `B`, `C`: chưa visited → mark + enqueue với distance 1.
3. **Dequeue** `B` (distance 1) → expand: `A` đã visited (skip), `D` enqueue distance 2 → thêm vào result.
4. **Dequeue** `C` (distance 1) → `A` skip, `D` đã visited (skip — đây là nơi mark-on-enqueue chặn duplicate), `E` enqueue distance 2 → thêm vào result.
5. **Dequeue** các node distance 2 → `d >= 2` → `continue`, không expand nữa (early termination).
6. Queue rỗng → trả result đã sort.

### Cách kiểm tra

- Graph có cycle `A↔B`: chứng minh không infinite loop (visited chặn revisit).
- Đổi sang disconnected graph (thêm component X-Y): thấy BFS từ A không thăm X/Y → cần loop qua components (PART 8 failure #4).
- Đổi `mark-on-enqueue` → `mark-on-dequeue`: quan sát `D` bị enqueue 2 lần (từ B và C) → queue phình to.

---

## PART 4 — First Principles Explanation

**Bản chất:** Traversal = systematic visit đúng mỗi node đúng một lần theo đúng thứ tự.

- **Cây (tree):** graph vô hướng, không cycle, connected, |E| = |V| − 1. Tree là tập con đặc biệt của graph có cấu trúc parent-child rõ ràng → **visited optional** (không thể revisit nếu ta chỉ đi xuống từ parent, và không có edge "ngang" hay "lên").
- **Graph:** quan hệ "liên kết" generic (undirected/directed, có thể có cycle, có thể disconnected) → **visited bắt buộc**, nếu không sẽ infinite loop với cycle.

**Internals:**

- **BFS = hàng đợi FIFO** → thăm theo "tầng" (level order). **Invariant:** dequeue node ở distance d trước mọi node distance d+1. Chính invariant này khiến lần đầu thăm một node = đường ngắn nhất số cạnh (đồ thị không trọng số).
- **DFS = stack LIFO** (hoặc call stack đệ quy) → đi sâu đến cùng rồi lùi (backtracking). **Invariant:** path từ root (start) đến node hiện tại luôn là simple path (không lặp node trên cùng path vì đã visited).

**Lifecycle / data flow:**

```
input adjacency list → init structures (queue/stack + visited + dist/parent) → loop → output (order, distances, parents)
```

- **Adjacency list:** O(V + E) memory — phù hợp graph thưa (social, web).
- **Adjacency matrix:** O(V²) memory — phù hợp graph dày, check edge O(1).

**Memory / performance:**

- visited `HashSet` → O(V); queue BFS tối đa O(V) (trường hợp star graph); recursion depth DFS = O(h) → **StackOverflowError** với cây cao 10⁵ → bắt buộc có iterative version.
- Không mark visited đúng → exponential blow-up trên graph nhiều cycle (mỗi node thăm lại qua mọi đường).

**Giả định:** graph tĩnh trong lúc duyệt; adjacency list nhất quán (mỗi node có key trong map); id phân biệt; (với BFS shortest-path) edge không trọng số hoặc đồng trọng số.

---

## PART 5 — Deep Technical Exploration

**Architecture — thống nhất 4 biến thể:**

| | Tree | Graph |
|---|---|---|
| **BFS** | level-order, visited optional | visited bắt buộc, mark-on-enqueue |
| **DFS** | pre/in/post-order, visited optional | visited bắt buộc + 3-state coloring nếu có hướng |

Recursive DFS vs iterative DFS (explicit stack): cùng output, khác memory profile — recursion tốn call stack O(h), iterative tốn heap O(h) nhưng kiểm soát được.

**Algorithms chi tiết:**

- **BFS level-order** trên binary tree: dùng 1 queue, đếm `levelSize` mỗi vòng để tách tầng.
- **DFS 3 thứ tự trên binary tree:** pre-order (root → left → right), in-order (left → root → right), post-order (left → right → root). **In-order trên BST cho kết quả sorted** vì invariant `left < node < right`.
- **Topological sort:** (a) DFS post-order reversed; (b) Kahn's algorithm = BFS với indegree = 0. Cả 2 detect được cycle.

**Data structures:** `ArrayDeque` (Java) — không thread-safe, không cho null, O(1) both ends; `Set` visited; `Map` parent/dist để reconstruct path.

**Concurrency:** parallel BFS — race trên visited set → `ConcurrentHashMap.newKeySet()`; practical note: BFS 1-thread thường nhanh hơn với graph nhỏ do overhead.

**Failure handling:** stack overflow (deep recursion), OOM (visited quá lớn → external store/bloom filter), disconnected components (loop `for each unvisited node`), directed cycle (topo fail → báo cycle).

**Scalability:** graph hàng tỷ edges (web crawl, social) → distributed traversal (Pregel/GraphX), shard theo vertex cut; single-machine BFS vẫn là baseline để so sánh.

---

## PART 6 — Visual Explanation

### Mermaid 1 — Social graph mẫu: 8 nodes, có cycle, 2 components

```mermaid
graph TD
    A[A] --- B[B]
    A --- C[C]
    B --- D[D]
    C --- D
    C --- E[E]
    D --- F[F]
    E --- F
    F --- G[G]
    X[X] --- Y[Y]
    Z[Z]

    style A fill:#4a9eff,color:#fff
    style B fill:#4a9eff,color:#fff
    style C fill:#4a9eff,color:#fff
    style D fill:#7ed957,color:#000
    style E fill:#7ed957,color:#000
    style F fill:#ff6b6b,color:#fff
    style G fill:#ff6b6b,color:#fff
    style X fill:#999,color:#fff
    style Y fill:#999,color:#fff
    style Z fill:#999,color:#fff
```

Component lớn {A..G} có cycle A–B và D–E–F; component nhỏ {X,Y}; node cô lập Z. Màu: xanh = 1-hop từ A, xanh lá = 2-hop, đỏ = ≥3-hop, xám = unreachable.

### Mermaid 2 — BFS theo tầng (level 0 → 1 → 2)

```mermaid
flowchart LR
    subgraph L0["Level 0 (distance 0)"]
        A0["A — dequeue đầu tiên"]
    end
    subgraph L1["Level 1 (distance 1) — enqueue từ A"]
        B1["B — enqueue từ A"]
        C1["C — enqueue từ A"]
    end
    subgraph L2["Level 2 (distance 2) — enqueue từ B, C"]
        D2["D — enqueue từ B (mark)"]
        E2["E — enqueue từ C (mark)"]
    end
    A0 -->|"dequeue A, expand"| B1
    A0 -->|"dequeue A, expand"| C1
    B1 -->|"dequeue B, expand (A đã visited skip)"| D2
    C1 -->|"dequeue C, expand (D đã visited skip)"| E2
```

**Invariant:** mọi node level 0 dequeue xong, mới tới level 1, rồi level 2. Đây là lý do BFS cho shortest path unweighted.

### Mermaid 3 — DFS đi sâu + backtracking (dashed = backtrace)

```mermaid
flowchart TD
    A2["A"] -->|"go"| B2["B"]
    B2 -->|"go"| D2["D"]
    D2 -->|"go"| F2["F"]
    F2 -->|"go (G chưa visited)"| G2["G"]
    G2 -.->|"backtrack — G không còn neighbor unvisited"| F2
    F2 -.->|"backtrack — D, E đã visited"| D2
    D2 -.->|"backtrack — B đã visited"| B2
    B2 -.->|"backtrack — A visited, thử C"| C2["C"]
    C2 -->|"go"| E2["E"]
    E2 -.->|"backtrack — F đã visited"| C2
    C2 -.->|"backtrack — xong"| A2

    style A2 fill:#4a9eff,color:#fff
    style G2 fill:#7ed957,color:#000
```

DFS đi `A → B → D → F → G` (đi sâu đến cùng), rồi backtrack từng bước (mũi tên dashed) để khám phá các nhánh chưa visited.

### Mermaid 4 — Binary tree: pre / in / post-order

```mermaid
flowchart TD
    R1["1"] --> L1["2"]
    R1 --> R5["5"]
    L1 --> L3["3"]
    L1 --> R4["4"]

    style R1 fill:#4a9eff,color:#fff
    style L1 fill:#7ed957,color:#000
    style R5 fill:#ff6b6b,color:#fff
```

- **Pre-order** (root → left → right): `1, 2, 3, 4, 5`
- **In-order** (left → root → right): `3, 2, 4, 1, 5`
- **Post-order** (left → right → root): `3, 4, 2, 5, 1`

Nếu đây là BST (3 < 2 < 4 < 1 < 5 không đúng BST, đây chỉ minh họa cấu trúc), in-order cho sorted — dẫn sang bài 03 (Sorting & Searching).

### Mermaid 5 — State machine của BFS (mark-on-enqueue)

```mermaid
stateDiagram-v2
    [*] --> UNVISITED
    UNVISITED --> ENQUEUED: enqueue + mark visited\n(mark-on-enqueue)
    ENQUEUED --> VISITED: dequeue + expand
    VISITED --> [*]
    note right of ENQUEUED
        Đánh dấu NGAY khi enqueue
        -> không duplicate enqueue
    end note
```

### HTML-CSS — Bảng step-by-step: stack/queue biến đổi theo từng bước

**BFS trên graph A→B, A→C, B→D, C→D, C→E (từ A):**

| Step | Action | Queue (FIFO) | Visited | Distance |
|------|--------|--------------|---------|----------|
| 0 | init | `[A]` | `{A}` | `{A:0}` |
| 1 | dequeue A, expand B,C | `[B, C]` | `{A,B,C}` | `{A:0,B:1,C:1}` |
| 2 | dequeue B, expand D | `[C, D]` | `{A,B,C,D}` | `{A:0,B:1,C:1,D:2}` |
| 3 | dequeue C, expand D(skip), E | `[D, E]` | `{A,B,C,D,E}` | `+E:2` |
| 4 | dequeue D (d=2, skip expand) | `[E]` | — | — |
| 5 | dequeue E (d=2, skip) | `[]` | done | — |

**DFS đệ quy (explicit stack) trên cùng graph từ A:**

| Step | Action | Stack (LIFO, top = last) | Visited |
|------|--------|--------------------------|---------|
| 0 | init | `[A]` | `{}` |
| 1 | pop A, push C, B (right first) | `[C, B]` | `{A}` |
| 2 | pop B, push D | `[C, D]` | `{A,B}` |
| 3 | pop D (no unvisited nbr) | `[C]` | `{A,B,D}` |
| 4 | pop C, push E (D visited) | `[E]` | `{A,B,C,D}` |
| 5 | pop E | `[]` | `{A,B,C,D,E}` |

**Memory:** BFS queue tối đa O(V) (fan-out rộng); DFS stack O(h) — với tree thì h = chiều cao, với graph worst case vẫn O(V).

---

## PART 7 — Real-World Engineering

### Case 1 (chính): Social graph 2-hop friend suggestion

Đã mở ở PART 2. Production thật:
- **Index theo shard:** adjacency list phân mảnh theo user-id, mỗi shard chứa full neighbor list của shard đó.
- **Fan-out cap:** mỗi node最多 5000 neighbors đọc ra (người dùng có 10K friends thì chỉ lấy 5000 đầu — đủ để gợi ý, tránh I/O explosion).
- **Early stop:** dừng khi đã đủ 20 kết quả 2-hop (không cần duyệt hết).
- **Cache:** kết quả theo user + TTL 10 phút (graph đổi chậm, nhưng đủ nhanh để user thấy gợi ý mới).

### Case 2: Web crawler

- BFS theo depth để ưu tiên trang quan trọng (trang ở depth 0-1 crawl trước).
- **Politeness delay** per-domain (1 req/giây/domain) — tránh bị ban.
- **Canonical URL dedup** qua visited set: URL set khổng lồ (1 tỷ) → Bloom filter + disk-backed set (không fits RAM).
- DFS được dùng khi crawl "deep" (research crawl, muốn đi sâu 1 nhánh trước).

### Case 3: Dependency management (npm/maven)

- **Topological sort** detect dependency cycle → npm báo `Circular dependency detected: a -> b -> c -> a`.
- **DFS post-order** resolve package theo đúng thứ tự (deps trước, package sau).
- Kahn's algorithm (BFS) cũng dùng để detect cycle và cho thứ tự ổn định hơn.

### Case 4 (Staff): Shortest path unweighted — BFS thay Dijkstra

Trong routing/feature flag propagation, mọi edge = 1 (hop count) → **BFS O(V+E)** nhanh hơn và đơn giản hơn Dijkstra O((V+E) log V). Dijkstra overkill khi không có trọng số khác nhau.

---

## PART 8 — Failure Scenarios

### 1. Quên visited → infinite loop (graph có cycle)

- **Demo:** `A ↔ B`, DFS/BFS không visited → loop vô hạn giữa A và B.
- **Phát hiện:** timeout/unit test với graph có cycle.
- **Xử lý:** **mark-on-enqueue** — đánh dấu NGAY khi enqueue, không phải khi dequeue.

### 2. Đánh dấu sai thời điểm (mark khi dequeue)

- **Hậu quả:** node `D` bị enqueue 2 lần (từ B và C) → queue phình to, xử lý duplicate.
- **Trade-off:** mark-on-dequeue code đơn giản hơn nhưng tốn memory; mark-on-enqueue chuẩn production.

### 3. StackOverflowError — DFS đệ quy trên cây 10⁵ nodes

- **Nguyên nhân:** recursion depth = O(h) = 10⁵ vượt default stack ~1MB.
- **Phát hiện:** stack trace `StackOverflowError`.
- **Xử lý:** iterative DFS với explicit stack (`ArrayDeque`).

### 4. Disconnected graph → chỉ thăm 1 component

- **Vấn đề:** BFS từ A chỉ thăm component chứa A, bỏ sót {X, Y, Z}.
- **Fix:** outer loop `for (node : allNodes) if (!visited.contains(node)) bfs(node)` — duyệt mọi components.

### 5. Directed cycle → topo sort sai/infinite

- **Phát hiện:** **3-state coloring** (WHITE/GRAY/BLACK): GRAY = đang trên path hiện tại; nếu gặp lại node GRAY → cycle. BLACK = đã xử lý xong.
- **Xử lý:** báo cycle cụ thể `["a","b","c","a"]` thay vì chỉ "có cycle".

### 6. Resource exhaustion — BFS level quá rộng

- **Vấn đề:** fan-out 1M nodes ở 1 level → queue O(1M) → OOM.
- **Fix:** depth limit; **bidirectional BFS** (2 đầu gặp nhau) — giảm từ b^d xuống `2·b^(d/2)`.

### 7. Thiếu determinism — HashSet iteration order

- **Vấn đề:** `HashSet` iteration order khác nhau giữa JVM/versions → output test flaky.
- **Fix:** `LinkedHashSet` hoặc sort output khi assert (`Collections.sort(result)`).

### 8. Security — amplification attack trên user-controlled graph

- **Vấn đề:** attacker tạo node có fan-out khổng lồ (bait node) → traversal amplification, DoS.
- **Fix:** rate-limit + fan-out cap + depth limit + timeout.

---

## PART 9 — Engineering Trade-offs

### Bảng chính: BFS vs DFS

| Solution | Ưu điểm | Nhược điểm | Complexity (code) | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|-------------------|-------------|------------------|---------------|
| **BFS** | Shortest path unweighted; level-order; tìm goal gần | Memory O(V) với fan-out rộng; chậm khi goal ở xa | Trung bình | O(V+E) | Queue memory | Shortest unweighted, level-order, bipartite check, 2-hop suggestion |
| **DFS** | Memory O(h); tìm goal xa; cycle detection, topo | Không shortest path; recursion stack overflow | Trung bình | O(V+E) | Stack / recursion | Cycle detection, topo, connected components, path existence, post-order bottom-up |

### Bảng phụ: Recursive DFS vs Iterative DFS

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|------------|-------------|------------------|---------------|
| **Recursive DFS** | Code ngắn, dễ đọc, tự nhiên với tree | StackOverflow với h lớn; khó thêm logic giữa chừng | Thấp | O(V+E) | Call stack O(h) | Tree nhỏ, h < 10⁴, code demo |
| **Iterative DFS** | An toàn stack; kiểm soát được depth; dễ thêm state | Code dài hơn; explicit stack management | Trung bình | O(V+E) | Heap stack O(h) | Production, input lớn, graph phức tạp |

### Bảng phụ: Adjacency List vs Matrix

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|------------|-------------|------------------|---------------|
| **Adjacency List** | O(V+E) memory; iterate neighbors O(deg) | Check edge O(deg) | Thấp | tốt với graph thưa | Memory thấp | Social, web, dependency — graph thưa |
| **Adjacency Matrix** | Check edge O(1); cache-friendly | O(V²) memory; iterate neighbors O(V) | Trung bình | tốt với graph dày | Memory cao | Dense graph, Floyd-Warshall, graph nhỏ |

### Bảng phụ: DFS topo vs Kahn's BFS topo

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|------------|-------------|------------------|---------------|
| **DFS topo** | Detect cycle + thứ tự cùng lúc; 3-state coloring | Thứ tự không ổn định (phụ thuộc adjacency order) | Thấp | O(V+E) | Stack O(V) | Cần cycle path cụ thể |
| **Kahn's BFS topo** | Thứ tự ổn định (indegree=0 trước); detect cycle (còn node > 0) | Không cho cycle path ngay; cần indegree array | Trung bình | O(V+E) | Queue O(V) | CI dependency, cần deterministic order |

### Bảng phụ: mark-on-enqueue vs mark-on-dequeue

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|------------|-------------|------------------|---------------|
| **Mark-on-enqueue** | Không duplicate enqueue; queue nhỏ hơn; chuẩn production | Code hơi dài hơn (mark + enqueue cùng chỗ) | Thấp | Queue O(V) thay vì O(V+E) | Memory thấp | **Luôn luôn** với BFS graph |
| **Mark-on-dequeue** | Code ngắn; dễ hiểu | Duplicate enqueue; queue phình to | Thấp | Queue có thể O(V+E) | Memory cao | Tree (không cần), demo |

### Bảng phụ: Bidirectional BFS vs BFS thường

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|----------|----------|------------|------------|-------------|------------------|---------------|
| **BFS thường** | Đơn giản; 1 direction | O(b^d) khi d lớn | Thấp | Chậm với goal xa | Queue O(b^d) | Default, d nhỏ |
| **Bidirectional BFS** | 2·b^(d/2) thay vì b^d — giảm exponential | Code phức tạp; 2 queue + meet logic; reconstruct path 2 nửa | Cao | Nhanh hơn nhiều với d lớn | 2 queue O(b^(d/2)) | Cả 2 đầu đã biết, fan-out lớn, d ≥ 6 |

### When to use — ghi chú cụ thể

- **BFS:** shortest unweighted path, level-order tree, bipartite check, 2-hop friend suggestion, web crawl breadth.
- **DFS:** cycle detection (3-state), topological sort, connected components, path existence, union-find style connectivity.
- **Post-order DFS:** tính toán bottom-up (expression tree, file size directory, evaluate postfix).
- **Bidirectional BFS:** shortest path khi cả 2 đầu đã biết, fan-out lớn, muốn giảm visited count.

---

## PART 10 — Hands-on Labs

### Lab 1 — Maze Solver (nhập môn, ~40')

**Problem:** Ma trận grid 10×10, S→G, wall = `#`, tìm đường ngắn nhất (số bước).

**Requirements:** trả về path + số bước; BFS đảm bảo tối ưu; dùng `int[][] dist` và `int[][] parent` flatten index.

**Starter code:**

```java
import java.util.*;

public class MazeBFS {
    static final int[] DR = {-1, 1, 0, 0};
    static final int[] DC = {0, 0, -1, 1};

    /** Trả về path từ S đến G (list of [r,c]), null nếu không có đường. */
    public static List<int[]> solve(char[][] maze) {
        // TODO: implement BFS
        return null;
    }

    public static void main(String[] args) {
        char[][] maze = {
            {'S','.','.','#','.','.','.','.','.','.'},
            {'.','#','.','.','.','#','#','.','.','.'},
            {'.','#','.','.','.','.','.','.','#','.'},
            {'.','.','.','#','#','.','.','.','#','.'},
            {'.','#','.','.','.','.','#','.','.','.'},
            {'.','.','.','.','#','.','.','.','.','.'},
            {'.','#','.','.','.','.','.','#','.','.'},
            {'.','.','.','#','#','.','.','.','.','.'},
            {'.','#','.','.','.','.','#','.','.','.'},
            {'.','.','.','.','.','.','.','.','.','G'}
        };
        List<int[]> path = solve(maze);
        if (path == null) {
            System.out.println("No path");
        } else {
            System.out.println("Steps: " + (path.size() - 1));
            System.out.println("Path length: " + path.size());
        }
    }
}
```

**Tasks:**
1. Viết enqueue với 4 hướng (up/down/left/right), mark visited khi enqueue.
2. Reconstruct path từ `parent[r][c]`.
3. Handle no-path trả `null`.

**Test cases:**
- Maze có đường duy nhất → steps đúng.
- Maze không có đường (`S` bị bao bởi `#`) → `null`.
- Maze 1×1 (`S=G`) → 0 steps.

**Hints:** mark visited khi enqueue; boundary check (`0 <= r < rows`) trước khi enqueue; flatten index `r * cols + c` cho dist/parent.

**Acceptance:** 3/3 test pass; output đúng số bước.

**Extension:** đổi sang DFS so sánh số bước (không tối ưu) → minh họa trade-off BFS vs DFS.

---

### Lab 2 — Circular Dependency Detector cho Package Manager (gần production, ~50')

**Problem:** `Map<String, List<String>> deps` (mỗi package → danh sách package nó phụ thuộc); phát hiện cycle trả về cycle cụ thể `["a","b","c","a"]`; topo order nếu không có cycle.

**Requirements:** DFS 3-state coloring; Java 17; handle disconnected components; deterministic output (dùng `TreeMap`/sort).

**Starter code:**

```java
import java.util.*;

public class DependencyGraph {
    // WHITE=unvisited, GRAY=in current path (being processed), BLACK=done
    private static final int WHITE = 0, GRAY = 1, BLACK = 2;

    private final TreeMap<String, List<String>> deps;

    public DependencyGraph(Map<String, List<String>> deps) {
        this.deps = new TreeMap<>(deps); // sorted -> deterministic
    }

    /** Trả về cycle ["a","b","c","a"] nếu có, null nếu DAG. */
    public List<String> hasCycle() {
        // TODO: implement DFS 3-state coloring
        return null;
    }

    /** Trả về topological order nếu không có cycle, null nếu có cycle. */
    public List<String> topoSort() {
        // TODO: implement Kahn's algorithm (BFS with indegree)
        return null;
    }

    public static void main(String[] args) {
        // Test 1: DAG
        Map<String, List<String>> dag = Map.of(
            "app", List.of("lib", "util"),
            "lib", List.of("util"),
            "util", List.of(),
            "test", List.of("app"),
            "docs", List.of()
        );
        DependencyGraph g1 = new DependencyGraph(dag);
        System.out.println("DAG cycle: " + g1.hasCycle());
        System.out.println("DAG topo: " + g1.topoSort());

        // Test 2: cycle a -> b -> c -> a
        Map<String, List<String>> cyc = Map.of(
            "a", List.of("b"),
            "b", List.of("c"),
            "c", List.of("a")
        );
        DependencyGraph g2 = new DependencyGraph(cyc);
        System.out.println("Cycle: " + g2.hasCycle());

        // Test 3: self-loop
        Map<String, List<String>> self = Map.of("a", List.of("a"));
        System.out.println("Self-loop: " + new DependencyGraph(self).hasCycle());
    }
}
```

**Tasks:**
1. Implement GRAY/BLACK marking (DFS 3-state).
2. Reconstruct cycle từ stack khi gặp lại node GRAY.
3. Kahn's algorithm version thứ 2 để đối chiếu.

**Test cases:**
- DAG 5 nodes → topo đúng 1 trong các hợp lệ.
- Cycle `a→b→c→a` → `["a","b","c","a"]`.
- Self-loop `a→a` → `["a","a"]`.
- Graph rời rạc → xử lý mọi components.

**Hints:** chỉ mark GRAY khi trên current path; unmark (BLACK) khi thoát; Kahn's: đếm indegree, queue node indegree=0, giảm indegree neighbors khi dequeue.

**Acceptance:** cả 2 thuật toán cho cùng kết quả cycle/no-cycle; cycle path chính xác.

**Extension:** in ra "thứ tự cài đặt package" khi không có cycle; so sánh độ phức tạp O(V+E).

---

### Lab 3 — Shortest Path giữa 2 user mạng xã hội (production-grade, ~45')

**Problem:** `graph: Map<Integer, List<Integer>>` 1M nodes (tạo synthetic), tìm shortest path A→B; nếu quá xa (>10 hop) trả `"not connected within 10 hops"`.

**Requirements:** bidirectional BFS; cap fan-out mỗi node 5000; metric log: nodes visited, thời gian ms; JUnit 5 tests.

**Starter code:**

```java
import java.util.*;

public class BidirectionalBFS {
    private final Map<Integer, List<Integer>> graph;
    private static final int FANOUT_CAP = 5000;
    private static final int MAX_HOPS = 10;

    public BidirectionalBFS(Map<Integer, List<Integer>> graph) {
        this.graph = graph;
    }

    /**
     * Trả về shortest path [A,...,B] nếu tồn tại trong <= MAX_HOPS hops,
     * null nếu không connected trong giới hạn.
     * Metric: log nodes visited + elapsed ms.
     */
    public List<Integer> shortestPath(int source, int target) {
        // TODO: implement bidirectional BFS with meet-in-the-middle
        return null;
    }

    // Benchmark: so sánh với BFS thường
    public List<Integer> shortestPathUnidirectional(int source, int target) {
        // TODO: BFS thường để so sánh visited count
        return null;
    }

    public static void main(String[] args) {
        // Synthetic graph: 1M nodes, ring + random shortcuts
        Random rng = new Random(42);
        Map<Integer, List<Integer>> graph = new HashMap<>();
        int N = 1_000_000;
        for (int i = 0; i < N; i++) {
            List<Integer> nbrs = new ArrayList<>();
            nbrs.add((i + 1) % N);
            nbrs.add((i + N - 1) % N);
            // random shortcut
            if (rng.nextInt(10) == 0) {
                nbrs.add(rng.nextInt(N));
            }
            graph.put(i, nbrs);
        }

        BidirectionalBFS solver = new BidirectionalBFS(graph);
        long t0 = System.currentTimeMillis();
        List<Integer> path = solver.shortestPath(0, 500000);
        long t1 = System.currentTimeMillis();
        System.out.println("Path length: " + (path == null ? "N/A" : path.size()));
        System.out.println("Time: " + (t1 - t0) + " ms");
    }
}
```

**Tasks:**
1. BFS từ 2 đầu (source + target), meet-in-the-middle.
2. Reconstruct path gộp 2 nửa (từ source đến meeting node + từ meeting node đến target, đảo nửa sau).
3. Benchmark so với BFS thường: in số nodes visited.

**Test cases:**
- Path ngắn (2 hop) → đúng.
- Không connected (target ở component khác) → null.
- `A == B` → `[A]`.
- Graph nhiều components → xử lý đúng.

**Hints:** dừng khi 1 frontier thăm node mà frontier kia đã thăm; dùng `Set` cho mỗi phía (không dùng queue 2 chiều cùng lúc — chia level); cap fan-out: chỉ lấy `FANOUT_CAP` neighbors đầu tiên.

**Acceptance:** kết quả đúng; visited count giảm ≥ 30% so với BFS thường trên graph test; có log metrics (nodes visited, elapsed ms).

**Extension:** thêm depth limit 10 → cắt sớm; thảo luận production: sharding + cache (PART 7 Case 1).

---

## PART 11 — Staff Engineer Perspective

**Senior cần vững:**
- Viết đúng BFS/DFS (mark-on-enqueue, visited discipline), tính complexity O(V+E), unit test deterministic (sort output, không phụ thuộc HashSet order).

**Staff cần sâu hơn:**
- Chọn biến thể theo hệ quả hệ thống: bidirectional BFS khi cả 2 đầu đã biết; depth cap + fan-out cap; streaming/truncated traversal (đọc adjacency từ disk thay vì load hết RAM).
- Đo bằng metrics (nodes visited, latency p99) thay vì "cảm thấy nhanh".
- Quyết định adjacency list vs graph DB (Neo4j/JanusGraph) khi traversal vượt single-node memory.
- Pattern: traversal là building block của nhiều feature — recommendation, cycle guard in CI, lineage/impact analysis.

**Principal quan tâm chiến lược:**
- Graph là domain model chung đa-team (social, dependency, payments settlement graph).
- Standardized traversal library + SLO thay vì mỗi team tự viết.
- Trade-off tổ chức: graph DB vs ad-hoc adjacency trong RDBMS — chi phí vận hành, hiring, vendor lock-in.
- Đạo đức/impact: recommendation traversal bias (filter bubble) cần governance — BFS gợi ý bạn của bạn = echo chamber.

**Quyết định kiến trúc minh họa — "Trả lời 2-hop trong 100ms ở 100M users":**

| Approach | Trade-off |
|----------|-----------|
| BFS + cap + cache | Đơn giản; stale data 10 phút; p99 OK nếu fan-out cap 5000 |
| Graph DB (Neo4j) | Query linh hoạt; nhưng ops cost cao, hiring khó, vendor lock-in |
| Precompute materialized 2-hop index | Latency thấp nhất (O(1) lookup); nhưng stale data, storage O(V·avg_deg²) —100M users × 500² = quá lớn, phải sample |

Tiêu chí ra quyết định: (1) độ tươi dữ liệu cần bao nhiêu, (2) latency SLO, (3) team có ops capability với graph DB, (4) storage budget. Không gán checklist cứng — nêu trade-off để team tự chọn.

---

## PART 12 — Knowledge Assessment

**KHÔNG hiện đáp án — tự thử trước khi xem gợi ý ở cuối bài.**

### 5 câu hiểu biết

1. Phân biệt tree và graph; vì sao visited bắt buộc với graph nhưng với tree thường không cần?
2. BFS dùng cấu trúc dữ liệu gì? Vì sao BFS cho shortest path trên đồ thị không trọng số?
3. Thứ tự pre/in/post-order của cây này là gì: root=1, trái=2 (3,4), phải=5 — và in-order cho BST cho kết quả gì?
4. Đệ quy DFS khác gì iterative DFS về mặt bộ nhớ; khi nào bắt buộc dùng iterative?
5. Mark-on-enqueue khác mark-on-dequeue thế nào về số lần enqueue tối đa?

### 3 phân tích tình huống

6. API friend-suggestion timeout 2s — phân tích 4 lý do (cycle không visited, fan-out, depth, adjacency load) và cách phát hiện bằng log.
7. CI của team báo "Circular dependency" giữa 2 module — dùng thuật nào xác nhận, và tại sao Kahn's algorithm báo được cả danh sách cycle?
8. DFS đệ quy sập stack trên cây file 500k nodes — chứng minh bound O(h) và sửa bằng iterative; đánh đổi gì?

### 2 thiết kế hệ thống

9. Thiết kế service "dependency impact analysis": khi package X đổi, liệt kê mọi package bị ảnh hưởng — chọn traversal nào, caching, giới hạn, scale 50k packages.
10. Thiết kế crawl 1 tỷ URL trong giới hạn 8GB RAM — chọn BFS vs DFS, cấu trúc visited (Bloom filter?), politeness, và failure recovery khi crawl bị gián đoạn.

### 1 bài tổng hợp

11. Cho đồ thị 10 nodes (kèm hình ASCII/mermaid): chạy tay BFS từ node A (in queue từng bước), DFS (in stack), rút ra 2 bài học định dạng production rules ("luôn mark-on-enqueue", "cần depth cap"...).

---

## PART 13 — Flashcards

1. **Q:** BFS và DFS dùng cấu trúc dữ liệu gì?
   **A:** BFS = queue (FIFO), DFS = stack (LIFO) hoặc call stack đệ quy.

2. **Q:** Tại sao BFS tìm được shortest path trên đồ thị không trọng số?
   **A:** Invariant thăm node theo tầng tăng dần — lần đầu thăm là đường ngắn nhất số cạnh.

3. **Q:** DFS 3-state coloring dùng để làm gì?
   **A:** Phát hiện cycle trong đồ thị có hướng: GRAY = đang trên path hiện tại, BLACK = đã xử lý xong.

4. **Q:** Topological sort bằng DFS cho thứ tự gì?
   **A:** Reverse của DFS post-order (hoặc Kahn's BFS theo indegree = 0).

5. **Q:** Complexity của BFS/DFS trên adjacency list?
   **A:** O(V + E) thời gian, O(V) bộ nhớ visited/queue.

6. **Q:** Khi nào chọn bidirectional BFS?
   **A:** Khi cả 2 đầu đã biết, fan-out lớn, muốn giảm số nodes thăm ~b^(d/2) → 2·b^(d/2).

7. **Q:** Lỗi thường gặp nhất khi duyệt graph?
   **A:** Quên visited → infinite loop với cycle; hoặc mark sai thời điểm → duplicate enqueue.

8. **Q:** DFS đệ quy gặp vấn đề gì với input lớn?
   **A:** StackOverflowError khi chiều sâu O(h) vượt stack; chuyển sang iterative DFS với explicit stack.

9. **Q (bonus):** Vì sao in-order BST cho kết quả sorted?
   **A:** Thăm left → node → right và BST invariant left < node < right.

10. **Q (bonus):** BFS khác level-order của binary tree thế nào?
    **A:** Giống nhau về thứ tự; level-order áp dụng cho tree (không cần visited), BFS là bản tổng quát cho graph.

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- Tree vs graph (tree = graph đặc biệt: connected, acyclic, |E|=|V|-1)
- BFS (queue, level-order, shortest unweighted) vs DFS (stack/call stack, backtracking)
- Visited discipline (bắt buộc với graph, optional với tree)
- Complexity O(V+E) thời gian, O(V) bộ nhớ
- Pre/in/post-order trên binary tree; in-order BST = sorted
- Topological sort (DFS reversed post-order + Kahn's BFS)
- Connected components (outer loop trên mọi nodes)
- Bidirectional BFS (meet-in-the-middle, b^d → 2·b^(d/2))

### Takeaways

1. **BFS = "mỗi bước đều bằng nhau"** → shortest unweighted, level-order, bipartite.
2. **DFS = "đi sâu rồi lùi"** → cấu trúc & cycle, topo, path existence, bottom-up post-order.
3. **Visited là hợp đồng với graph** — không có nó không có độ phức tạp O(V+E).
4. **Recursion đẹp nhưng iterative sống sót với input production** — StackOverflowError là failure mode thật.

### Checklist tự đánh giá

- [ ] Viết lại BFS/DFS từ memory không cần tra.
- [ ] Giải thích được mark-on-enqueue (vì sao enqueue-time, không phải dequeue-time).
- [ ] Hoàn thành Lab 2 (Circular Dependency Detector) đạt acceptance: cả 2 thuật toán cho cùng kết quả.
- [ ] Trả lời được 2 câu thiết kế hệ thống (Part 12 #9, #10) bằng outline rõ ràng.
- [ ] Nêu được 3 tình huống failure + cách phát hiện (cycle/visited, stack overflow, disconnected).
- [ ] Biết khi nào bidirectional BFS (cả 2 đầu đã biết, fan-out lớn, d ≥ 6).
- [ ] Chạy được code PART 3 và đối chiếu expected output.

### Liên kết bài sau

Bài 03 — Sorting and Searching Algorithms sẽ nối tiếp:
- **BST in-order sort** = ứng dụng trực tiếp của DFS in-order (PART 6 Mermaid 4).
- Ý tưởng **"giới hạn search space"** trong binary search = cùng triết lý với early termination trong BFS 2-hop (PART 3).

---

**Nguồn tham chiếu chính thống:**
- CLRS *Introduction to Algorithms* (Cormen, Leiserson, Rivest, Stein) — Chapters 22-24: BFS, DFS, topological sort.
- Oracle Java Docs — `java.util.ArrayDeque` (https://docs.oracle.com/en/java/javase/17/docs/api/java.base/java/util/ArrayDeque.html).
- Oracle Java Docs — `java.util.HashSet`, `java.util.Map`.
- Engineering blog: Google Sitemap/robots.txt crawler documentation; npm package-lock circular dependency errors.

---

*Bài viết thuộc chương trình ULTIMATE SOFTWARE ENGINEERING MASTERY — Stage 01: Computer Science Fundamentals. Bài trước: Data Structures (lesson_01.html) — bài sau: Sorting and Searching (lesson_03.html).*
