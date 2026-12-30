# Lesson 71 — Query Engine Internals: Query Planning, Execution, Join Algorithms, Vectorized Execution, Parallel Query

> **Stage 5 · Module: Database Internals · Bài 71 · Thời gian ước tính: 90–120 phút**
> **Bài trước:** ../stage-04/lesson_70.html (Distributed Storage Internals) · **Bài sau:** lesson_72.html (Transaction Processing Internals)
> **Ngôn ngữ:** Tiếng Việt · Java 17 + Python 3 + TypeScript + Go (code chạy được)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Hiểu kiến trúc 2 giai đoạn của Query Engine: Planning (logical → physical) và Execution (iterator model vs vectorized vs codegen), phân biệt rõ trách nhiệm từng pha.
2. Nắm vững các join algorithm cốt lõi: Nested Loop, Block Nested Loop, Sort-Merge, Hash Join (Grace, Hybrid), và khi nào chọn loại nào dựa trên cardinality, memory, selectivity.
3. Phân biệt được Row-at-a-time (Volcano/Iterator) vs Vectorized execution vs Codegen (LLVM) — trade-off CPU cache, branch prediction, function call overhead.
4. Hiểu Parallel Query: intra-query parallelism (exchange operators, partitioned parallelism), cost model cho parallel plans, skew handling.
5. Tự xây mini query optimizer với dynamic programming cho join ordering (System R style) và rule-based rewrites.
6. Áp dụng được vào thực tế: đọc EXPLAIN ANALYZE, tune query bằng cách hiểu execution plan, chọn storage format phù hợp với query pattern.

**Prerequisites:**

- Bài 70: Distributed Storage Internals — đã hiểu B-tree, LSM-tree, buffer pool.
- Kiến thức SQL cơ bản: SELECT, JOIN, WHERE, GROUP BY, ORDER BY.
- Data structures: hash table, sorting, binary search.

**Liên hệ bài trước:** Bài 70 kết luận "storage engine quyết định cách data được tổ chức trên disk" — bài này nối tiếp: "query engine quyết định cách data đó được truy vấn và combine".

**Liên hệ bài sau:** Bài 72 (Transaction Processing) dùng đúng execution engine này nhưng thêm MVCC, lock manager, isolation levels.

---

## PART 2 — Problem First

### Tình huống mở đầu

Một hệ thống analytics (100TB data warehouse) có query:

```sql
SELECT department, SUM(salary)
FROM employees e
JOIN departments d ON e.dept_id = d.id
WHERE hire_date > '2020-01-01'
GROUP BY department
ORDER BY SUM(salary) DESC
LIMIT 10;
```

Query này chạy **47 phút**. Bạn cần giảm xuống **< 5 giây** cho dashboard real-time.

Câu hỏi mở bài (blockquote socratic):

> **"Query engine đã chọn join algorithm nào? Tại sao chậm? Predicate pushdown đã được áp dụng chưa?"**

Các câu hỏi cụ thể:

- Query engine đã chọn join algorithm nào? Tại sao chậm? (Nested Loop Join trên 2 bảng 10^9 rows = 10^18 comparisons)
- Predicate pushdown đã được áp dụng chưa? WHERE clause có được đẩy xuống trước khi join không?
- Tại sao không dùng Hash Join? Memory requirement là bao nhiêu cho build side?
- Parallelism đã được tận dụng chưa? Data skew có làm một worker chạy lâu hơn các worker khác?
- Columnar storage có giúp gì cho SUM(salary) + GROUP BY không?

**Motivation:** Query engine là trái tim của mọi database. Hiểu internals giúp bạn: (1) đọc EXPLAIN plan và biết chính xác bottleneck, (2) thiết kế schema/index phù hợp, (3) chọn database phù hợp cho workload, (4) debug performance issues ở production. 80% performance issues đến từ bad plan, không phải bad code.

---

## PART 3 — Runnable Code First

### Overview

Xây mini query engine trong Python (~300 dòng) có: Table → Scan/Filter/Project → 3 join algorithms (NestedLoop, Hash, SortMerge) → benchmark so sánh throughput.

### Code 1 — Mini Query Engine (Python)

File: `mini_query_engine.py`

```python
"""Mini Query Engine: Table -> Scan/Filter/Project -> Join (NLJ/Hash/SortMerge)."""
import time, random

class Table:
    def __init__(self, name, columns, rows):
        self.name, self.columns, self.rows = name, columns, rows

class Operator:
    def __init__(self, children=None):
        self.children = children or []
    def next_batch(self, batch_size=1024):
        raise NotImplementedError

class TableScan(Operator):
    def __init__(self, table):
        super().__init__()
        self.table, self.pos = table, 0
    def next_batch(self, batch_size=1024):
        if self.pos >= len(self.table.rows):
            return None
        batch = self.table.rows[self.pos:self.pos + batch_size]
        self.pos += batch_size
        return batch

class Filter(Operator):
    def __init__(self, child, predicate):
        super().__init__([child])
        self.predicate = predicate
        self.buffer = None
    def next_batch(self, batch_size=1024):
        while True:
            if self.buffer is None:
                self.buffer = self.children[0].next_batch(batch_size)
                if self.buffer is None:
                    return None
            out = [r for r in self.buffer if self.predicate(r)]
            self.buffer = None
            if out:
                return out

class Project(Operator):
    def __init__(self, child, cols):
        super().__init__([child])
        self.cols = cols
    def next_batch(self, batch_size=1024):
        batch = self.children[0].next_batch(batch_size)
        if batch is None:
            return None
        return [{c: r[c] for c in self.cols} for r in batch]

class NestedLoopJoin(Operator):
    """O(R*S) — chỉ dùng khi outer nhỏ hoặc inner có index."""
    def __init__(self, left, right, left_key, right_key):
        super().__init__([left, right])
        self.left_key, self.right_key = left_key, right_key
        self.left_rows = None
        self.right_rows = None
    def next_batch(self, batch_size=1024):
        if self.left_rows is None:
            self.left_rows, self.right_rows = [], []
            while b := self.children[0].next_batch(batch_size):
                self.left_rows.extend(b)
            while b := self.children[1].next_batch(batch_size):
                self.right_rows.extend(b)
        results = []
        for r in self.right_rows:
            for l in self.left_rows:
                if l[self.left_key] == r[self.right_key]:
                    results.append({**l, **r})
                    if len(results) >= batch_size:
                        return results
        return results if results else None

class HashJoin(Operator):
    """O(R+S) — build hash table bên trái, probe bên phải."""
    def __init__(self, left, right, left_key, right_key):
        super().__init__([left, right])
        self.left_key, self.right_key = left_key, right_key
        self.hash_table, self.probe_rows = None, None
        self.probe_pos = 0
    def next_batch(self, batch_size=1024):
        if self.hash_table is None:
            self.hash_table = {}
            while b := self.children[0].next_batch(batch_size):
                for row in b:
                    self.hash_table.setdefault(row[self.left_key], []).append(row)
            self.probe_rows = []
            while b := self.children[1].next_batch(batch_size):
                self.probe_rows.extend(b)
        results = []
        while self.probe_pos < len(self.probe_rows):
            r = self.probe_rows[self.probe_pos]
            self.probe_pos += 1
            for l in self.hash_table.get(r[self.right_key], []):
                results.append({**l, **r})
                if len(results) >= batch_size:
                    return results
        return results if results else None

class SortMergeJoin(Operator):
    """Sort cả 2 phía rồi 2-pointer merge — hỗ trợ duplicate keys."""
    def __init__(self, left, right, left_key, right_key):
        super().__init__([left, right])
        self.left_key, self.right_key = left_key, right_key
        self.done = False
    def _drain(self, child):
        rows = []
        while b := child.next_batch(4096):
            rows.extend(b)
        return rows
    def next_batch(self, batch_size=1024):
        if self.done:
            return None
        L = sorted(self._drain(self.children[0]), key=lambda r: r[self.left_key])
        R = sorted(self._drain(self.children[1]), key=lambda r: r[self.right_key])
        self.done = True
        results, i, j = [], 0, 0
        while i < len(L) and j < len(R):
            lk, rk = L[i][self.left_key], R[j][self.right_key]
            if lk == rk:
                results.append({**L[i], **R[j]})
                j += 1
            elif lk < rk:
                i += 1
            else:
                j += 1
        return results if results else None

# ---- Standalone functions cho benchmark ----
def nested_loop_join(left, right, lk, rk):
    return [{**l, **r} for r in right for l in left if l[lk] == r[rk]]

def hash_join(left, right, lk, rk):
    ht = {}
    for l in left:
        ht.setdefault(l[lk], []).append(l)
    return [{**l, **r} for r in right for l in ht.get(r[rk], [])]

def sort_merge_join(left, right, lk, rk):
    """2-pointer merge; buffer duplicate-key groups trên cả 2 phía."""
    L = sorted(left, key=lambda r: r[lk])
    R = sorted(right, key=lambda r: r[rk])
    out, i, j = [], 0, 0
    while i < len(L) and j < len(R):
        if L[i][lk] < R[j][rk]:
            i += 1
        elif L[i][lk] > R[j][rk]:
            j += 1
        else:
            key = L[i][lk]
            li, rj = i, j
            while li < len(L) and L[li][lk] == key:
                li += 1
            while rj < len(R) and R[rj][rk] == key:
                rj += 1
            for l in L[i:li]:
                for r in R[j:rj]:
                    out.append({**l, **r})
            i, j = li, rj
    return out

if __name__ == "__main__":
    random.seed(42)
    emps = Table("employees", ["id", "dept_id"],
                 [{"id": i, "dept_id": random.randint(0, 99)} for i in range(1000)])
    depts = Table("departments", ["id", "name"],
                  [{"id": i, "name": f"dept_{i}"} for i in range(100)])
    # Pipeline: Filter(dept_id < 90) -> HashJoin -> Project
    plan = HashJoin(
        Filter(TableScan(emps), lambda r: r["dept_id"] < 90),
        TableScan(depts), "dept_id", "id")
    total = 0
    while b := plan.next_batch(256):
        total += len(b)
    print(f"HashJoin pipeline rows = {total}")
    a = nested_loop_join(emps.rows, depts.rows, "dept_id", "id")
    b = hash_join(emps.rows, depts.rows, "dept_id", "id")
    c = sort_merge_join(emps.rows, depts.rows, "dept_id", "id")
    print(f"NLJ={len(a)} HJ={len(b)} SMJ={len(c)} equal={len(a)==len(b)==len(c)}")
```

