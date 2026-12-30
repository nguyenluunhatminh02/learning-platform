# Answer Key — Lesson 02: Trees & Graphs — BFS, DFS

> Nguồn: `lessons/stage-01/lesson_02.html` (Stage 01 — Computer Science Fundamentals).
> Dùng để tự chấm sau khi đã thử — đừng xem trước khi làm.

---

## PHẦN 1 — Đáp án PART 12 (11 câu)

### A. 5 câu hiểu biết

**Q1 — Phân biệt tree và graph; vì sao visited bắt buộc với graph nhưng với tree thường không cần?**

- **Tree** là trường hợp đặc biệt của graph: vô hướng, connected, không cycle, `|E| = |V| − 1`, có cấu trúc parent→child rõ ràng. Khi duyệt ta chỉ đi từ parent xuống child — không có edge "ngang" hay "lên", nên không thể revisit → **visited optional** (thường chỉ cần nhớ parent để không quay lại).
- **Graph** generic: có thể có cycle (`A ↔ B`), có thể disconnected. Không có visited → BFS/DFS loop vô hạn giữa 2 node của cycle → **visited bắt buộc**. visited chính là "hợp đồng" khiến mỗi node được thăm đúng 1 lần, từ đó mới có complexity `O(V+E)`.

**Q2 — BFS dùng cấu trúc dữ liệu gì? Vì sao BFS cho shortest path trên đồ thị không trọng số?**

- BFS = **queue FIFO** (Java: `ArrayDeque`); DFS = **stack LIFO** hoặc call stack đệ quy.
- **Invariant của BFS:** dequeue mọi node ở distance `d` xong mới tới node distance `d+1` → **lần đầu thăm một node = đường ngắn nhất tính theo số cạnh** (mọi edge weight = 1). Đây cũng là lý do BFS thay Dijkstra được khi đồ thị không trọng số (PART 7 Case 4).

**Q3 — Thứ tự pre/in/post-order của cây root=1, trái=2 (3,4), phải=5? In-order trên BST cho kết quả gì?**

- **Pre-order** (root → left → right): `1, 2, 3, 4, 5`
- **In-order** (left → root → right): `3, 2, 4, 1, 5`
- **Post-order** (left → right → root): `3, 4, 2, 5, 1`
- Trên **BST thật**, in-order luôn cho kết quả **tăng dần (sorted)** nhờ invariant `left < node < right` — đây là cầu nối sang Lesson 03 (Sorting & Searching). Lưu ý: cây mẫu trong bài *không phải* BST (in-order không tăng dần).

**Q4 — Đệ quy DFS khác gì iterative DFS về bộ nhớ; khi nào bắt buộc dùng iterative?**

- **Đệ quy:** frame trên **call stack O(h)** → `StackOverflowError` khi `h` vượt stack mặc định (~1 MB, khoảng `10^5` frame).
- **Iterative:** explicit stack (`ArrayDeque`) trên **heap O(h)** — kiểm soát được kích thước, dễ thêm depth limit/state giữa chừng.
- **Bắt buộc iterative khi:** input production lớn (cây/depth `≥ 10^5`), cần depth cap, hoặc cần chèn logic phức tạp giữa chừng mà đệ quy không gọn.

**Q5 — Mark-on-enqueue khác mark-on-dequeue thế nào về số lần enqueue tối đa?**

- **Mark-on-enqueue** (đánh dấu NGAY khi enqueue): mỗi node vào queue **≤ 1 lần** → queue tối đa `O(V)`; chặn duplicate khi nhiều node cùng enqueue cùng 1 neighbor (ví dụ `D` trong bài bị enqueue từ cả `B` và `C`).
- **Mark-on-dequeue:** node có thể bị enqueue nhiều lần → worst case `O(V+E)` phần tử queue, tốn memory. Code ngắn hơn nhưng **chỉ hợp cho demo/tree** — production luôn dùng mark-on-enqueue.

### B. 3 câu phân tích tình huống

**Q6 — API friend-suggestion timeout 2s: 4 lý do + cách phát hiện bằng log.**