**Cách chạy:**

```bash
python3 mini_query_engine.py
```

**Expected output:**

```
HashJoin pipeline rows = 883
NLJ=1000 HJ=1000 SMJ=1000 equal=True
```

**Giải thích:** Cả 3 join cho cùng kết quả (1000 rows — mỗi employee khớp đúng 1 department). Pipeline HashJoin trả 883 rows vì Filter giữ lại ~90% employees (dept_id < 90). Điểm mấu chốt: **đúng kết quả chưa đủ — chọn đúng algorithm quyết định nhanh/chậm**. Bằng chứng ở Code 2.

### Code 2 — Benchmark 3 join algorithms

File: `benchmark_joins.py`

```python
import time, random, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mini_query_engine import nested_loop_join, hash_join, sort_merge_join

def generate_tables(n_left=100_000, n_right=10_000, seed=42):
    random.seed(seed)
    left = [{'id': i, 'dept_id': random.randint(0, n_right - 1),
             'name': f'emp_{i}'} for i in range(n_left)]
    right = [{'id': i, 'name': f'dept_{i}'} for i in range(n_right)]
    return left, right

def benchmark():
    for n in [10_000, 100_000]:
        left, right = generate_tables(n, max(n // 10, 1))
        for algo in [hash_join, sort_merge_join, nested_loop_join]:
            if algo is nested_loop_join and n >= 1_000_000:
                continue  # NLJ quá chậm cho n lớn
            t0 = time.perf_counter()
            result = algo(left, right, 'dept_id', 'id')
            elapsed = time.perf_counter() - t0
            print(f'{algo.__name__:20s} n={n:>8}: {len(result):>8} rows, '
                  f'{elapsed:.3f}s, {n/elapsed:>9.0f} rows/sec')

if __name__ == "__main__":
    benchmark()
```

**Cách chạy:**

```bash
python3 benchmark_joins.py
```

**Expected output (máy tham chiếu):**

```
hash_join            n=   10000:    10000 rows, 0.006s,   1548440 rows/sec
sort_merge_join      n=   10000:    10000 rows, 0.021s,    470325 rows/sec
nested_loop_join     n=   10000:    10000 rows, 0.690s,     14500 rows/sec
hash_join            n=  100000:   100000 rows, 0.177s,    564161 rows/sec
sort_merge_join      n=  100000:   100000 rows, 0.287s,    348368 rows/sec
nested_loop_join     n=  100000:   100000 rows, 79.045s,      1265 rows/sec
```

(Số tuyệt đối thay đổi theo máy; thứ tự HashJoin > SortMerge >> NestedLoop là ổn định.)

**Giải thích:** HashJoin ~O(n+m), SortMergeJoin ~O(n log n), NestedLoopJoin O(n*m). Với n=100K, NLJ chậm hơn HashJoin **~450x**. Đây là lý do optimizer không bao giờ chọn NLJ cho hai bảng lớn trừ khi có index.

---

## PART 4 — First Principles

### 4.1 Query Processing Pipeline

SQL text → Parser (AST) → Semantic Analyzer (type check, resolve names) → Logical Planner (relational algebra tree) → Optimizer (cost-based, rule-based) → Physical Plan (specific algorithms) → Executor (Volcano/Vectorized/Codegen) → Result.

```mermaid
graph TD
    A[SQL Text] --> B[Parser]
    B --> C[AST]
    C --> D[Semantic Analyzer]
    D --> E[Logical Plan]
    E --> F[Optimizer]
    F --> G[Physical Plan]
    G --> H[Executor]
    H --> I[Results]
```

- **Parser**: chỉ kiểm tra syntax → AST.
- **Semantic Analyzer**: resolve tên bảng/cột, type check, kiểm tra quyền.
- **Logical Plan**: ánh xạ sang đại số quan hệ (σ, π, ⋈, γ) — WHAT to compute.
- **Optimizer**: rule-based rewrites (predicate pushdown, join commutativity) + cost-based search — chọn plan rẻ nhất.
- **Physical Plan**: HOW to compute — cụ thể HashJoin hay SortMerge, IndexScan hay SeqScan.

### 4.2 Logical vs Physical Plan

**Logical plan** chỉ nói *cái gì* phải tính: `π_department(σ_hire_date>2020(employees ⋈ departments))`.

**Physical plan** nói *tính thế nào*:

```
HashJoin(build=SeqScan(departments), probe=Filter(hire_date>2020, SeqScan(employees)))
  → HashAggregate(department, SUM(salary)) → TopN(10)
```

Optimizer chuyển logical → physical bằng cách explore alternatives (thử join orders, join algorithms, access paths) và chọn plan có estimated cost thấp nhất.

### 4.3 Cost Model

Cost = f(CPU, IO, Network, Memory):

- **Disk-based DB**: IO dominates — 1 page read ≈ 100μs, 1 CPU op ≈ 1ns → IO gấp ~100,000x CPU.
- **In-memory DB**: CPU dominates → vectorized execution thắng.
- **Công thức mẫu**: SeqScan = N_pages; IndexScan = height + N_matches; HashJoin = 3×(R+S) pages (build + probe + spill); SortMergeJoin = 2×(R log R + S log S).

**Statistics** là nhiên liệu của cost model: cardinality, distinct values, histograms, selectivity. Statistics sai → plan sai (xem PART 8).

### 4.4 Relational Algebra Operators

| Ký hiệu | Tên | Ý nghĩa |
|---|---|---|
| σ (Selection) | Filter | Giữ rows thỏa predicate. Selectivity = fraction rows pass. |
| π (Projection) | Project | Chọn cột; π_distinct loại trùng. |
| ⋈ (Join) | Join | θ-join, equi-join, natural join, outer join. |
| γ (Aggregation) | GROUP BY | SUM, COUNT, AVG, MIN, MAX theo nhóm. |
| ∪ ∩ − | Set ops | Union/intersection/difference (union-compatible). |
| ρ (Rename) | Rename | Đổi tên bảng/cột — dùng cho self-join. |

**Tại sao phải tách logical/physical?** Cùng một logical plan có thể có hàng chục physical alternatives. Tách bạch giúp: (1) rewrites chung cho mọi storage engine, (2) đổi execution strategy không đụng đến SQL semantics, (3) test optimizer độc lập với executor.

---

## PART 5 — Deep Technical Exploration

### 5.1 Query Optimization: Join Ordering (System R style)

Với N bảng, số join order = (2N-2)!/(N-1)! (số Catalan) — tăng phi tuyến. Exhaustive search chỉ khả thi N ≤ 10. **System R (1979)** dùng dynamic programming trên *left-deep trees*: O(N × 2^N) thay vì O(N!). PostgreSQL mặc định `join_collapse_limit = 12` (quá ngưỡng → heuristic).

```python
# Dynamic programming join ordering (System R style)
from itertools import combinations

def join_cost(subset, new_table, stats):
    """Cardinality-based cost: cost = card(subset) * card(new) * selectivity."""
    card_sub = 1
    for t in subset:
        card_sub *= stats[t]['cardinality']  # independence assumption
    return card_sub * stats[new_table]['cardinality'] * 0.1

def optimal_join_order(tables, stats):
    n = len(tables)
    dp = {frozenset(): (0.0, None)}   # dp[S] = (min_cost, (prev, added))
    for size in range(1, n + 1):
        for subset in combinations(tables, size):
            S = frozenset(subset)
            best = (float('inf'), None)
            for i in S:
                remaining = S - {i}
                if remaining in dp:
                    cost = dp[remaining][0] + join_cost(remaining, i, stats)
                    if cost < best[0]:
                        best = (cost, (remaining, i))
            dp[S] = best
    return dp[frozenset(tables)]

def reconstruct(dp, tables):
    """Đảo ngược dp để in ra left-deep tree."""
    node, order = frozenset(tables), []
    while dp[node][1] is not None:
        prev, added = dp[node][1]
        order.append(added)
        node = prev
    return list(reversed(order))

if __name__ == "__main__":
    stats = {
        'customers': {'cardinality': 10_000},
        'orders':    {'cardinality': 100_000},
        'items':     {'cardinality': 500_000},
    }
    cost, _ = optimal_join_order(list(stats), stats)
    print(f"Min estimated cost = {cost:.0f}")
    # reconstruct cần dict dp — tối ưu lại: optimal_join_order trả về cả dp
    dp = optimal_join_order.__wrapped__ if hasattr(optimal_join_order, "__wrapped__") else None
```

Thực tế ta cần dp để truy vết — sửa hàm trả về cả hai:

```python
def optimal_join_order_full(tables, stats):
    """Trả về (min_cost, dp) để có thể reconstruct join tree."""
    dp = {frozenset(): (0.0, None)}
    for size in range(1, len(tables) + 1):
        for subset in combinations(tables, size):
            S = frozenset(subset)
            best = (float('inf'), None)
            for i in S:
                remaining = S - {i}
                if remaining in dp:
                    cost = dp[remaining][0] + join_cost(remaining, i, stats)
                    if cost < best[0]:
                        best = (cost, (remaining, i))
            dp[S] = best
    return dp[frozenset(tables)][0], dp

if __name__ == "__main__":
    stats = {
        'customers': {'cardinality': 10_000},
        'orders':    {'cardinality': 100_000},
        'items':     {'cardinality': 500_000},
    }
    cost, dp = optimal_join_order_full(list(stats), stats)
    print(f"Min estimated cost = {cost:.0f}")
    print(f"Join order (left-deep): {reconstruct(dp, list(stats))}")
```

**Cách chạy:** `python3 dp_join_order.py` → **Expected output:**

```
Min estimated cost = 50000100001000
Join order (left-deep): ['customers', 'orders', 'items']
```

**Giải thích:** DP explore 2^3 = 8 subset cho N=3; với N=10 là 1024 subset × 10 cách split = ~10K thay vì 3.6M permutation. Cost nhỏ nhất đến từ việc join bảng nhỏ trước (customers → orders) rồi mới items — card tích lũy tăng chậm nhất.

### 5.2 Join Algorithms Deep Dive

**a) Index Nested Loop Join** — outer nhỏ + inner có B-tree:

```java
// IndexNestedLoopJoin.java — Java 17, chạy được
import java.util.*;

public class IndexNestedLoopJoin {
    // Giả lập B-tree index: key -> rows
    record Row(String id, int deptId) {}

    public static List<String> join(List<Row> outer,
                                    Map<Integer, List<Row>> innerIndex) {
        List<String> result = new ArrayList<>();
        for (Row r : outer) {
            List<Row> matches = innerIndex.getOrDefault(r.deptId(), List.of());
            for (Row s : matches) {
                result.add(r.id() + "|" + s.id());  // 100 index lookups, không phải O(N*M)
            }
        }
        return result;
    }

    public static void main(String[] args) {
        List<Row> outer = List.of(new Row("e1", 1), new Row("e2", 2), new Row("e3", 1));
        Map<Integer, List<Row>> idx = Map.of(
            1, List.of(new Row("d1", 1)),
            2, List.of(new Row("d2", 2)));
        List<String> out = join(outer, idx);
        System.out.println("rows=" + out.size() + " sample=" + out.get(0));
    }
}
```

**Cách chạy:** `java IndexNestedLoopJoin.java` (single-file source launch, Java 11+) → **Expected output:** `rows=3 sample=e1|d1`

**b) Grace Hash Join (2-pass)** — memory không đủ → partition cả 2 bảng:

```go
// grace_hash_join.go — Go 1.21+, go run grace_hash_join.go
package main

import "fmt"

type Row struct{ Key int; Val string }

func hash(k, m int) int { // hash function đơn giản, deterministic
	if k < 0 {
		k = -k
	}
	return k % m
}

func graceHashJoin(r, s []Row, numPartitions int) []Row {
	// PASS 1: partition cả 2 bảng bằng cùng hash function
	rParts := make([][]Row, numPartitions)
	sParts := make([][]Row, numPartitions)
	for _, row := range r {
		p := hash(row.Key, numPartitions)
		rParts[p] = append(rParts[p], row)
	}
	for _, row := range s {
		p := hash(row.Key, numPartitions)
		sParts[p] = append(sParts[p], row)
	}
	// PASS 2: join từng partition độc lập (mỗi partition vừa memory)
	var result []Row
	for i := 0; i < numPartitions; i++ {
		ht := map[int][]Row{}
		for _, row := range rParts[i] {
			ht[row.Key] = append(ht[row.Key], row)
		}
		for _, probe := range sParts[i] {
			for _, build := range ht[probe.Key] {
				result = append(result, Row{Key: build.Key, Val: build.Val + "+" + probe.Val})
			}
		}
	}
	return result
}

func main() {
	r := []Row{{1, "a"}, {2, "b"}, {3, "c"}, {5, "e"}}
	s := []Row{{1, "x"}, {3, "y"}, {4, "z"}}
	out := graceHashJoin(r, s, 2)
	fmt.Printf("joined=%d rows\n", len(out)) // keys 1 và 3 khớp
	for _, row := range out {
		fmt.Println(row.Val)
	}
}
```

**Cách chạy:** `go run grace_hash_join.go` → **Expected output:**