| # | Lý do | Cơ chế | Phát hiện bằng log/metric |
|---|-------|--------|---------------------------|
| 1 | Quên visited / mark-on-dequeue sai | Cycle `A↔B` revisit + duplicate enqueue → queue phình | log max queue size, `visitedCount` > `graph.size()`, timeout không có progress |
| 2 | Fan-out quá lớn | Node 5000–10K friends → expand số neighbor khổng lồ | log `neighborsExpanded` phân vị p99 theo node |
| 3 | Không cap depth | DFS mù / BFS không `d >= 2 continue` → duyệt lan xa component | log `maxDepthReached`, số node theo depth histogram |
| 4 | Adjacency load | Load full neighbor list / graph từ DB-disk mỗi request | log thời gian load adjacency (ms) tách riêng với traversal time |

**Cách chẩn đoán:** tách latency theo phase (`load adjacency` vs `traverse` vs `serialize`), log `nodes visited/total`, bật sampling stack khi timeout. Fix ứng với PART 7 Case 1: fan-out cap 5000 + depth cap 2 + early stop 20 kết quả + cache TTL.

**Q7 — CI báo "Circular dependency" giữa 2 module: dùng thuật nào xác nhận; Kahn's báo được gì khác DFS 3-state?**

- **Xác nhận:** chạy **DFS 3-state coloring** (WHITE/GRAY/BLACK): node GRAY = đang trên path hiện tại; gặp lại node GRAY → có cycle, reconstruct path từ stack → báo cụ thể `a → b → c → a`.
- **Kahn's algorithm (BFS + indegree):** xử lý hết mà **còn node `indegree > 0`** → đồ thị có cycle. Khác DFS 3-state ở chỗ: Kahn's chỉ kết luận *"có cycle / tập node dính líu"* — **không cho đường cycle cụ thể**; đổi lại thứ tự ổn định (deterministic) và cũng dùng được làm topo sort. DFS 3-state cho **cycle path ngay** nhưng thứ tự phụ thuộc adjacency order.

**Q8 — DFS đệ quy sập stack trên cây file 500k nodes: chứng minh bound O(h) và sửa; đánh đổi gì?**

- **Chứng minh O(h):** đệ quy DFS chỉ tốn bộ nhớ cho frames trên đường từ root tới node hiện tại — depth = chiều cao `h`. Cây file lệch (thư mục sâu) → `h` có thể ~500k; mỗi frame Java ~vài chục bytes + return address → `500k × >1KB` vượt default stack ~1MB → `StackOverflowError`. (Trung bình cây đầy `h ≈ log n` thì không sao, nhưng worst case đường thẳng.)
- **Sửa:** iterative DFS với explicit stack (`ArrayDeque`), mark-on-push, có thể thêm `maxDepth`.
- **Đánh đổi:** code dài hơn, mất sự gọn tự nhiên của đệ quy, tự quản lý stack/manual state — bù lại: an toàn với input bất kỳ, kiểm soát được memory, thêm limit/metrics được.

### C. 2 câu thiết kế hệ thống

**Q9 — Service "dependency impact analysis": package X đổi → liệt kê mọi package bị ảnh hưởng.**

Outline trả lời:
1. **Traversal:** xây **reverse graph** (`dep → [người phụ thuộc dep]`) một lần khi khởi động; từ X chạy **BFS trên reverse edges** (impact lan ra theo tầng — đếm được "affected ở hop k"). DFS post-order cũng được nếu cần thứ tự ảnh hưởng sâu trước.
2. **Complexity:** `O(V+E)` mỗi query — với 50k packages và vài edges/package hoàn toàn chạy single-node (không cần graph DB).
3. **Caching:** cache impact-set theo (package, graph-version) + TTL; invalidate khi dependency graph đổi (CI hook).
4. **Giới hạn:** depth cap (ví dụ 10), pagination output, timeout per query; nếu repo khổng lồ → precompute impact index định kỳ.
5. **Scale 50k:** adjacency list in-memory (~vài MB) là đủ; điểm cần optimize là incremental rebuild, không phải traversal.

**Q10 — Crawl 1 tỷ URL trong 8GB RAM: BFS vs DFS, visited, politeness, recovery.**