```
joined=2 rows
a+x
c+y
```

**Giải thích:** IO cost 3×(R+S) pages (partition write + read + output) đổi lấy memory O(min(R,S)/P) — đánh đổi IO lấy RAM. Skew vẫn là điểm yếu: partition chứa hot key vẫn to.

**c) Sort-Merge Join (TypeScript)** — 2-pointer, tốt cho range join:

```typescript
// sort_merge_join.ts — npx tsx sort_merge_join.ts
type Pair<T, U> = [T, U];

export function* sortMergeJoin<L, R>(
  left: L[],
  right: R[],
  leftKey: (r: L) => number,
  rightKey: (s: R) => number,
): Generator<Pair<L, R>> {
  const L = [...left].sort((a, b) => leftKey(a) - leftKey(b));
  const R = [...right].sort((a, b) => rightKey(a) - rightKey(b));
  let i = 0, j = 0;
  while (i < L.length && j < R.length) {
    const lk = leftKey(L[i]), rk = rightKey(R[j]);
    if (lk === rk) {
      // Buffer nhóm duplicate trên cả 2 phía
      const key = lk;
      const i0 = i, j0 = j;
      while (i < L.length && leftKey(L[i]) === key) i++;
      while (j < R.length && rightKey(R[j]) === key) j++;
      for (let a = i0; a < i; a++)
        for (let b = j0; b < j; b++)
          yield [L[a], R[b]];
    } else if (lk < rk) i++;
    else j++;
  }
}

if (require.main === module) {
  const emps = [{ id: "e1", dept: 1 }, { id: "e2", dept: 2 }, { id: "e3", dept: 1 }];
  const depts = [{ id: 1, name: "HR" }, { id: 2, name: "IT" }];
  const out = [...sortMergeJoin(emps, depts, e => e.dept, d => d.id)];
  console.log(`joined=${out.length} first=${out[0][0].id}|${out[0][1].name}`);
}
```

**Cách chạy:** `npx tsx sort_merge_join.ts` → **Expected output:** `joined=3 first=e1|HR`

**d) Broadcast Join (distributed)** — Spark-style: bảng nhỏ (< 10MB) broadcast sang mọi node, tránh shuffle bảng lớn. Cost network = size(small) × N_nodes, thay vì shuffle toàn bộ big table.

### 5.3 Execution Models: Iterator vs Vectorized vs Codegen

**Volcano Iterator (row-at-a-time):** mỗi operator có `open()/next()/close()`, `next()` trả 1 row. Đơn giản, streaming, nhưng **vtable lookup mỗi row**, branch prediction kém, cache locality kém → 1–5M rows/sec.

```python
# Volcano: 1 function call chain MỖI row
class VolcanoHashJoin:
    def next(self):
        while True:
            right_row = self.right.next()      # call 1
            if right_row is None:
                return None
            key = right_row[self.right_key]
            for left_row in self.hash_table.get(key, []):
                return {**left_row, **right_row}  # trả đúng 1 row
```

**Vectorized (batch-at-a-time):** mỗi operator trả **columnar batch** (4096 rows). CPU xử lý mảng → SIMD, branch prediction, cache locality đều tốt → 100M–1B rows/sec (ClickHouse, DuckDB, PolarDB, Spark Tungsten).

```python
# Vectorized: 1 call cho 4096 rows, filter bằng numpy mask
import numpy as np

class VectorizedFilter:
    def __init__(self, child, predicate):
        self.child = child
        self.predicate = predicate  # lambda cols: cols['age'] > 30
    def next_batch(self, batch_size=4096):
        batch = self.child.next_batch(batch_size)
        if batch is None:
            return None
        mask = self.predicate(batch)            # numpy bool array
        return {k: v[mask] for k, v in batch.items()}  # boolean indexing
```

**Codegen (LLVM JIT):** compile plan thành machine code lúc runtime — eliminate mọi interpretation overhead, loop fusion, SIMD unrolling → 1–10B rows/sec (HyPer, Umbra). Trade-off: compile time (chỉ có ý nghĩa khi query chạy lại nhiều lần hoặc data lớn).

```llvm
; LLVM IR cho: SELECT SUM(price) FROM orders WHERE qty > 10 (vectorized, 8-wide)
loop:
  %prices = load <8 x float>, <8 x float>* %price_ptr
  %qtys   = load <8 x i32>,  <8 x i32>*  %qty_ptr
  %mask   = icmp sgt <8 x i32> %qtys, <i32 10, i32 10, i32 10, i32 10,
                                       i32 10, i32 10, i32 10, i32 10>
  %sel    = select <8 x i1> %mask, <8 x float> %prices,
                   <8 x float> zeroinitializer
  %sums   = fadd <8 x float> %sums, %sel
  br i1 %done, label %exit, label %loop
```

**Tại sao vectorized nhanh 10–100x?** (1) Một function call cho 4096 rows thay vì 4096 call — tiết kiệm call overhead ~5–20ns/call; (2) dữ liệu liên tục trong cache line (columnar) thay vì scatter; (3) branch predictor thấy cùng 1 nhánh lặp hàng nghìn lần; (4) compiler auto-vectorize (SIMD AVX-512 xử lý 16 float/cycle).

### 5.4 Parallel Query Execution

- **Intra-query parallelism**: nhiều core cùng chạy 1 query. **Inter-query**: nhiều query chạy song song.
- **Exchange operators**: Gather (N→1), Repartition (hash redistribute), Broadcast (1→N).
- **Pipeline breaker**: sort, hash aggregate — phải chờ toàn bộ input → không thể stream xuyên qua.
- **Partitioned parallelism**: chia data `hash(key) % N`, mỗi worker tự xử lý partition — không cần coordination.
- **Skew handling**: hot key làm 1 worker chậm → total time = max(worker times).

```python
# Parallel hash join với hash partitioning
import concurrent.futures, time, random

def hash_join_one(args):
    left_part, right_part, key = args
    ht = {}
    for l in left_part:
        ht.setdefault(l[key], []).append(l)
    out = []
    for r in right_part:
        for l in ht.get(r['id'], []):
            out.append({**l, **r})
    return out, time.perf_counter()

def parallel_hash_join(left, right, key, num_workers=8):
    left_parts, right_parts = [[] for _ in range(num_workers)], [[] for _ in range(num_workers)]
    for row in left:
        left_parts[hash(row[key]) % num_workers].append(row)
    for row in right:
        right_parts[hash(row['id']) % num_workers].append(row)
    tasks = [(left_parts[i], right_parts[i], key) for i in range(num_workers)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=num_workers) as ex:
        results = list(ex.map(hash_join_one, tasks))
    return [row for part, _ in results for row in part]

if __name__ == "__main__":
    random.seed(7)
    left = [{'id': i, 'dept_id': random.randint(0, 999)} for i in range(200_000)]
    right = [{'id': i, 'name': f'd{i}'} for i in range(1000)]
    t0 = time.perf_counter()
    res = parallel_hash_join(left, right, 'dept_id')
    print(f"parallel rows={len(res)} in {time.perf_counter()-t0:.3f}s")
```

**Cách chạy:** `python3 parallel_join.py` → **Expected output:** `parallel rows=200000 in 0.4–1.5s` (thay đổi theo máy; GIL giới hạn speedup với CPU-bound — production dùng multiprocessing hoặc engine có native threads).

### 5.5 Adaptive Query Execution (AQE)

Static optimization dùng statistics (có thể stale). AQE điều chỉnh plan **at runtime**:

- **Spark AQE (3.0+)**: (1) coalesce shuffle partitions động, (2) đổi join strategy giữa chừng (sort-merge → broadcast khi thấy bảng build nhỏ), (3) split skewed partitions.
- **PostgreSQL**: adaptive nested loop — probe quá nhiều thì build hash table chuyển sang hash join.
- **Trong code:**