1. **BFS theo depth** (không phải DFS): ưu tiên trang quan trọng (depth 0–1 trước), frontier theo tầng dễ checkpoint/politeness theo domain; DFS chỉ hợp khi purpose là "đi sâu một nhánh" (research crawl).
2. **Visited:** 1 tỷ URL không vừa RAM bằng `HashSet` → **Bloom filter** ~10 bits/key ≈ **1.25 GB** (1% false positive — chấp nhận được vì chỉ gây crawl lại 1 URL, không sai kết quả nghiêm trọng) + disk-backed URL set cho dedup chính xác khi cần.
3. **Politeness:** delay per-domain (1 req/s/domain), robots.txt, token bucket per host.
4. **Failure recovery:** **checkpoint frontier ra đĩ định kỳ** (mỗi N trang) + visited snapshot; idempotent enqueue (re-check Bloom/dedup khi resume) → crawler chết bật lại từ checkpoint, không crawl lại từ đầu; mark-on-enqueue tránh frontier phình duplicate.

### D. 1 bài tổng hợp

**Q11 — Chạy tay BFS/DFS trên đồ thị mẫu + 2 production rules.**

Dùng đúng đồ thị step-table của PART 6: `A→B, A→C, B→D, C→D, C→E` (từ A):

- **BFS (queue FIFO):**

  | Step | Action | Queue | Visited |
  |------|--------|-------|---------|
  | 0 | init | `[A]` | `{A}` |
  | 1 | dequeue A → expand B, C | `[B, C]` | `{A,B,C}` |
  | 2 | dequeue B → expand D | `[C, D]` | `{A,B,C,D}` |
  | 3 | dequeue C → D skip (đã visited), expand E | `[D, E]` | `{A,B,C,D,E}` |
  | 4 | dequeue D (d=2, skip expand) | `[E]` | — |
  | 5 | dequeue E (d=2, skip) | `[]` | done |

- **DFS (stack LIFO, mark-on-push, push phải trước):**

  | Step | Action | Stack | Visited |
  |------|--------|-------|---------|
  | 0 | init push+mark A | `[A]` | `{A}` |
  | 1 | pop A, push+mark C, B | `[C, B]` | `{A,B,C}` |
  | 2 | pop B, push+mark D | `[C, D]` | `{A,B,C,D}` |
  | 3 | pop D (không còn nbr chưa visited) | `[C]` | `{A,B,C,D}` |
  | 4 | pop C, push+mark E (D visited) | `[E]` | `{A,B,C,D,E}` |
  | 5 | pop E | `[]` | done |

- **2 production rules rút ra:**
  1. **"Luôn mark-on-enqueue"** — đánh dấu visited NGAY khi enqueue, không phải khi dequeue: chặn duplicate enqueue (`D` bị enqueue từ cả B và C nếu mark muộn) và chống infinite loop với cycle.
  2. **"Luôn cap depth + fan-out + early stop"** — traversal không giới hạn là lỗi production (queue OOM, timeout); depth cap, fan-out cap (5000), dừng khi đủ kết quả là bắt buộc với graph user-controlled.

---

## PHẦN 2 — Labs PART 10: gợi ý/đáp án chi tiết + rubric

### Lab 1 — Maze Solver (BFS) — ~40 phút

**Ý tưởng giải (theo đúng 3 tasks của bài):**

1. Tìm vị trí `S`, `G`; `dist[][]` init −1, `parent[][]`; enqueue `S` với `dist=0`, **mark visited khi enqueue**; mỗi lượt dequeue `(r,c)` thử 4 hướng `DR/DC`, kiểm tra biên `0 ≤ r < rows && 0 ≤ c < cols`, ô khác `#`, chưa visited → mark + `dist+1` + `parent = (r,c)`.
2. Reconstruct: từ `G` đi ngược `parent[r][c]` (flatten `r*cols + c`) về `S`, rồi reverse list.
3. Nếu dequeue hết mà chưa tới `G` → trả `null` (no path). `S == G` → path `[[S]]`, 0 steps.

**Đáp án expected cho maze mẫu trong bài** (đã tính bằng BFS thật):

```
Steps: 18
Path length: 19
```

Đường ngắn nhất: đi xuống cột 0 từ `S(0,0)` → `(9,0)`, rồi rẽ phải dọc hàng 9 → `G(9,9)`. (9 bước xuống + 9 bước sang = 18.)

**Test cases — đáp án:**

| Test | Kết quả |
|------|---------|
| Maze có đường duy nhất (mẫu) | Steps = 18, Path length = 19 |
| `S` bị bao bởi `#` | `null` → in "No path" |
| Maze 1×1 (`S=G`) | Steps = 0, Path length = 1 |

**Extension (DFS so sánh):** DFS cho path *đúng nhưng không tối ưu* — thường dài hơn 18 steps (đi zigzag tùy adjacency order), minh họa trade-off: BFS = shortest, DFS = memory O(h) nhưng không shortest.

**Rubric Lab 1 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|----------|------|----------------|
| **Functional** | 50 | 3/3 test pass (đường mẫu = 18 steps; no-path → `null`; 1×1 → 0); path reconstruct đúng từng ô |
| **Performance** | 25 | `O(rows×cols)` — mark-on-enqueue, không revisit; chạy < 10ms với 10×10 (chuẩn bị sẵn cho grid 1000×1000) |
| **Code quality** | 25 | Mark-on-enqueue đúng chỗ; boundary check trước enqueue; dùng `parent`/`dist` flatten nhất quán; không magic number; đọc được, có comment hướng 4 hướng |

### Lab 2 — Circular Dependency Detector — ~50 phút *(Lab bắt buộc theo checklist PART 14)*

**Ý tưởng giải:**

1. **`hasCycle()` — DFS 3-state:** map màu WHITE→GRAY (vào current path) →BLACK (xong). Với node `u`: nếu GRAY → **reconstruct cycle** từ path stack từ vị trí `u` tới `u` (vd `["a","b","c","a"]`); nếu WHITE → DFS neighbors; khi thoát đặt BLACK. Duyệt mọi node (xử lý disconnected). Self-loop `a→a`: DFS tại `a` thấy neighbor `a` đang GRAY → `["a","a"]`.
2. **`topoSort()` — Kahn's:** đếm indegree mọi node, enqueue node indegree=0 (với `TreeMap` → xử lý theo thứ tự key sắp sẵn = deterministic), dequeue → thêm vào order, giảm indegree neighbors, node nào về 0 thì enqueue. Hết mà còn node `indegree > 0` → có cycle → trả `null`.

**Đáp án expected cho 3 test trong starter code:**

| Test | `hasCycle()` | `topoSort()` |
|------|--------------|--------------|
| DAG 5 nodes (`app→lib,util; lib→util; test→app; docs`) | `null` | một topo hợp lệ; với xử lý sorted (TreeMap + queue theo key): `[docs, test, app, lib, util]` — mọi đáp án khác cũng đúng nếu là topo hợp lệ (vd `[test, docs, app, lib, util]`) |
| Cycle `a→b→c→a` | `["a","b","c","a"]` | `null` |
| Self-loop `a→a` | `["a","a"]` | `null` |

**Đối chiếu 2 thuật toán (acceptance chính):** cả DFS 3-state và Kahn's phải **cùng kết luận** cycle/no-cycle trên mọi test. (Lưu ý hướng edge: `u → v` nghĩa là `u` phụ thuộc `v`; topo order theo đúng hướng edge = thứ tự "trước khi phụ thuộc" — nếu in "thứ tự cài đặt" (deps trước) thì reverse list lại. Ghi rõ convention mình chọn trong code là đạt.)

**Test cases — đáp án:**

| Test | Kết quả |
|------|---------|
| DAG 5 nodes | cycle = `null`; topo = 1 trong các thứ tự hợp lệ |
| `a→b→c→a` | `["a","b","c","a"]` |
| Self-loop `a→a` | `["a","a"]` |
| Graph rời rạc (DAG + cycle ở component khác) | vẫn phát hiện cycle component lẻ (outer loop mọi node) |