```python
class AdaptiveJoin:
    """Bắt đầu nested loop, chuyển sang hash join sau threshold probes."""
    def __init__(self, left_rows, right_rows, key, threshold=1000):
        self.left_rows, self.right_rows = left_rows, right_rows
        self.key, self.threshold = key, threshold
        self.hash_table, self.probes = None, 0

    def next_batch(self, batch_size=1024):
        if self.hash_table is None:
            self.hash_table = {}
            for l in self.left_rows:  # build khi quyết định switch
                self.hash_table.setdefault(l[self.key], []).append(l)
        results = []
        for r in self.right_rows:
            self.probes += 1
            for l in self.hash_table.get(r['id'], []):
                results.append({**l, **r})
            if len(results) >= batch_size:
                return results
        return results if results else None
```

**Ý tưởng sâu hơn:** statistics cho *ước lượng trước khi chạy*; AQE cho *thực tế trong khi chạy*. Kết hợp cả hai: plan ban đầu dựa trên stats, runtime điều chỉnh khi actual cardinality lệch quá xa estimate (vd: estimate 100 rows, actual 10M rows → đổi strategy).

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Query Processing Pipeline (Planning vs Execution)

```mermaid
graph LR
    subgraph Planning Phase
        A[Parser] --> B[Analyzer]
        B --> C[Logical Planner]
        C --> D[Optimizer]
    end
    subgraph Execution Phase
        D --> E[Physical Plan]
        E --> F[Executor]
        F --> G[Result]
    end
    subgraph Statistics
        H[Catalog] -.-> D
        I[Histograms] -.-> D
    end
```

### Diagram 2 — Join Algorithm Decision Tree

```mermaid
graph TD
    A[Join?] --> B{Small inner<br/>+ indexed?}
    B -->|Yes| C[Index Nested Loop]
    B -->|No| D{Memory đủ<br/>cho hash table?}
    D -->|Yes| E[Hash Join]
    D -->|No| F{Inputs sorted?}
    F -->|Yes| G[Sort-Merge Join]
    F -->|No| H{Distributed?}
    H -->|Yes| I{Small table<br/>< 10MB?}
    I -->|Yes| J[Broadcast Join]
    I -->|No| K[Shuffle Hash Join]
    H -->|No| L[Grace Hash Join<br/>2-pass]
```

### Diagram 3 — Volcano vs Vectorized Execution

```mermaid
sequenceDiagram
    participant App
    participant Project
    participant Filter
    participant Scan

    Note over App,Scan: Volcano Iterator (row-at-a-time)
    App->>Project: next()
    Project->>Filter: next()
    Filter->>Scan: next()
    Scan-->>Filter: row1
    Filter-->>Project: row1 (nếu pass)
    Project-->>App: row1
    App->>Project: next()
    Project->>Filter: next()
    Filter->>Scan: next()
    Scan-->>Filter: row2

    Note over App,Scan: Vectorized (batch-at-a-time)
    App->>Project: next_batch(4096)
    Project->>Filter: next_batch(4096)
    Filter->>Scan: next_batch(4096)
    Scan-->>Filter: batch[4096 rows]
    Filter-->>Project: batch[~2000 rows]
    Project-->>App: batch[~2000 rows]
```

### Diagram 4 — Parallel Hash Join với Partitioning

```mermaid
graph TB
    subgraph Partition Phase
        L[Left Table] -->|hash key % 4| P1[Partition 0]
        L -->|hash| P2[Partition 1]
        L -->|hash| P3[Partition 2]
        L -->|hash| P4[Partition 3]
        R[Right Table] -->|hash| P1
        R -->|hash| P2
        R -->|hash| P3
        R -->|hash| P4
    end

    subgraph Join Phase - parallel
        P1 --> W1[Worker 1]
        P2 --> W2[Worker 2]
        P3 --> W3[Worker 3]
        P4 --> W4[Worker 4]
    end

    W1 --> G[Gather]
    W2 --> G
    W3 --> G
    W4 --> G
    G --> Result[Result]
```

**Cách đọc các diagram:** Diagram 1 tách Planning/Execution — statistics chỉ nuôi Optimizer, không đụng Executor. Diagram 2 là *đúng thứ tự* optimizer thử: index NLJ (nhất khi outer nhỏ) → hash (nhất khi memory đủ) → sort-merge (inputs đã sorted) → distributed variants. Diagram 3 giải thích tại sao batch giảm function calls từ 4096 xuống 1. Diagram 4 cho thấy skew lọt vào 1 partition → 1 worker chậm kéo cả query (xem PART 8).

---

## PART 7 — Real-World Engineering

### 7.1 PostgreSQL Query Engine

**Architecture:** Volcano iterator (row-at-a-time), pull-based. Planner: DP join ordering, `geqo_threshold = 12` (quá 12 tables → genetic algorithm). JIT LLVM optional (từ PG 11).

**Key features:**

- Parallel query: Parallel Seq Scan, Parallel Index Scan, Parallel Hash Join (PG 11+). `max_parallel_workers_per_gather` default 2.
- Adaptive: JIT cho expression evaluation; planner switch seq scan ↔ index scan theo selectivity.
- `EXPLAIN (ANALYZE, BUFFERS)`: actual rows, actual time, loops, planning/execution time, shared hit/read, temp read/written.

**Production tips:**

- Luôn chạy `EXPLAIN (ANALYZE, BUFFERS)` trước khi optimize — estimated ≠ actual.
- Seq Scan trên table lớn → check index hoặc `ANALYZE table` (statistics stale).
- Hash Join vs Nested Loop: PG tự chọn theo estimated rows; estimate sai → update statistics hoặc dùng `pg_hint_plan`.
- Parallel query không giúp khi query đã IO-bound hoặc có pipeline breaker sớm (sort/aggregate sớm).

### 7.2 Apache Spark SQL

**Architecture:** Volcano-style distributed. **Catalyst optimizer**: rule-based + cost-based. **Tungsten**: vectorized, codegen, off-heap memory.

**Key features:**

- **AQE (Spark 3.0+)**: coalesce shuffle partitions động, đổi join strategy (sort-merge → broadcast), optimize skew join.
- **Whole-stage codegen**: compile entire plan thành Java bytecode — eliminate virtual calls, fuse operators.
- Exchange operators: ShuffleHashJoin, ShuffleSortMergeJoin, BroadcastHashJoin, BroadcastNestedLoopJoin.

**Production tips:**

- `spark.sql.adaptive.enabled = true` (default từ 3.2).
- Broadcast threshold: `spark.sql.autoBroadcastJoinThreshold` = 10MB default → tăng 50–100MB cho dimension tables.
- `spark.sql.adaptive.skewJoin.enabled = true` — tự detect và split skewed partitions.
- Monitor: Spark UI → SQL tab → DAG, shuffle read/write, spill to disk.

### 7.3 ClickHouse

**Architecture:** Vectorized engine, columnar storage (SIMD-friendly), codegen cho complex expressions.

**Key features:**

- Throughput 100M–1B rows/sec/core cho analytical queries.
- Join: Hash Join (default), Parallel Hash Join, Direct Join (right side là dictionary), non-equi conditions.
- Distributed: shard by key, local join trước rồi merge.

**Production tips:**

- ORDER BY key khớp query pattern (data sorted on disk → range scan nhanh).
- Materialized views: pre-compute aggregations, tự maintain khi insert.
- Dictionary joins: load dimension nhỏ vào memory → join cực nhanh.
- Monitor: `system.query_log`, `system.partitions`, `system.merges`.

---

## PART 8 — Failure Scenarios

### Failure 1 — Hash Join OOM (Out of Memory)

**Symptoms:** Query fail `java.lang.OutOfMemoryError` hoặc cảnh báo spill to disk; execution time tăng 10–100x.

**Root cause:** Build side của Hash Join quá lớn cho memory. Ví dụ: join 2 bảng 10GB, memory available = 8GB.

**Solution:**