**Extension:** in "thứ tự cài đặt" = reverse topo order; cả 2 thuật toán `O(V+E)`.

**Rubric Lab 2 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|----------|------|----------------|
| **Functional** | 50 | 4/4 test pass; cycle path chính xác (đúng thứ tự + lặp đầu); self-loop đúng; 2 thuật toán đồng nhất kết luận; xử lý disconnected |
| **Performance** | 25 | Đúng `O(V+E)` mỗi thuật toán (không duyệt lại node BLACK; Kahn's giảm indegree đúng 1 lần/edge); 50k nodes chạy < 1s |
| **Code quality** | 30 | 3-state coloring đúng (GRAY chỉ trên current path, unmark/BLACK khi thoát); `TreeMap`/sort → deterministic output (test không flaky); đặt tên WHITE/GRAY/BLACK rõ; tách hàm `hasCycle`/`topoSort` sạch |

### Lab 3 — Shortest Path 2 user (Bidirectional BFS) — ~45 phút

**Ý tưởng giải:**

1. **Meet-in-the-middle:** 2 frontier (Set + parent map riêng cho mỗi phía), xen kẽ mở level của phía **nhỏ hơn trước** (tiết kiệm visits). Dừng khi node vừa dequeue đã nằm trong visited của phía kia → `meetingNode`.
2. **Reconstruct:** path = `source → … → meetingNode` (parent map phía source) + `meetingNode → … → target` (parent map phía target, **đảo nửa sau**).
3. **Guards:** `A == B` → `[A]`; quá `MAX_HOPS=10` hoặc 2 phía không gặp → trả `null` ("not connected within 10 hops"); fan-out cap: chỉ lấy `FANOUT_CAP = 5000` neighbor đầu tiên.
4. **Benchmark:** chạy thêm `shortestPathUnidirectional` cùng input, log `nodes visited` + `elapsed ms` cả 2.

**Đáp án expected (graph synthetic 1M nodes ring + 10% random shortcut, seed 42, `0 → 500000`):**

- Path tồn tại (ring luôn connected), độ dài ~vài nghìn hop nhờ random shortcut; in `Path length` + `Time ... ms`.
- **Acceptance:** bidirectional visited count **giảm ≥ 30%** so với BFS thường (thường giảm nhiều hơn — lý thuyết `b^d` → `2·b^(d/2)`); phải in log cả2 số để đối chiếu.

**Test cases — đáp án:**

| Test | Kết quả |
|------|---------|
| Path 2 hop (graph nhỏ tự dựng) | đúng path, visited < BFS thường |
| Target ở component khác | `null` |
| `A == B` | `[A]` |
| Graph nhiều components | không nhầm component, kết quả nhất quán |

**Extension:** depth limit 10 cắt sớm; thảo luận production (sharding + cache, PART 7 Case 1).

**Rubric Lab 3 (100 điểm):**

| Tiêu chí | Điểm | Tiêu chí đạt |
|----------|------|----------------|
| **Functional** | 40 | 4/4 test pass; path gộp 2 nửa đúng thứ tự (nửa sau đảo); `A==B`, disconnected, multi-component đúng |
| **Performance** | 30 | Visited count giảm **≥ 30%** vs BFS thường trên graph test; log đầy đủ `nodes visited` + `elapsed ms` cho cả 2 chế độ; fan-out cap 5000 + MAX_HOPS=10 có hiệu lực |
| **Code quality** | 30 | Level-synchronous (mỗi vòng mở đúng 1 level mỗi phía, hoặc phía nhỏ hơn); không dùng 1 queue chung 2 chiều; constants (`FANOUT_CAP`, `MAX_HOPS`) đặt tên; code có thể benchmark lại được |

---

## PHẦN 3 — Ước lượng thời gian làm từng phần

| Hạng mục | Thời gian | Ghi chú |
|----------|-----------|---------|
| Đọc bài (PART 1–9, 11, 13–14) | ~40 phút | theo callout đầu bài |
| Lab 1 — Maze Solver | ~40 phút | nhập môn, làm nóng BFS |
| Lab 2 — Circular Dependency Detector | ~50 phút | **lab bắt buộc** (checklist PART 14) |
| Lab 3 — Shortest Path bidirectional | ~45 phút | production-grade, làm thêm |
| Assessment PART 12 (11 câu) | ~30 phút | |
| **Tổng đề xuất (đọc + 3 lab + assessment)** | **~3 giờ** | |
| **Tuyến tối thiểu** (đọc + Lab 2 + assessment) | **~2 giờ** | đủ điều kiện pass checklist |

Lưu ý: callout đầu bài ước lượng 90–120 phút cho "code lab 50'" — đó là budget cho **lab chính (Lab 2)**; làm cả 3 lab sẽ vượt, học viên tự chọn theo mục tiêu.

---

## PHẦN 4 — Đáp án nhanh câu tự kiểm trong bài

### Flashcards PART 13 (tự kiểm nhanh — đối chiếu với đáp án đầy đủ)

1. BFS = **queue (FIFO)**; DFS = **stack (LIFO)** hoặc call stack đệ quy.
2. BFS shortest path unweighted vì **invariant thăm theo tầng tăng dần** → lần đầu thăm = đường ngắn nhất số cạnh.
3. DFS 3-state coloring → **detect cycle đồ thị có hướng**: GRAY = đang trên path, BLACK = xong.
4. Topo bằng DFS = **reverse DFS post-order**; hoặc Kahn's BFS theo indegree = 0.
5. BFS/DFS trên adjacency list: **`O(V+E)` thời gian, `O(V)` bộ nhớ** visited/queue.
6. Bidirectional BFS khi **cả 2 đầu đã biết, fan-out lớn, d lớn** → `b^d` xuống `2·b^(d/2)`.
7. Lỗi thường nhất: **quên visited → infinite loop với cycle**; hoặc **mark sai thời điểm → duplicate enqueue**.
8. DFS đệ quy với input lớn → **StackOverflowError** (depth O(h) vượt stack) → chuyển **iterative DFS explicit stack**.
9. In-order BST sorted vì **thăm left → node → right** + invariant `left < node < right`.
10. Level-order của binary tree **giống BFS về thứ tự**; level-order cho tree (không cần visited), BFS là bản tổng quát cho graph.

### Checklist PART 14 — đáp án nhanh từng mục

| ☑ Checklist | Đáp án nhanh |
|-------------|--------------|
| Viết lại BFS/DFS từ memory | BFS: init queue+visited+dist, mark-on-enqueue, loop dequeue/expand, `d>=2 continue`; DFS iterative: stack push+mark, pop, push neighbors chưa visited. (Xem PART 3 + step-tables PART 6.) |
| Giải thích mark-on-enqueue | Đánh dấu **khi enqueue** → mỗi node ≤ 1 lần vào queue (O(V)), chặn duplicate từ nhiều parent; mark-on-dequeue → `D` enqueue 2 lần (từ B và C), queue O(V+E) |
| Lab 2 đạt acceptance | DFS 3-state và Kahn's **cùng kết luận** cycle/no-cycle; cycle path chính xác `["a","b","c","a"]`, self-loop `["a","a"]` (đáp án chi tiết Lab 2 phía trên) |
| Trả lời 2 câu thiết kế (#9, #10) | #9: reverse graph + BFS impact, cache theo graph-version, depth cap, 50k single-node đủ. #10: BFS depth-first-priority, Bloom filter ~1.25GB cho 1B URL, politeness/domain, checkpoint frontier định kỳ để resume |
| 3 failure + cách phát hiện | (1) cycle không visited → timeout/`visitedCount` bất thường; (2) stack overflow → `StackOverflowError` trace; (3) disconnected → chỉ thăm 1 component, fix outer loop mọi node |
| Khi nào bidirectional BFS | Cả 2 đầu đã biết, fan-out lớn, **d ≥ 6** → giảm `b^d` còn `2·b^(d/2)` |
| Chạy được code PART 3 | Expected output Java 17: `BFS visited 5/10 nodes` / `Suggestions for A (2-hop): [D, E]` / `DFS visited (depth<=2): [A, B, D, C, E] count=5` |