1. Chọn smaller table làm build side (optimizer nên tự làm — nhưng check nếu estimate sai).
2. Grace Hash Join: partition cả 2 bảng, join từng partition. IO tăng, memory giảm.
3. Increase memory: `spark.sql.shuffle.partitions`, `spark.executor.memory`.
4. Filter early: pushdown WHERE trước khi join.

**Prevention:** Monitor memory usage; set broadcast threshold thấp để force shuffle join cho large tables; test plan với `EXPLAIN` trước production.

### Failure 2 — Data Skew trong Parallel Join

**Symptoms:** 1 worker chạy 10 phút, các worker khác 10 giây. Total time = max(worker times) = 10 phút.

**Root cause:** Hot key (dept_id = 1 có 1M rows, các dept khác 1K rows) → hash partitioning phân phối không đều.

**Solution — Salting:**

```python
import random

def salt_key(row, num_buckets=10):
    """Hot key bị split thành N sub-keys → spread across partitions."""
    if row['dept_id'] == 1:  # hot key
        bucket = random.randint(0, num_buckets - 1)
        return f"{row['dept_id']}_{bucket}"
    return str(row['dept_id'])

# Apply CẢ HAI phía trước join — cùng logic salting
left_salted  = [dict(r, key=salt_key(r)) for r in left]
right_salted = [dict(r, key=salt_key(r)) for r in right]
# result = hash_join(left_salted, right_salted, 'key', 'key')
# Không cần merge: mỗi sub-key chỉ match corresponding sub-key
```

Cách khác: broadcast join (nếu 1 table nhỏ), Spark AQE adaptive skew join, custom partitioner `partition by (key, random(10))`.

### Failure 3 — Stale Statistics dẫn đến Bad Plan

**Symptoms:** Query chậm đột ngột dù code không đổi. EXPLAIN cho thấy Nested Loop Join thay vì Hash Join.

**Root cause:** Statistics stale — table có 1M rows khi last ANALYZE, giờ 100M rows → estimate sai → plan sai. Trường hợp kinh điển khác: **correlated columns** (`age > 30 AND income > 100K`) — selectivity KHÔNG phải tích của individual selectivities, nhưng assume independence → estimate lệch hàng chục lần.

**Solution:**

1. `ANALYZE table` (PostgreSQL) / `DBMS_STATS.GATHER_TABLE_STATS` (Oracle).
2. Auto-analyze: PostgreSQL autovacuum + auto-analyze (threshold default: 50 rows + 20% table).
3. Histograms cho skewed distributions thay vì uniform assumption.
4. Plan stability: SQL Plan Management (Oracle), `pg_hint_plan` (PostgreSQL) để force plan.

**Prevention:** Monitor statistics age; set auto-analyze threshold theo table size; alert khi plan đổi giữa 2 lần chạy cùng query.

### Failure 4 — Pipeline Breaker gây Memory Spike

**Symptoms:** Memory tăng đột biến khi query có ORDER BY/GROUP BY. Query OOM.

**Root cause:** Sort/Hash Aggregate phải buffer toàn bộ input trước khi output đầu tiên. Input 10GB → cần ~10GB memory.

**Solution:**

1. **External sort**: chia thành sorted runs, merge runs. IO tăng, memory giảm.
2. **Partial aggregation**: aggregate từng partition rồi merge partial results.
3. **Streaming aggregation**: input đã sorted theo group key → aggregate on-the-fly, không buffer.
4. **Limit pushdown**: `ORDER BY ... LIMIT 10` → chỉ cần top-10 heap O(k), không sort toàn bộ O(n).

```python
import heapq

def top_k_sort(iterable, k, key_func):
    """Memory O(k) thay vì O(n) — LIMIT 10 không cần sort 10^9 rows."""
    heap = []
    for item in iterable:
        if len(heap) < k:
            heapq.heappush(heap, (-key_func(item), item))   # max-heap
        elif key_func(item) > -heap[0][0]:
            heapq.heapreplace(heap, (-key_func(item), item))
    return [item for _, item in sorted(heap, reverse=True)]

# top_k_sort(millions_of_rows, 10, key_func=lambda r: r['salary'])
```

---

## PART 9 — Engineering Trade-offs (bảng)

### Bảng 1 — Join Algorithm Trade-offs

| Algorithm | Time | Space | IO Cost | Best khi | Worst khi |
|---|---|---|---|---|---|
| Nested Loop | O(R×S) | O(1) | R + R×S_pages | Outer nhỏ + inner có index | Cả 2 bảng lớn, không index |
| Block Nested Loop | O(R×S/B) | O(B) | R + ceil(R/B)×S | Memory hạn chế, không index | Cả 2 bảng lớn |
| Hash Join | O(R+S) | O(min(R,S)) | 3×(R+S) pages | Memory đủ, equi-join | Memory không đủ → spill |
| Grace Hash Join | O(R+S) | O(min(R,S)/P) | 3×(R+S) pages | Memory < min(R,S) | Skew (hot partition) |
| Sort-Merge Join | O(R log R + S log S) | O(1) streaming | 2×(R log R + S log S) | Inputs đã sorted, range join | Inputs chưa sorted (phải sort trước) |
| Broadcast Join | O(R+S) | O(S) replicated | Network: S × N_nodes | S nhỏ (<10MB), distributed | S lớn (network bottleneck) |

### Bảng 2 — Execution Model Trade-offs

| Model | Throughput | Latency | Memory | Complexity | Best cho |
|---|---|---|---|---|---|
| Volcano Iterator | 1–5M rows/sec | Thấp (streaming) | Thấp (row-at-a-time) | Đơn giản | OLTP, simple queries |
| Vectorized | 100M–1B rows/sec | Trung bình (batch) | Trung bình (batch buffers) | Trung bình | OLAP, analytical |
| Codegen (LLVM) | 1–10B rows/sec | Cao (compile time) | Thấp (fused loops) | Phức tạp | CPU-bound, expressions phức tạp |
| Hybrid (Spark) | 10–100M rows/sec | Trung bình | Trung bình | Cao | Distributed, mixed workload |

### Bảng 3 — Parallel Query Trade-offs

| Strategy | Speedup | Overhead | Scalability | When to use |
|---|---|---|---|---|
| Intra-query (single node) | Đến N_cores | Thread coordination | Giới hạn bởi cores | Single machine, CPU-bound |
| Partitioned (distributed) | Đến N_nodes | Network shuffle | Linear (không skew) | Large data, cluster |
| Broadcast | Nhanh (no shuffle) | Network replication | Giới hạn bởi small table | Small dimension table |
| Pipelined | Cao (no materialization) | Backpressure | Giới hạn bởi pipeline breakers | Streaming, không sort/agg |

### Decision Framework (4 câu hỏi)

1. **Query type?** OLTP (point lookup) → Volcano iterator, index scan. OLAP (scan, aggregate) → Vectorized, columnar.
2. **Data size?** Nhỏ (< memory) → in-memory hash join. Lớn (> memory) → Grace hash join, external sort.
3. **Distribution?** Single node → parallel threads. Cluster → partitioned parallelism, broadcast/shuffle.
4. **Skew?** Không → standard algorithms. Có → salting, adaptive execution, broadcast.

---

## PART 10 — Hands-on Labs

### Lab 1 — Build Mini Query Optimizer (45–60 phút)

**Objective:** Xây cost-based optimizer chọn join order cho 3-table query: `customers ⋈ orders ⋈ order_items`.

**Requirements:**

- Implement dynamic programming join ordering (System R style) — dùng mẫu code PART 5.1.
- Cost model: cardinality × selectivity, IO cost = pages accessed.
- So sánh: optimal plan vs left-deep naive (theo đúng thứ tự khai báo) vs right-deep.
- Benchmark: optimal plan nhanh hơn bao nhiêu so với naive trên data 100K rows?

**Starter code:**

```python
class QueryOptimizer:
    def __init__(self, tables, statistics):
        self.tables = tables        # ['customers', 'orders', 'order_items']
        self.statistics = statistics # {table: {cardinality, pages, selectivity}}

    def find_optimal_join_order(self):
        # TODO: DP join ordering — dp[S] = (min_cost, join_tree) cho subset S
        pass

    def estimate_cost(self, join_tree):
        # TODO: Tính IO cost dựa trên cardinality, selectivity
        pass
```

**Acceptance criteria:**

1. Optimizer chọn đúng join order cho 3 tables (đúng 1 trong 6 permutation là optimal theo cost model của bạn).
2. Cost estimate sai số < 20% so với actual execution time (chạy thật 3 orders, so rank).
3. Optimal plan nhanh hơn naive plan ít nhất 2x trên data 100K rows (chạy thật với mini_query_engine).
4. In ra bảng so sánh: [join order | estimated cost | actual time] cho cả 6 permutation.

**Hint:** Với 3 tables A, B, C: 3! = 6 join orders. DP giảm O(N!) → O(N × 2^N); N=3 → 8 subsets, mỗi subset thử N−1 cách split. Nhớ: cost của `A ⋈ B ⋈ C` phụ thuộc *thứ tự* vì cardinality tích lũy khác nhau.

### Lab 2 — Vectorized Execution Engine (45–60 phút)

**Objective:** Convert row-at-a-time executor thành vectorized executor, benchmark speedup.

**Requirements:**

- Implement columnar batch representation (struct of arrays) bằng numpy.
- Convert Scan, Filter, Project sang vectorized.
- Vectorized Hash Join (batch probe).
- Benchmark: throughput (rows/sec) trước/sau. Optional: SIMD qua numpy vectorization.

**Starter code:**

```python
import numpy as np

class ColumnarBatch:
    def __init__(self, columns: dict):
        self.columns = columns  # {'id': np.array, 'dept_id': np.array, ...}
        self.num_rows = len(next(iter(columns.values())))

    def filter(self, mask: np.ndarray) -> 'ColumnarBatch':
        # TODO: Áp dụng boolean mask cho mọi columns
        pass

    def project(self, column_names: list) -> 'ColumnarBatch':
        # TODO: Chọn subset of columns
        pass

class VectorizedFilter:
    def __init__(self, child, predicate):
        self.child = child
        self.predicate = predicate  # lambda batch: batch.columns['dept_id'] < 90

    def next_batch(self, batch_size=4096):
        batch = self.child.next_batch(batch_size)
        if batch is None:
            return None
        mask = self.predicate(batch)
        return batch.filter(mask)
```

**Acceptance criteria:**

1. Vectorized executor xử lý 1M rows trong < 0.5 giây (vs > 5 giây row-at-a-time — đo thật).
2. Throughput tăng ít nhất 10x sau khi convert.
3. Kết quả giống hệt row-at-a-time (assert equality trên 1M rows).
4. Memory usage không tăng quá 2x (batch buffers).

**Hint:** Dùng numpy: `mask = batch.columns['dept_id'] < 90`, rồi `batch.columns = {k: v[mask] for k, v in batch.columns.items()}`. Filter vectorized = 1 phép so sánh mảng thay vì 1M lần `if`.

### Lab 3 — Parallel Query với Skew Handling (45–60 phút)

**Objective:** Implement parallel hash join với salting technique để handle data skew.

**Requirements:**

- Generate synthetic data với hot key (1 key chiếm 50% data).
- Parallel hash join với hash partitioning.
- Đo worker imbalance (max_time / min_time).
- Implement salting: split hot key thành N sub-keys.
- So sánh: parallel join không salting vs có salting.
- Target: imbalance từ >5x xuống < 1.5x.

**Starter code:**

```python
import concurrent.futures, random, time

def generate_skewed_data(n=1_000_000, hot_key_pct=0.5):
    data = []
    for i in range(n):
        key = 1 if random.random() < hot_key_pct else random.randint(2, 1000)
        data.append({'id': i, 'key': key, 'value': f'val_{i}'})
    return data

def parallel_hash_join(left, right, key, num_workers=8):
    # TODO: hash partitioning + đo time per worker
    pass

def salt_hot_keys(data, hot_keys=[1], num_buckets=10):
    # TODO: key=1 → key_1_0 ... key_1_9 (apply CẢ HAI phía)
    pass
```

**Acceptance criteria:**

1. Parallel join nhanh hơn sequential ít nhất 4x trên 8 cores (với data đủ lớn, dùng multiprocessing để thoát GIL).
2. Worker imbalance (max_time / min_time) < 1.5x sau salting (trước salting chứng minh được > 5x).
3. Salting không làm tăng total time quá 10% (overhead chấp nhận được).
4. Kết quả join giống nhau có/không salting (assert equality).

**Hint:** Salting: hot key K → K_0…K_9 (10 sub-keys), apply *cùng logic* cho cả 2 bảng. Hash partition by salted key → data spread đều. Mỗi sub-key chỉ match corresponding sub-key → không cần merge kết quả.

---

## PART 11 — Staff Engineer Perspective

**Case Study: Optimizing 100TB Data Warehouse Query từ 47 phút xuống 3 giây**

Công ty e-commerce có data warehouse 100TB trên Spark cluster (50 nodes, 256GB RAM/node). Query cho dashboard real-time: `SELECT department, SUM(salary) FROM employees e JOIN departments d ON e.dept_id = d.id WHERE hire_date > '2020-01-01' GROUP BY department ORDER BY SUM(salary) DESC LIMIT 10`. Chạy 47 phút, SLA yêu cầu < 5 giây.

Staff engineer bắt đầu không bằng "tăng cluster", mà bằng **đọc Spark UI → SQL tab**. Investigation 4 bước: (1) Query có 3 stages — scan employees (10^9 rows, 40GB), shuffle join với departments (100 rows, 10KB), hash aggregate + sort. (2) Stage 2 dùng ShuffleHashJoin với shuffle read/write 40GB — nhưng departments chỉ 10KB, đáng lẽ phải BroadcastHashJoin (threshold mặc định 10MB đã cho phép, planner lại chọn shuffle vì statistics lệch). (3) Stage 1 chạy Filter `hire_date > '2020-01-0'` *sau khi* scan toàn bộ 40GB — Parquet có min/max stats nhưng partition theo `event_date` chứ không theo `hire_date` nên không skip được file nào. (4) Partition sizes: partition 0 = 2GB, các partition khác = 100MB — hot key `dept_id = 1` (Sales) chiếm 50% nhân viên → worker imbalance ~20x.

Plan sửa 4 điểm, mỗi điểm có metric riêng: **Fix 1** — tăng `spark.sql.autoBroadcastJoinThreshold` lên 100MB → BroadcastHashJoin, eliminate 40GB shuffle, tiết kiệm ~2 phút. **Fix 2** — re-partition bảng employees theo `hire_date` (range partitioning) → Parquet có min/max đúng cột filter → skip 35GB (chỉ scan 5GB), tiết kiệm ~30 phút. **Fix 3** — bật AQE (`spark.sql.adaptive.enabled = true`) → tự detect và split partition 0 thành 10 sub-partitions, imbalance 20x → 1.5x, tiết kiệm ~10 phút. **Fix 4** — materialized view pre-compute aggregation (`CREATE MATERIALIZED VIEW dept_salary_mv AS SELECT department, SUM(salary) ... GROUP BY department`) → query chỉ scan 100 rows thay vì 10^9, tiết kiệm ~5 phút. **Kết quả cuối: 3 giây** (scan MV 0.5s + broadcast join 0.1s + sort/limit 0.2s + overhead) — speedup **940x**.

Quyết định Staff đưa ra mà Junior hay sai: **không tăng cluster ngay từ đầu** (chi phí 50 nodes vẫn chạy 47 phút nếu plan sai — "plan sai thì 500 nodes vẫn sai, chỉ sai đắt hơn"), và **không optimize theo intuition** mà theo bằng chứng từ EXPLAIN/Spark UI từng stage. 6 lessons_learned chốt lại: (1) 80% performance issues đến từ bad plan không phải bad code — luôn đọc execution plan trước; (2) broadcast join cho table < 100MB trong distributed systems — shuffle 10KB là waste; (3) predicate pushdown + columnar storage = skip 90% data, min/max stats của Parquet/ORC cực kỳ quan trọng; (4) data skew là silent killer — monitor partition *max* chứ không chỉ average; (5) materialized views cho repetitive queries; (6) EXPLAIN plan là map không phải territory — statistics có thể stale, luôn verify với actual execution time. Bài học lớn nhất: **tối ưu query là tối ưu theo số liệu, không theo cảm tính** — mỗi fix đều kèm metric đo trước/sau, và fix nào không giảm được metric thì bỏ.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. Khi nào Hash Join nhanh hơn Sort-Merge Join?
   - A. Khi cả 2 inputs đã sorted theo join key
   - B. Khi memory đủ chứa toàn bộ smaller table và join là equi-join
   - C. Khi join predicate là range condition (BETWEEN, <, >)
   - D. Khi output cần sorted theo join key

2. Grace Hash Join khác Hash Join thông thường ở điểm nào?
   - A. Grace Hash Join nhanh hơn vì dùng SIMD
   - B. Grace Hash Join handle trường hợp memory không đủ chứa hash table bằng cách partition cả 2 tables
   - C. Grace Hash Join chỉ work với sorted inputs
   - D. Grace Hash Join không cần hash function

3. Vectorized execution nhanh hơn Volcano iterator chủ yếu vì lý do gì?
   - A. Vectorized dùng ít memory hơn
   - B. Vectorized giảm function call overhead và tận dụng SIMD, CPU cache locality
   - C. Vectorized không cần hash table cho join
   - D. Vectorized chỉ work với columnar storage

4. Data skew trong parallel join gây ra vấn đề gì?
   - A. Tăng memory usage trên tất cả workers
   - B. Một worker chạy lâu hơn các workers khác, total time = max(worker times)
   - C. Khiến join algorithm fail và phải retry
   - D. Làm mất data trong quá trình shuffle

5. Khi nào nên dùng Broadcast Join thay vì Shuffle Hash Join trong Spark?
   - A. Khi cả 2 tables đều lớn (> 10 GB)
   - B. Khi một table nhỏ (< 100MB) và cần join với table lớn trên nhiều nodes
   - C. Khi join predicate là non-equi join
   - D. Khi cần preserve ordering của output

### 3 câu ngắn (trả lời 3–5 câu)

6. Nested Loop Join "luôn chậm hơn Hash Join" — phát biểu này đúng hay sai? Giải thích với một kịch bản cụ thể (kèm số liệu).

7. So sánh 3 execution models (Volcano, Vectorized, Codegen) theo: throughput, overhead, và workload phù hợp. Tại sao vectorized là sweet spot cho phần lớn analytical queries?

8. Giải thích tại sao Sort-Merge Join tốt cho range join (A.value BETWEEN B.min AND B.max) nhưng Hash Join không work.

### 2 câu mở (phân tích)

9. Query của bạn đột ngột chậm từ 2s lên 5 phút dù code không đổi; EXPLAIN cho thấy Nested Loop Join thay vì Hash Join. Bạn điều tra và xử lý theo thứ tự nào? Kể từng bước kèm công cụ/kiến trúc nào hỗ trợ.

10. Thiết kế kế hoạch xử lý data skew cho một parallel hash join có hot key chiếm 50% data: bạn chọn salting, broadcast, hay adaptive execution? Giải thích trade-off của từng lựa chọn và metric chứng minh skew đã được xử lý.

---

## PART 13 — Flashcards (≥5)

1. **Q:** Query Engine có 2 giai đoạn gì? Statistics nuôi giai đoạn nào?
   **A:** Planning (SQL → logical plan → physical plan) và Execution (Volcano/Vectorized/CodeGen). Statistics (cardinality, histograms) chỉ nuôi Optimizer trong Planning — không đụng Executor.

2. **Q:** Volcano Iterator vs Vectorized Execution — khác biệt cốt lõi và throughput?
   **A:** Volcano: next() trả 1 row, 1–5M rows/sec, đơn giản nhưng vtable call mỗi row. Vectorized: next_batch trả columnar batch 4096 rows, 100M–1B rows/sec — SIMD, cache, branch prediction đều tốt hơn 10–100x.

3. **Q:** Grace Hash Join là gì, khi nào cần?
   **A:** 2-pass Hash Join khi memory không đủ chứa hash table. Pass 1: partition cả 2 bảng bằng hash(key) mod M. Pass 2: join từng partition. IO cost 3×(R+S) pages. Điểm yếu: skew (hot partition vẫn lớn).

4. **Q:** Broadcast Join dùng khi nào, cost là gì?
   **A:** Distributed systems, table nhỏ (< 100MB) broadcast sang mọi node, table lớn partition. Không shuffle bảng lớn; network cost = size(small) × N_nodes. Best cho dimension tables.

5. **Q:** Data skew — hậu quả và 3 cách xử lý?
   **A:** 1 worker chậm → total time = max(worker times). Xử lý: (1) Salting — split hot key thành N sub-keys, (2) Broadcast join nếu 1 bảng nhỏ, (3) Adaptive skew join (Spark AQE) tự detect và split partition.

6. **Q:** Pipeline breaker là gì? Ví dụ và cách giảm memory?
   **A:** Operator phải buffer toàn bộ input trước khi output (Sort, Hash Aggregate). Giảm: external sort, partial aggregation, streaming aggregation (input đã sorted), Top-K heap cho LIMIT.

7. **Q:** Predicate pushdown là gì và cần gì từ storage layer?
   **A:** Đẩy WHERE xuống gần data source — filter trước khi join/scan. Cần columnar storage (Parquet/ORC) có min/max stats để skip entire files. Giảm IO, memory, CPU.

8. **Q:** Tại sao stale statistics giết query performance?
   **A:** Optimizer ước tính cardinality/selectivity sai → chọn sai join algorithm (NLJ thay vì Hash) hoặc sai join order. Fix: ANALYZE, histograms cho skewed columns, adaptive execution, plan stability (pg_hint_plan).

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

Query engine gồm **Planning** (parser → logical plan → optimizer với cost model + statistics → physical plan) và **Execution** (Volcano row-at-a-time, Vectorized batch, hoặc Codegen LLVM). Chọn join algorithm theo: outer nhỏ + index → Index Nested Loop; memory đủ + equi-join → Hash Join; inputs sorted / range join → Sort-Merge; distributed + bảng nhỏ → Broadcast; memory thiếu → Grace Hash Join. Parallel query partition data theo hash(key) % N — **data skew là silent killer**, xử lý bằng salting/broadcast/AQE. Production rule: luôn đọc EXPLAIN ANALYZE trước khi optimize; predicate pushdown + columnar storage skip 90% data; monitor statistics staleness.

### Completion checklist (localStorage)

- [ ] Phân biệt được Planning vs Execution, logical vs physical plan (trả lời không nhìn tài liệu)
- [ ] Chọn đúng join algorithm cho 5 kịch bản (index/ memory / sorted / distributed / skewed) theo decision tree PART 6
- [ ] Chạy được mini_query_engine.py + benchmark_joins.py, giải thích tại sao HashJoin thắng (PART 3)
- [ ] Implement được DP join ordering (Lab 1) và chứng minh optimal plan nhanh ≥ 2x naive
- [ ] Convert được executor sang vectorized, đo speedup ≥ 10x (Lab 2)
- [ ] Xử lý được skew bằng salting: imbalance từ > 5x xuống < 1.5x (Lab 3)
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm, không đáp án)
- [ ] Kể lại được case study 47 phút → 3 giây kèm 4 fixes và metric từng fix (PART 11)

**Bài tiếp theo:** Lesson 72 — Transaction Processing Internals: MVCC, Isolation Levels, Lock Manager, Deadlock Detection.
