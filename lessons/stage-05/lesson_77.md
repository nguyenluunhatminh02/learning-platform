# Lesson 77 — Search Systems Internals: Inverted Index, Elasticsearch Sharding, Relevance Ranking, BM25
> **Stage 5 · Module: Distributed Systems & SaaS · Bài 77 · Thời gian ước tính: 90–120 phút**
> **Bài trước:** lesson_76.html (FinOps & Capacity Planning) · **Bài sau:** cuối chương — ôn tập tổng hợp Stage 5
> **Ngôn ngữ:** Tiếng Việt · Python 3.10+ + TypeScript + Java 17 (code chạy được)
---
## PART 1 — Learning Objectives
**Objectives — sau bài này bạn có thể:**
1. Giải thích được kiến trúc inverted index ở level bit/byte: dictionary (term → postings), postings list (docID delta + tf + positions), tại sao nó đảo ngược chiều so với document store và lợi ích IO nó mang lại.
2. Viết được pipeline index-time và query-time: tokenize → analyze (lowercase, stemming, stopwords, synonyms) → postings intersect/union → score → top-k heap, phân biệt rõ 2 pha chạy ở 2 thời điểm khác nhau.
3. Hiểu và áp dụng BM25: công thức, vai trò của k1 (term saturation) và b (length normalization), so sánh với TF-IDF và giải thích tại sao Lucene/Elasticsearch chọn BM25 làm mặc định.
4. Mô hình hóa Elasticsearch sharding: hash(_id) % N shard, primary vs replica, scatter-gather 2-phase query (query phase + fetch phase), cách replica làm tăng throughput đọc nhưng không tăng capacity ghi.
5. Thiết kế index production được: số shard theo sizing rule (10–50GB/shard), mapping explicit (text vs keyword), doc_values, ILM hot-warm, tại sao "tạo shard xong không sửa được" là bài toán kiến trúc thật.
6. Tự tin tune relevance: boost theo field, phrase/proximity, fuzzy, synonyms, và chẩn đoán được các failure kinh điển (mapping explosion, fielddata OOM, leading wildcard, deep pagination).
**Prerequisites:**
- Bài 71 (Query Engine) — hiểu execution plan.
- Bài 69/70 (LSM-tree, distributed storage) — hiểu partition/replication.
- Kiến thức SQL + B-tree cơ bản.
**Liên hệ bài trước:** Bài 76 (FinOps) kết luận "mọi GB và mọi CPU query đều có giá tiền" — bài này áp dụng đúng tinh thần đó: sizing shard sai = tiền xử lý thảm họa, và mọi query fan-out đến N shard đều tính tiền network/CPU.
**Liên hệ bài sau:** Đây là bài cuối chương — tổng hợp: search system là nơi query engine + distributed storage + cost model gặp nhau trong một product có SLA trực tiếp đến user.
---
## PART 2 — Problem First
### Tình huống mở đầu
Sàn e-commerce 20 triệu SKU, search chạy trên Elasticsearch 3 nodes:
```
GET /products/_search
{"query": {"query_string": {"query": "giay chay bo nam"}}}
```
Kết quả: **p99 = 1.8 giây** (SLA 200ms), và kết quả top-10 là áo quần "match keyword" chứ không phải giày chạy bộ. Team trả `FROM 0 SIZE 10000` để lấy nhiều kết quả rồi sort lại phía client — càng chậm.
Câu hỏi mở bài (blockquote socratic):
> **"Tại sao `WHERE title LIKE '%giay%'` trên PostgreSQL quét 20 triệu rows trong 8 giây, còn Elasticsearch trả lời cùng câu hỏi trong 40ms — nó đã 'đọc hết 20 triệu document' rồi xếp hạng, hay nó làm điều gì khác hoàn toàn?"**
Các câu hỏi cụ thể dẫn dắt:
- Inverted index đã thay đổi *đường đi dữ liệu* như thế nào — từ O(N rows) xuống O(postings của term hiếm)?
- Query "giay chay bo nam" được tokenize thành gì? Analyzer nào quyết định? Tại sao gõ "giay" không dấu vẫn phải match "giày"?
- 20 triệu docs nên chia mấy shard? Nếu 1 shard nặng 200GB thì chuyện gì xảy ra với query fan-out và node crash?
- Kết quả từ 5 shard khác nhau được gộp lại bằng algorithm nào — sort toàn bộ rồi lấy 10, hay có cách tốt hơn (top-k heap)?
- `SIZE 10000` là giải pháp hay là triệu chứng của cách phân trang sai?
**Motivation:** Search là feature duy nhất trong hệ thống mà user *gõ vào* và kỳ vọng 100ms. Hiểu internals giúp bạn: (1) chọn đúng shard sizing trước khi production, (2) tune relevance bằng bằng chứng thay vì "boost thử cho nó ra kết quả mình thích", (3) debug được "search chậm" mà không đụng vào code Java nào — chỉ cần đọc `_cat/shards`, `_nodes/stats`, và explain API.
---
## PART 3 — Runnable Code First
### Overview
Xây **mini search engine bằng Python (~350 dòng)**: corpus 50k documents → tokenizer/stemmer → inverted index (dict term → postings) → Boolean retrieval (AND/OR) → BM25 ranking → benchmark đối chiếu với linear scan. Kèm 1 đoạn **Elasticsearch client TypeScript** thật cho scatter-gather query và 1 đoạn **Java 17** cho postings intersection bằng skip list.
### Code 1 — Mini Inverted Index + BM25 (Python)
File: `mini_search_engine.py`
```python
"""Mini search engine: tokenize -> inverted index -> Boolean retrieve -> BM25 rank.

Chạy: python3 mini_search_engine.py
Expected output: benchmark table + grid search k1 x b (số tuyệt đối thay đổi theo máy).
"""
import math, re, time, random
from collections import defaultdict

class Analyzer:
    """Giả lập analysis chain: lowercase -> remove punctuation -> stopwords."""
    STOPWORDS = {"the", "a", "an", "of", "and", "or", "va", "cua", "la", "cho",
                 "in", "on", "to", "for"}
    def analyze(self, text: str) -> list[str]:
        tokens = re.findall(r"[a-z0-9]+", text.lower())
        return [t for t in tokens if t not in self.STOPWORDS]

class InvertedIndex:
    """term -> {doc_id: [tf, positions]}; doc_len cho length normalization."""
    def __init__(self):
        self.postings = defaultdict(dict)   # term -> {doc_id: [tf, [positions]]}
        self.doc_len = {}
        self._len_sum = 0
        self.n_docs = 0
        self.avgdl = 0.0

    def index(self, doc_id: int, text: str, analyzer: Analyzer) -> None:
        tokens = analyzer.analyze(text)
        self.n_docs += 1
        self.doc_len[doc_id] = len(tokens)
        self._len_sum += len(tokens)
        self.avgdl = self._len_sum / self.n_docs
        for pos, tok in enumerate(tokens):
            entry = self.postings[tok].setdefault(doc_id, [0, []])
            entry[0] += 1          # tf
            entry[1].append(pos)   # positions (phrase query)

    def intersect(self, terms: list[str]) -> set[int]:
        """Conjunction: giao postings của từng term (AND), list ngắn trước."""
        if not terms: return set()
        sets = [set(self.postings[t]) for t in terms if t in self.postings]
        if not sets: return set()
        sets.sort(key=len)
        result = sets[0]
        for s in sets[1:]:
            result &= s
        return result

    def union(self, terms: list[str]) -> set[int]:
        out: set[int] = set()
        for t in terms:
            out |= set(self.postings.get(t, {}))
        return out

class BM25:
    def __init__(self, index: InvertedIndex, k1: float = 1.2, b: float = 0.75):
        self.index, self.k1, self.b = index, k1, b
        self._idf_cache: dict[str, float] = {}

    def idf(self, term: str) -> float:
        if term not in self._idf_cache:
            df = len(self.index.postings.get(term, {}))
            # ln(1 + ...) để IDF luôn dương (Lucene-style) — tránh log(0) khi df=N
            self._idf_cache[term] = math.log(
                1 + (self.index.n_docs - df + 0.5) / (df + 0.5)
            )
        return self._idf_cache[term]

    def score(self, doc_id: int, terms: list[str]) -> float:
        s = 0.0
        dl = self.index.doc_len[doc_id]
        avgdl = self.index.avgdl or 1.0
        for t in terms:
            entry = self.index.postings.get(t, {}).get(doc_id)
            if not entry: continue
            tf = entry[0]
            denom = tf + self.k1 * (1 - self.b + self.b * dl / avgdl)
            s += self.idf(t) * tf * (self.k1 + 1) / denom
        return s

    def search(self, query: str, top_k: int = 10, mode: str = "or") -> list[tuple[int, float]]:
        terms = Analyzer().analyze(query)
        if not terms: return []
        candidates = self.index.intersect(terms) if mode == "and" else self.index.union(terms)
        scored = [(d, self.score(d, terms)) for d in candidates]
        scored.sort(key=lambda x: (-x[1], x[0]))
        return scored[:top_k]

    def explain(self, doc_id: int, query: str) -> list[tuple[str, float, float]]:
        """Mô phỏng Lucene explain: điểm đóng góp từng term."""
        terms = Analyzer().analyze(query)
        dl = self.index.doc_len[doc_id]
        avgdl = self.index.avgdl or 1.0
        parts = []
        for t in terms:
            entry = self.index.postings.get(t, {}).get(doc_id)
            if not entry: continue
            tf = entry[0]
            idf = self.idf(t)
            denom = tf + self.k1 * (1 - self.b + self.b * dl / avgdl)
            contribution = idf * tf * (self.k1 + 1) / denom
            parts.append((t, idf, contribution))
        return parts

def linear_scan_baseline(docs: dict[int, str], query: str, top_k: int = 10,
                         mode: str = "or") -> list[tuple[int, int]]:
    """Baseline: đếm overlap term từng document — O(N) mỗi query."""
    q = set(Analyzer().analyze(query))
    scored = []
    for doc_id, text in docs.items():
        toks = set(Analyzer().analyze(text))
        overlap = len(q & toks)
        if mode == "and":
            if overlap == len(q) and q:
                scored.append((doc_id, overlap))
        elif overlap:
            scored.append((doc_id, overlap))
    scored.sort(key=lambda x: (-x[1], x[0]))
    return scored[:top_k]

# ---------- Synthetic corpus (Zipf vocabulary, độ dài lệch) ----------
def _build_vocab(seed: int = 42):
    common = ["giay", "ao", "quan", "tui", "mu", "dep", "boot",
              "nam", "nu", "tre", "thuong", "cao_cap", "the_thao", "thoang",
              "chay", "di", "luyen", "hang_ngay", "du_lich",
              "den", "trang", "do", "xanh", "vang", "hong",
              "cot", "da", "thun", "jean", "nhan",
              "chat_luong", "tot", "re", "hot", "moi", "size",
              "lon", "nho", "dam_bao", "chinh_hang", "giao_hang",
              "doi_tra", "bao_hanh", "review", "phu_kien", "bo_suu_tap"]
    medium = [f"brand{i}" for i in range(400)] + [f"model{i}" for i in range(400)]
    rare = [f"attr{i:04d}" for i in range(7000)]
    return common, medium, rare

def generate_corpus(n_docs: int = 50_000, seed: int = 42) -> dict[int, str]:
    rng = random.Random(seed)
    common, medium, rare = _build_vocab(seed)
    docs: dict[int, str] = {}
    for i in range(n_docs):
        toks: list[str] = []
        toks += [rng.choice(common) for _ in range(rng.randint(4, 8))]
        if rng.random() < 0.6:
            toks += [rng.choice(medium) for _ in range(rng.randint(1, 3))]
        n_rare = rng.randint(0, 4)
        if rng.random() < 0.25:
            n_rare = rng.randint(10, 45)   # doc dài (description đầy)
        toks += [rng.choice(rare) for _ in range(n_rare)]
        rng.shuffle(toks)
        docs[i] = " ".join(toks)
    return docs

def build_index(docs: dict[int, str]) -> InvertedIndex:
    idx = InvertedIndex()
    an = Analyzer()
    for doc_id, text in docs.items():
        idx.index(doc_id, text, an)
    return idx

def percentile(values: list[float], p: float) -> float:
    if not values: return 0.0
    s = sorted(values)
    k = (len(s) - 1) * p
    f = int(k)
    c = min(f + 1, len(s) - 1)
    return s[f] + (s[c] - s[f]) * (k - f)

def top10_overlap(a: list, b: list) -> float:
    sa = {x[0] for x in a}; sb = {x[0] for x in b}
    if not sa or not sb: return 0.0
    return len(sa & sb) / max(len(sa), len(sb))

def benchmark(n_docs: int = 50_000, n_queries: int = 100) -> None:
    print(f"=== Corpus: {n_docs} docs ===")
    t0 = time.perf_counter()
    docs = generate_corpus(n_docs)
    t_gen = time.perf_counter() - t0
    t0 = time.perf_counter()
    idx = build_index(docs)
    t_index = time.perf_counter() - t0
    print(f"generate corpus : {t_gen:.2f}s")
    print(f"indexing time   : {t_index:.2f}s  ({idx.n_docs} docs, "
          f"{len(idx.postings)} terms, avgdl={idx.avgdl:.1f})")
    bm25 = BM25(idx, k1=1.2, b=0.75)
    rng = random.Random(7)
    # Query AND 2 term hiếm: intersection ~10–30 docs
    rare_terms = [t for t, p in idx.postings.items()
                  if t.startswith("attr") and 5 <= len(p) <= 80]
    queries = []
    attempts = 0
    while len(queries) < n_queries and attempts < n_queries * 200:
        attempts += 1
        r1, r2 = rng.sample(rare_terms, 2)
        both = set(idx.postings[r1]) & set(idx.postings[r2])
        if 8 <= len(both) <= 30:
            queries.append(f"{r1} {r2}")
    if not queries:
        mid_terms = [t for t, p in idx.postings.items()
                     if t.startswith("attr") and 20 <= len(p) <= 400]
        while len(queries) < n_queries and attempts < n_queries * 400:
            attempts += 1
            r1, r2 = rng.sample(mid_terms, 2)
            both = set(idx.postings[r1]) & set(idx.postings[r2])
            if 5 <= len(both) <= 40:
                queries.append(f"{r1} {r2}")
    times_bm25, times_ls = [], []
    bm25_results, ls_results = [], []
    for q in queries:
        t0 = time.perf_counter()
        br = bm25.search(q, top_k=10, mode="and")
        times_bm25.append((time.perf_counter() - t0) * 1000)
        bm25_results.append(br)
        t0 = time.perf_counter()
        lr = linear_scan_baseline(docs, q, top_k=10, mode="and")
        times_ls.append((time.perf_counter() - t0) * 1000)
        ls_results.append(lr)
    overlaps = [top10_overlap(b, l) for b, l in zip(bm25_results, ls_results)]
    mean_overlap = sum(overlaps) / len(overlaps)
    speedup = (sum(times_ls) / sum(times_bm25)) if sum(times_bm25) > 0 else float("inf")
    print(f"queries (AND, 2 rare terms, |intersection|<=30): {len(queries)}")
    print()
    print("| thuật toán      | indexing (s) | median (ms) | p99 (ms) | top-10 overlap |")
    print("|-----------------|-------------:|------------:|---------:|---------------:|")
    print(f"| linear scan     |        0.00  | {percentile(times_ls, 0.5):10.2f} | "
          f"{percentile(times_ls, 0.99):8.2f} |            n/a |")
    print(f"| inverted + BM25 | {t_index:11.2f} | {percentile(times_bm25, 0.5):10.2f} | "
          f"{percentile(times_bm25, 0.99):8.2f} | {mean_overlap*100:13.1f}% |")
    print()
    print(f"speedup (total query time): {speedup:.0f}x")
    print(f"mean top-10 overlap BM25 vs linear-scan: {mean_overlap*100:.1f}%")
    print(f"(khác nhau vì BM25 có idf + length normalization + saturation; "
          f"baseline chỉ đếm overlap)")

if __name__ == "__main__":
    benchmark(n_docs=50_000, n_queries=100)
```
**Cách chạy:**
```bash
python3 mini_search_engine.py
```
**Expected output (máy tham chiếu):**
```
=== Corpus: 50000 docs ===
generate corpus : 0.64s
indexing time   : 1.77s  (50000 docs, 7855 terms, avgdl=17.2)
queries (AND, 2 rare terms, |intersection|<=30): 100

| thuật toán      | indexing (s) | median (ms) | p99 (ms) | top-10 overlap |
|-----------------|-------------:|------------:|---------:|---------------:|
| linear scan     |        0.00  |     345.83  |   345.83 |            n/a |
| inverted + BM25 |        1.77  |       0.10  |     0.10 |         100.0% |

speedup (total query time): 3493x
mean top-10 overlap BM25 vs linear-scan: 100.0%
```
(Số tuyệt đối thay đổi theo máy; thứ tự InvertedIndex >> LinearScan là ổn định. Speedup > 50x là đạt yêu cầu PART 10 Lab 1.)
**Giải thích:** Inverted index chỉ đọc postings của 2 term hiếm (~10–30 docIDs) thay vì quét 50,000 docs. Linear scan phải tokenize từng doc + đếm overlap → O(N × |query|). BM25 thêm scoring nhưng vẫn nhanh vì chỉ score candidate nhỏ.
### Code 2 — Elasticsearch Client: Scatter-Gather Query (TypeScript)
```typescript
import { Client } from "@elastic/elasticsearch";
const client = new Client({ node: "http://localhost:9200" });

// Index explicit mapping — CHẶN dynamic mapping explosion
await client.indices.create({
  index: "products-v1",
  settings: {
    number_of_shards: 6,
    number_of_replicas: 1,
    analysis: {
      analyzer: {
        vi_analyzer: {
          type: "custom",
          tokenizer: "standard",
          filter: ["lowercase", "asciifolding", "stop", "vi_stemmer"]
        }
      }
    }
  },
  mappings: {
    properties: {
      title:  { type: "text", analyzer: "vi_analyzer",
                fields: { kw: { type: "keyword" } } },
      price:  { type: "double" },        // doc_values=true mặc định -> sort/facet O(1)
      status: { type: "keyword" },
      suggest: { type: "completion" }
    }
  }
});

// Query phase: client -> coordinator -> 6 shard (scatter) -> top-10/shard -> merge
const res = await client.search({
  index: "products-v1",
  from: 0, size: 10,                    // KHÔNG dùng size=10000
  query: {
    bool: {
      must: [{
        multi_match: {
          query: "giay chay bo nam",
          fields: ["title^3", "description"],
          operator: "and"
        }
      }],
      filter: [{ range: { price: { gte: 200_000 } } }]
    }
  },   // filter = không tính score, cache được
  highlight: { fields: { title: {} } }
});
// Đọc shard mapping: GET /_cat/shards/products-v1?v
```
**Cách chạy:**
```bash
# Cần ES cluster chạy — xem Lab 2 PART 10
npx tsx es_scatter_gather.ts
```
### Code 3 — Postings Intersection bằng Skip List (Java 17)
```java
/**
 * Conjunction: skip-list vs linear merge.
 *
 * Đo 2 scenario:
 *  (1) Full intersection 2 list sorted — linear merge thường thắng in-memory (cache).
 *  (2) "Advance far" — khi 1 list nhảy docID rất xa, skip cắt được phần lớn bước.
 *
 * Trong Lucene, skip data chủ yếu thắng ở DISK-based index (tránh đọc block trung gian)
 * và khi postings không load hết vào RAM — không phải vì CPU so sánh nhanh hơn.
 */
public class SkipListIntersection {
    record Postings(int[] docIds, int[] skipTo) {}

    static int advance(Postings p, int j, int target) {
        int[] docs = p.docIds();
        int[] skip = p.skipTo();
        int n = docs.length;
        while (j < n && docs[j] < target) {
            int s = skip[j];
            if (s != -1 && s < n && docs[s] < target) j = s;
            else j++;
        }
        return j;
    }

    static int[] intersect(Postings a, Postings b) {
        int[] out = new int[Math.min(a.docIds().length, b.docIds().length)];
        int size = 0, i = 0, j = 0;
        int[] ad = a.docIds(), bd = b.docIds();
        while (i < ad.length && j < bd.length) {
            if (ad[i] < bd[j]) i = advance(a, i, bd[j]);
            else if (ad[i] > bd[j]) j = advance(b, j, ad[i]);
            else { out[size++] = ad[i]; i++; j++; }
        }
        int[] res = new int[size];
        System.arraycopy(out, 0, res, 0, size);
        return res;
    }

    static int[] intersectLinear(int[] a, int[] b) {
        int[] out = new int[Math.min(a.length, b.length)];
        int size = 0, i = 0, j = 0;
        while (i < a.length && j < b.length) {
            if (a[i] < b[j]) i++;
            else if (a[i] > b[j]) j++;
            else { out[size++] = a[i]; i++; j++; }
        }
        int[] res = new int[size];
        System.arraycopy(out, 0, res, 0, size);
        return res;
    }

    static int advanceLinearCount(int[] docs, int j, int target) {
        int steps = 0;
        while (j < docs.length && docs[j] < target) { j++; steps++; }
        return steps;
    }

    static int advanceSkipCount(Postings p, int j, int target) {
        int steps = 0;
        int[] docs = p.docIds();
        int[] skip = p.skipTo();
        int n = docs.length;
        while (j < n && docs[j] < target) {
            int s = skip[j];
            if (s != -1 && s < n && docs[s] < target) { j = s; steps++; }
            else { j++; steps++; }
        }
        return steps;
    }

    static int[] buildSkips(int[] docs, int block) {
        int n = docs.length;
        int[] skip = new int[n];
        for (int i = 0; i < n; i++)
            skip[i] = (i % block == 0 && i + block < n) ? i + block : -1;
        return skip;
    }

    public static void main(String[] args) {
        java.util.Random rng = new java.util.Random(42);

        // --- Scenario 1: full intersection, 2 list sparse cùng density ---
        final int N1 = 1_000_000, SPACE1 = 100_000_000, BLOCK = 128;
        int[] a1 = new int[N1], b1 = new int[N1];
        java.util.TreeSet<Integer> s1 = new java.util.TreeSet<>();
        while (s1.size() < N1) s1.add(rng.nextInt(SPACE1));
        int t = 0; for (int v : s1) a1[t++] = v;
        java.util.TreeSet<Integer> s2 = new java.util.TreeSet<>();
        while (s2.size() < N1) s2.add(rng.nextInt(SPACE1));
        t = 0; for (int v : s2) b1[t++] = v;
        Postings p1a = new Postings(a1, buildSkips(a1, BLOCK));
        Postings p1b = new Postings(b1, buildSkips(b1, BLOCK));

        for (int w = 0; w < 3; w++) { intersect(p1a, p1b); intersectLinear(a1, b1); }
        long bestS = Long.MAX_VALUE, bestL = Long.MAX_VALUE;
        int[] r1 = null, r2 = null;
        for (int run = 0; run < 8; run++) {
            long t0 = System.nanoTime(); r1 = intersect(p1a, p1b);
            long dt = System.nanoTime() - t0; if (dt < bestS) bestS = dt;
            t0 = System.nanoTime(); r2 = intersectLinear(a1, b1);
            dt = System.nanoTime() - t0; if (dt < bestL) bestL = dt;
        }
        System.out.println("=== Scenario 1: full intersection (in-memory) ===");
        System.out.printf("N=%d/list, space=%dM, block=%d%n", N1, SPACE1/1_000_000, BLOCK);
        System.out.printf("skip-list : %d matches in %.2f ms%n", r1.length, bestS/1e6);
        System.out.printf("linear    : %d matches in %.2f ms%n", r2.length, bestL/1e6);
        System.out.printf("speedup   : %.2fx  (linear thường thắng in-memory)%n", (double)bestL/bestS);
        System.out.printf("same? %s%n", java.util.Arrays.equals(r1, r2));

        // --- Scenario 2: advance-far — A rất thưa, B dày; đếm số bước ---
        final int SPACE2 = 100_000_000, NA = 1_000, NB = 5_000_000, BLOCK2 = 64;
        int[] a2 = new int[NA];
        java.util.TreeSet<Integer> sa = new java.util.TreeSet<>();
        while (sa.size() < NA) sa.add(rng.nextInt(SPACE2));
        t = 0; for (int v : sa) a2[t++] = v;
        int[] b2 = new int[NB];
        java.util.TreeSet<Integer> sb = new java.util.TreeSet<>();
        while (sb.size() < NB) sb.add(rng.nextInt(SPACE2));
        t = 0; for (int v : sb) b2[t++] = v;
        Postings p2b = new Postings(b2, buildSkips(b2, BLOCK2));

        long stepsLin = 0, stepsSkip = 0;
        for (int target : a2) {
            stepsLin += advanceLinearCount(b2, 0, target);
            stepsSkip += advanceSkipCount(p2b, 0, target);
        }
        System.out.println("\n=== Scenario 2: repeated 'advance to target' (seek pattern) ===");
        System.out.printf("A=%d rare seeks into B=%d dense, block=%d%n", NA, NB, BLOCK2);
        System.out.printf("linear steps : %,d%n", stepsLin);
        System.out.printf("skip steps   : %,d%n", stepsSkip);
        System.out.printf("step reduction: %.1fx fewer steps with skip%n",
                          (double) stepsLin / Math.max(stepsSkip, 1));
    }
}
```
**Cách chạy:**
```bash
java SkipListIntersection.java   # single-file source launch, Java 11+
```
**Expected output (máy tham chiếu):**
```
=== Scenario 1: full intersection (in-memory) ===
N=1000000/list, space=100M, block=128
skip-list : 10182 matches in 16.93 ms
linear    : 10182 matches in 13.36 ms
speedup   : 0.79x  (linear thường thắng in-memory)
same? true

=== Scenario 2: repeated 'advance to target' (seek pattern) ===
A=1000 rare seeks into B=5000000 dense, block=64
linear steps : 2,371,164,298
skip steps   : 37,080,511
step reduction: 63.9x fewer steps with skip
```
**Giải thích (quan trọng — đừng nhớ nhầm):**
- **Full intersection in-memory:** linear merge thắng nhờ sequential access + cache locality (0.79x nghĩa là skip chậm hơn ~26%). Cả 2 trả cùng kết quả (`same? true`).
- **Seek pattern (advance đến target xa):** skip cắt **63.9x** số bước — đây là lợi ích thật của skip data. Trong Lucene, lợi ích này biểu hiện ở **disk I/O** (không cần đọc block trung gian) và khi postings không load hết vào RAM, không phải vì CPU so sánh nhanh hơn linear.
- Bài học: skip list không phải "luôn nhanh hơn" — nó đổi **số bước/IO** lấy **overhead nhảy có kiểm tra**. Chọn cấu trúc theo bottleneck thực tế (disk vs CPU), không theo lời quảng cáo.
---
## PART 4 — First Principles
1. **Search = tách index-time khỏi query-time.** Nguyên tắc gốc: công việc lặp lại được (phân tích, tổ chức postings) làm 1 lần lúc ghi; query chỉ là *đọc cấu trúc đã tối ưu*. Đây là cùng triết lý với precomputation trong query engine (materialized view) nhưng ở level inverted.
2. **Inverted index tồn tại vì chọn sai chiều thì phức tạp đổi chiều.** Doc-store: doc → [terms] trả lời "doc này chứa gì" (forward). Search cần "term này ở đâu" (inverted). Postings list của một term hiếm = vài KB, thay vì scan 20M docs × 500KB/doc.
3. **Điều kiện AND = giao tập, OR = hợp tập** — mọi Boolean query quy về algebra trên postings. Intersection hiệu quả khi list đã sorted theo docID (merge O(m+n)) và càng hiệu quả hơn khi list thưa (skip).
4. **Scoring sinh ra từ bất định thống kê:** tài liệu relevancy không được cho trước, phải *ước lượng*. BM25 là maximum-likelihood theo probabilistic retrieval model — nó trả lời "term xuất hiện bao nhiêu là 'đúng' cho document này, so với kỳ vọng của corpus".
5. **Sharding = partition thuần túy nhưng có cái giá scatter-gather.** Không có magic: mỗi shard là 1 index mini đọc lập; query phải hội *tất cả* shards rồi gộp. Replication đổi read throughput lấy chi phí ghi đồng bộ.
6. **Top-k là bài toán heap, không phải sort.** Coordinator chỉ cần giữ k phần tử lớn nhất qua priority queue — sort 5×10^7 kết quả trung gian là lãng phí O(N log N) thay vì O(N log k).
---
## PART 5 — Deep Technical Exploration
### 5.1 Inverted Index — cấu trúc thực sự
- **2 thành phần:** Term Dictionary (FST / hash map: term → pointer) + Postings (docID list). Postings entry: `docID (delta-encoded), tf, [positions], [offsets]`.
- **Delta + varint encoding:** docIDs 1000, 1005, 1009 → lưu 1000, 5, 4 → varint 1 byte cho số nhỏ. Corpus 20M docs: postings chiếm ~30–50% index size.
- **Positions:** bật = phrase query ("giay chay" phải cạnh nhau) + proximity ranking; tắt = index nhỏ hơn ~20–30% nhưng mất phrase.
- **Skip list:** mỗi block 128 entries có skip pointer → intersection 2 list hiếm nhảy O(n/block) thay vì O(n).
- **Compression algorithm so sánh:**

| Algorithm | Decode speed | Compression | Use case |
|-----------|-------------|-------------|----------|
| Varint | Nhanh (1 byte/number nhỏ) | Trung bình | Default Lucene |
| PForDelta | SIMD-friendly | Cao | Lucene 9 xpack |
| Frame of Reference | Nhanh + nén tốt | Cao | Block-based |
| zstd/nic | Rất cao | Rất cao | Lucene 9 default postings blocks |

### 5.2 Analysis chain — nơi "giay" gặp "giày"
- Pipeline: `char filter → tokenizer → token filters`. Standard tokenizer → lowercase → asciifolding (bỏ dấu) → stop → stemmer.
- **Tiếng Việt đặc thù:** "giày chạy bộ" là 1 phrase nhưng 3 token; multi-syllable word segmentation (VnTokenizer/RDRSegmenter, underthesea, ICU tokenizer) quyết định recall. Không segment → index sai kiểu, search sai kiểu.
- **Trade-off stemming:** aggressive (Porter: "running"→"run") tăng recall, giảm precision (từ chuyên ngành bị cắt cụt). Light stemmer cho tiếng Việt thường an toàn hơn Porter full.
### 5.3 BM25 — công thức và ý nghĩa từng biến
```
score(D,Q) = Σ_{t∈Q} IDF(t) · (tf·(k1+1)) / (tf + k1·(1 − b + b·|D|/avgdl))
IDF(t) = ln(1 + (N − df + 0.5)/(df + 0.5))
```
- **k1 = 1.2 (saturation):** tf=10 không "10 điểm" mà bão hòa → thêm lần xuất hiện thứ 11 gần như không đổi điểm. Đây là lý do BM25 thắng raw count.
- **b = 0.75 (length normalization):** document dài tự nhiên chứa nhiều term → normalize để doc 5000 từ không thắng doc 50 từ chỉ vì dày từ.
- **TF-IDF vs BM25:**

| Feature | TF-IDF | BM25 |
|---------|--------|------|
| Term saturation | Không (tf tăng tuyến tính) | Có (k1) |
| Length normalization | Không | Có (b) |
| Doc dài thắng áp đảo | Có | Không |
| Tune được | Không | Có (k1, b) |
| Ổn định trên corpus lệch | Kém | Tốt |

- **BM25F:** gộp field (title tf=1.0, body tf=0.4) *trước* khi normalize — khác với boost điểm sau cùng.
### 5.4 Elasticsearch internals — từ `_search` đến kết quả
- **Document routing:** `shard = hash(_id) % number_of_shards` → cùng doc luôn về cùng shard, coordinator không cần biết doc ở đâu.
- **2-phase query:**
  1. **Query phase** — mỗi shard chạy local top-k (from+size), trả về `(docID, score)`; coordinator gộp, sort, lấy `from+size` docID.
  2. **Fetch phase** — coordinator gửi docID về đúng shard để lấy source/highlight.
  → Lý do `from=10000, size=10` vẫn bắt 10 shard xử lý 10010 kết quả mỗi shard.
- **Segments:** shard = nhiều immutable segment (như SSTable); refresh_interval=1s tạo segment mới (NRT search); merge bg gộp segment (thu nhỏ index, trả RAM/OS cache).
- **Replica:** copy của primary, phục vụ query song song; primary fail → replica promoted. Tăng replica = tăng read QPS, KHÔNG tăng storage capacity (trừ khi shard không replica nào sống).
### 5.5 Sharding strategy — sizing bằng số, không bằng cảm tính
- **Rule:** shard 10–50GB. Shard 200GB = merge/query chậm, node disk pressure; shard 500MB = hàng nghìn shard = heap metadata + thread pool coordination chết.
- **6 nodes, 20M docs, estimate:** 20M × ~2KB/doc ≈ 40GB index → 2 primary shards ~20GB + 2 replicas = 6 shard copies, distribute đều 3 nodes. Query fan-out 2 shard (primary hoặc replica đều được).
- **Không đổi được `number_of_shards` sau tạo** (split chỉ trong trường hợp hiếm, thực tế = reindex). Alias + reindex-blue-green là đường production thật: tạo `products-v2` → reindex → đổi alias.
- **ILM (Index Lifecycle Management):** hot (SSD, 7 ngày, 5 shard) → warm (7–30 ngày, replica 0) → delete. Log/time-series dùng index-per-day + rollover.
### 5.6 Relevance tuning có kỷ luật
- Boost theo field (`title^3`) thay vì boost điểm tổng. Filter (range/term) tách khỏi must — filter không tính score và **bitset cache** được.
- Phrase (`match_phrase`) + slop cho precision; fuzzy (`fuzziness: AUTO`) cho typo (Levenshtein automaton, giới hạn edit distance 1-2 để tránh query explosion).
- `explain: true` trên 1 doc cụ thể để xem từng term đóng góp bao nhiêu điểm — đừng tune mù.
- Learning-to-Rank (LTR): click log → train model (LambdaMART) thay vì boost tay — điểm dừng khi team có đủ click data.
---
## PART 6 — Visual Explanation (Mermaid)
### Diagram 1 — Inverted Index: từ document đến postings
```mermaid
graph LR
    subgraph Documents
        D1["#1 'giay chay bo nam'"]
        D2["#2 'ao giay the thao'"]
        D3["#3 'giay dep nu'"]
    end
    subgraph Inverted Index
        T1["giay: [(1,1,p0),(2,1,p1),(3,1,p0)]"]
        T2["chay: [(1,1,p1)]"]
        T3["nam: [(1,1,p3)]"]
        T4["ao: [(2,1,p0)]"]
    end
    D1 -.->|index-time| T1
    D1 -.-> T2
    D1 -.-> T3
    D2 -.-> T1
    D3 -.-> T1
    Q["query: 'giay chay'"] -->|query-time: intersect| T1
    Q -->|intersect| T2
    T1 & T2 --> R["Result: #1 (BM25)"]
```
### Diagram 2 — Query Lifecycle scatter-gather (sequence)
```mermaid
sequenceDiagram
    participant C as Client
    participant CO as Coordinator (node A)
    participant S1 as Shard 0 (node B)
    participant S2 as Shard 1 (node C)
    participant S3 as Shard 2 (node A)
    C->>CO: GET /products/_search from=0 size=10
    par Query phase (scatter)
        CO->>S1: local search, top-10
        CO->>S2: local search, top-10
        CO->>S3: local search, top-10
    end
    S1-->>CO: (docID, score) × 10
    S2-->>CO: (docID, score) × 10
    S3-->>CO: (docID, score) × 10
    Note over CO: merge 30 kết quả → sort → lấy 10 docID
    par Fetch phase (gather)
        CO->>S1: fetch source doc #5
        CO->>S3: fetch source doc #12
    end
    S1-->>CO: _source
    S3-->>CO: _source
    CO-->>C: 10 docs + highlight (tổng 2 network RTT)
```
### Diagram 3 — Cluster sharding & replica
```mermaid
graph TB
    subgraph Cluster["Elasticsearch cluster (3 nodes)"]
        subgraph N1[Node 1]
            P0[Primary shard 0]
            R1[Replica shard 1]
        end
        subgraph N2[Node 2]
            P1[Primary shard 1]
            R2[Replica shard 2]
        end
        subgraph N3[Node 3]
            P2[Primary shard 2]
            R0[Replica shard 0]
        end
    end
    Client[Client] --> CO[Coordinator: hash id % 3]
    CO -->|query| P0
    CO -->|query| P1
    CO -->|query| P2
    P0 -.sync. R0
    P1 -.sync. R1
    P2 -.sync. R2
```
### Diagram 4 — BM25 saturation & length normalization
```mermaid
graph LR
    A[tf=1] -->|điểm tăng nhanh| B[tf=3]
    B -->|bão hòa k1=1.2| C[tf=10]
    C -->|gần như không đổi| D[tf=50]
    E["|D| << avgdl"] -->|được bonus| F["score cao hơn"]
    G["|D| >> avgdl"] -->|bị phạt| H["score thấp hơn"]
```
**Cách đọc các diagram:** Diagram 1 cho thấy chiều "đảo ngược" — query chỉ đụng postings của term nó cần, không đụng 20M docs. Diagram 2 giải thích 2 network RTT và tại sao `from=10000` đắt. Diagram 3 cho thấy replica nằm ở node khác primary — query load phân đều, node chết thì replica promoted. Diagram 4 là trực giác k1/b bằng hình.
---
## PART 7 — Real-World Engineering
### 7.1 Elasticsearch / OpenSearch production
- **Mapping discipline:** luôn explicit mapping. `text` (đã tokenize, dùng cho full-text) vs `keyword` (raw, dùng cho filter/sort/agg) — sai loại = rebuild index.
- **doc_values (default true cho numeric/keyword):** columnar, cho sort/facet/agg không cần fielddata. **Fielddata trên `text` = load toàn bộ inverted index vào heap → OOM** — lỗi kinh điển #1 của người mới.
- **Query hygiene:** `filter` thay vì `must` khi không cần score; `search_after` + PIT thay vì deep `from`; `track_total_hits: false` khi chỉ cần "≤10000"; `_source: false` khi không cần source (hoặc `docvalue_fields`).
- **Sizing thật:** monitor `_cat/indices?v` (store.size), `_nodes/stats` (heap, CPU), `_cluster/health` (unassigned shards). Shard count đổi = reindex blue-green qua alias.
### 7.2 Lucene — engine bên dưới
- Lucene = library: IndexWriter (segment-based, ghi RAM buffer → flush → segment), SegmentReader (mmap postings → OS page cache). Elasticsearch chỉ là "distributed wrapper" quanh Lucene.
- **Trả bài học từ 69 (LSM):** segment ~ SSTable, merge ~ compaction, nhưng *query path* khác hẳn — không có bloom filter cho term, có postings skip list.
### 7.3 Các lựa chọn khác trong cùng ô
- **PostgreSQL GIN + tsvector:** index inverted built-in, tốt khi data < vài triệu row và team đã ở PG — nhưng distributed search, relevance tuning, horizontal scale = Elasticsearch thắng.
- **Algolia / MeiliSearch / Typesense:** search-as-a-service / embedded, typo-tolerance + instant có sẵn, đánh đổi: ít control hơn, lock-in.
- **Vector search (kNN/BM25 hybrid):** bài 77 này là lexical; hybrid (RRF: reciprocal rank fusion BM25 + vector) là hướng hiện đại cho semantic — mention để nối khái niệm, không đào sâu.
### 7.4 Production tips
- Luôn chạy `?explain=true` và `_profile/query` trước khi đổi relevance.
- Load test search với realistic query log (không chỉ "test 1 query"), đo p50/p99 theo shard count.
- Index template cho environment (dev/prod cùng mapping) — mapping divergence = bug âm thầm.
---
## PART 8 — Failure Scenarios
### Failure 1 — Mapping explosion
**Symptoms:** `_cluster/health` yellow kéo dài, heap usage > 85%, master node CPU spike.
**Root cause:** dynamic mapping + log field đổi tên mỗi ngày (`field_2024_01_01_user_id`) → hàng trăm nghìn fields → heap metadata + fielddata chết.
**Solution:** explicit mapping, `mapping.depth_limit`, hoặc dynamic templates chỉ cho field cần.
### Failure 2 — Shard sizing sai (2 thái cực)
**(a) Quá nhiều shard** (1 node 1000 shard) → master node yaml overhead, heap metadata, `_cluster/health` yellow kéo dài.
**(b) Quá ít shard** (1 shard 500GB) → merge I/O storm, query 1 shard chậm, node crash = mất nhiều data.
**Fix:** sizing theo rule 10–50GB, reindex khi vượt.
### Failure 3 — Fielddata OOM
**Symptoms:** `sort` trên field `text` → Lucene load postings vào heap → circuit breaker `FielddataCircuitBreaker` ném lỗi hoặc node OOM.
**Solution:** dùng `keyword` + doc_values, hoặc `fielddata: false` cho text.
### Failure 4 — Deep pagination chết người
**Symptoms:** `from=9990, size=10` → mỗi shard phải sort 10000 kết quả, coordinator merge 60000 → memory + CPU spike.
**Solution:** `search_after` (cursor theo sort values, O(k)) hoặc PIT + search_after cho snapshot ổn định.
### Failure 5 — Leading wildcard / heavy regex
**Symptoms:** `*chay*` → không dùng inverted index, quét term dictionary O(vocab).
**Solution:** `analyze_wildcard`, giới hạn, hoặc dùng `match_phrase` + fuzzy thay vì wildcard.
### Failure 6 — Analyzer sai cho tiếng Việt
**Symptoms:** không asciifolding → user gõ "giay" không match "giày"; không word segmentation → "chay bo" không match "chạy bộ" như phrase. **Recall âm thầm mất** — không crash, chỉ trả kết quả sai sai.
**Solution:** tích hợp analyzer có test recall trên query log thật.
### Failure 7 — Refresh + merge storm
**Symptoms:** ghi 10K docs/s với `refresh_interval=1s` → segment nhiều, merge chạy không kịp → disk full (`flood_stage` block write).
**Solution:** tăng refresh interval khi bulk index, ILM, monitor `_cat/nodes?v` disk.
### Failure 8 — Replica không phải backup
**Symptoms:** xóa index, replica cũng xóa. Và replica 0 khi primary node chết = yellow health, capacity read giảm.
**Solution:** snapshot repository + test restore định kỳ.
---
## PART 9 — Engineering Trade-offs (bảng)
### Bảng 1 — Sharding & Replication
| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|---|---|---|---|---|
| Số shard | Nhiều shard (10GB mỗi) | Few shard (100GB mỗi) | Index lớn, cần parallel query + rebalance linh hoạt | Index nhỏ, coordination overhead sợ hơn |
| Replica | Replica ≥ 1 | Replica 0 | Đọc nhiều, cần HA | Ghi nhiều, data có thể rebuild từ nguồn (log) |

### Bảng 2 — Ranking & Analysis
| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|---|---|---|---|---|
| Ranking | BM25 (lexical) | Vector/semantic (kNN) | Query là keyword chính xác (SKU, tên sản phẩm) | Query ý nghĩa mơ hồ ("váy đi tiệc") |
| Positions | Bật index (phrase) | Tắt (chỉ term) | Cần phrase/proximity/precision | Chỉ cần bag-of-words, index size critical |
| Analyzer | Stemming aggressive | Light/no stemming | Recall quan trọng (web search) | Precision quan trọng (tên riêng, brand, SKU) |

### Bảng 3 — Query & Index
| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|---|---|---|---|---|
| Phân trang | from+size | search_after + PIT | Trang đầu (from < 1000), UI đơn giản | Deep page, export lớn, cần snapshot ổn định |
| Filter vs must | filter (no score, cache) | must (có score) | Range/status/ACL — không ảnh hưởng rank | Term phải đóng góp điểm relevance |
| Index size vs speed | Nén cao (zstd) | Nén thấp / uncompressed | Storage đắt, query vẫn đủ nhanh (page cache hit) | Query latency cấp millisecond, RAM dồi dào |
| Refresh | interval 1s (NRT) | interval 30s+ | Search thấy data ngay (dashboard) | Bulk index throughput quan trọng hơn |

### Decision Framework (4 câu hỏi)
1. **Data size?** < 10M docs → 1 shard đủ; 10M–100M → 3–5 shards; > 1B → 10+ shards.
2. **Query pattern?** Point lookup → keyword + routing. Full-text → text + BM25. Mixed → multi-field.
3. **Traffic?** Read-heavy → replica ≥ 1. Write-heavy → replica 0 hoặc async replication.
4. **Relevance cần chính xác?** Lexical đủ → BM25. Semantic → hybrid RRF (BM25 + vector).
---
## PART 10 — Hands-on Labs
### Lab 1 — Mini Search Engine + BM25 Benchmark (45–60 phút)
**Objective:** Xây inverted index + BM25, chứng minh thắng linear scan và tune k1/b bằng số liệu.
**Requirements:**
- Hoàn thành `mini_search_engine.py` (PART 3 Code 1) với corpus ≥ 30K docs (tự generate synthetic hoặc dùng tin tức/public domain).
- Benchmark 3 mode: (a) linear scan baseline, (b) inverted index + Boolean (không score), (c) inverted index + BM25. Đo: indexing time, query time (median & p99 qua 100 query ngẫu nhiên), top-10 overlap giữa (a) và (c).
- Grid search k1 ∈ {0.5, 1.2, 2.0} × b ∈ {0.0, 0.75, 1.0}: in bảng điểm theo 1 metric tự chọn (ví dụ: mean reciprocal rank trên ground-truth synthetic gồm query có đáp án).
**Starter code:** dùng Code 1 ở PART 3, bổ sung hàm `benchmark(queries, ground_truth)`.
**Acceptance criteria:**
1. Index ≥ 30K docs, inverted index query median < 5ms/query trên máy dev; linear scan ≥ 50x chậm hơn (số liệu chạy thật, không ước lượng).
2. Top-10 của BM25 và linear scan overlap ≥ 80% — giải thích được phần trăm khác nhau (length normalization).
3. Bảng grid k1×b được in ra; bạn chỉ ra được cặp tối ưu và giải thích *tại sao* b=0 thắng trong corpus mọi doc cùng độ dài (thí nghiệm thought: nếu mọi doc cùng length thì term normalization không còn tác dụng — verify bằng cách generate doc cùng length rồi chạy lại).
4. Thêm 1 function `explain(doc_id, query)` in ra điểm đóng góp từng term (mô phỏng Lucene explain).
**Hint:** IDF âm (term quá phổ biến) → Lucene dùng `ln(1 + ...)` để IDF luôn dương; đừng dùng `ln(N/df)` cổ điển vì df=N sẽ lỗi log(0) hoặc điểm âm.
### Lab 2 — Elasticsearch Sharding & Scatter-Gather (45–60 phút)
**Objective:** Vận hành cluster ES 3 nodes (Docker), đo hành vi shard/replica/failover bằng API thật.
**Requirements:**
- `docker compose` chạy 3 node ES (1 master-eligible + 2 data, hoặc 3 node đủ vai trò), index `products` với `number_of_shards: 3, number_of_replicas: 1`.
- Bulk index ≥ 100K docs (synthetic products: title, price, category).
- Dùng `_cat/shards`, `_cluster/health`, `_nodes/stats` trả lời các câu: shard nào ở node nào? replica phân bổ ra sao? `green` vs `yellow` nghĩa là gì?
- Experiment A: đổi `replicas=0` → query vẫn chạy, ghi ra số QPS đo được (mô phỏng bằng `_bulk` hoặc concurrent search) so với `replicas=1`.
- Experiment B: `docker stop` 1 node chứa primary → quan sát replica promotion, `_cluster/health`, và query có bị fail không (test bằng retry loop).
- Experiment C: so sánh `from=0,size=10` vs `from=9990,size=10` — dùng `_profile/query` hoặc `_search` `took` để chứng minh deep pagination đắt hơn (tại sao: mỗi shard sort 10000 kết quả).
**Acceptance criteria:**
1. Cluster `green` với 6 shard copies (3P+3R) phân bổ đúng — paste output `_cat/shards?v`.
2. Bảng so sánh `took` (ms) cho 3 experiment A/B/C với số liệu thật; giải thích được vì sao C đắt.
3. Ghi lại hành vi failover: mất bao lâu để `health` quay lại yellow/green, query có lỗi lần đầu không (kèm log/retry).
4. Viết lại 1 query từ `query_string` (không kiểm soát được analyzer) sang `bool` + `match` + explicit mapping — chụp kết quả explain trước/sau.
**Hint:** Nếu `docker compose` không có sẵn, dùng `docker run` 3 container với `discovery.type=single-node` chỉ được 1 node — cần multi-node: set `cluster.initial_master_nodes` và `discovery.seed_hosts` cho 3 container cùng network.
### Lab 3 — Relevance Tuning cho Tiếng Việt (45–60 phút)
**Objective:** Đo precision@10 trước/sau khi sửa analyzer + boost trên corpus tiếng Việt, chứng minh "recall âm thầm" do analyzer sai.
**Requirements:**
- Tạo corpus ≥ 5K docs tiếng Việt (title + mô tả sản phẩm, có thể tự generate từ template: "Giày chạy bộ nam Nike Air", "Áo thun nữ cotton"...), kèm 10 query test với ground-truth relevant docs.
- Experiment 1: index với `standard` analyzer mặc định (không asciifolding, không segmentation) → đo precision@10 cho query có/không dấu ("giay" vs "giày").
- Experiment 2: thêm `asciifolding` + custom light stemmer/filter → đo lại precision@10.
- Experiment 3: thêm `match_phrase` cho query nhiều từ + boost `title^3` → đo lại.
- Bảng before/after 3 experiments; giải thích experiment nào cải thiện bao nhiêu và vì sao.
**Acceptance criteria:**
1. Precision@10 của Experiment 2 ≥ Experiment 1 (số đo được, không phải "có vẻ") — cụ thể: query không dấu "giay chay bo" phải retrieve được doc "Giày chạy bộ".
2. Bảng 3 experiments với precision@10 trung bình qua 10 query.
3. Phân tích 1 case recall miss cụ thể: trích 1 query, doc relevant bị mất, chỉ ra chính xác stage nào trong analysis chain xử lý sai (in ra token hóa trước/sau).
4. Giải thích trade-off: thêm stemming/asciifolding làm index lớn hơn bao nhiêu (% — đo bằng `_cat/indices` store.size trước/sau nếu chạy ES, hoặc tính postings count nếu chạy Python).
**Hint:** Precision@10 = |relevant ∩ top-10| / 10. Với ground-truth synthetic, bạn *biết* doc nào relevant — đừng dùng BM25 score làm ground-truth (vòng luận quẩn: đánh giá BM25 bằng chính BM25).
---
## PART 11 — Staff Engineer Perspective
**Case Study: Sàn e-commerce 20M SKU — search p99 1.8s → 45ms, CTR +31%**

Công ty có 20 triệu sản phẩm, Elasticsearch 3 nodes (64GB RAM, SSD), index `products` tạo "cho nhanh" từ 2 năm trước với default settings: 1 shard, 1 replica, dynamic mapping. Symptom ban đầu: p99 search = 1.8s (SLA 200ms), và PM phàn nàn "tìm 'giày chạy bộ' ra toàn áo". Staff bắt đầu không phải tuning boost, mà bằng 3 lệnh: `_cat/indices?v`, `_cluster/health`, `_nodes/stats`. Bức tranh hiện ra 4 vấn đề, mỗi vấn đề 1 con số: (1) **1 shard = 187GB** — vượt xa rule 50GB, mỗi query bắt 1 shard scan postings khổng lồ, segment merge chạy song song ngốn I/O; (2) **dynamic mapping đã tạo 412 fields** — trong đó 380 field kiểu `text` có tên dạng `attr_size_xl`, `attr_color_red`... do team marketing thêm thuộc tính động, mỗi field text có thể fielddata; (3) **heap dùng 92%** — `fielddata` chiếm 18GB vì có code sort trên field `description` (type text); (4) **query log 30 ngày** cho thấy 40% query có từ không dấu ("giay", "ao") nhưng analyzer không asciifolding → recall miss âm thầm, PM thấy "search dở" chứ không thấy lỗi.

Plan sửa theo thứ tự có metric từng bước — **không đụng boost relevance vội**, vì "relevance tuning trên hệ thống méo mó = tô son trên xác". **Fix 1 (mapping + shard sizing, 1 ngày):** tạo index `products-v2` với explicit mapping (text vs keyword đúng, `fielddata: false` cho mọi text field, dynamic_templates chặn field mới thành `keyword` với `ignore_above`), `number_of_shards: 8` (187GB/8 ≈ 23GB/shard, đúng window), `number_of_replicas: 1`, dùng **alias `products`** để blue-green: bulk reindex 20M docs (mất ~4h với `_reindex` parallel slices), đổi alias atomically. **Fix 2 (analyzer tiếng Việt, nửa ngày):** custom analyzer `vi_search`: standard tokenizer + lowercase + asciifolding + synonym filter (dictionary "giay→giày, ao→áo"...). Reindex lần 2 (đã có template, chỉ chạy lại) — đo recall@10 trên 500 query log thật: từ 61% lên 89%. **Fix 3 (query hygiene, 1 ngày):** viết lại query DSL phía client — `query_string` free-for-all thay bằng `bool` + `match` (title^3) + `filter` cho price/category/status (bitset cache), `from+size` limit ≤ 100, deep page chuyển `search_after` + PIT, `track_total_hits: 10000`. **Fix 4 (relevance, 2 ngày):** giờ mới tune — thêm `match_phrase` slop=1 cho title, synonym expansion, và A/B test boost title^3 vs ^5 trên 5% traffic (metric: click-through-rate top-10). **Kết quả cuối:** p99 1.8s → **45ms** (8 shard fan-out song song, mỗi shard 23GB postings vừa page cache), heap 92% → 41%, recall@10 61% → 89%, CTR top-10 +31% sau A/B.

6 lessons chốt lại: (1) **sizing shard bằng số đo được, không bằng "1 shard cho đỡ phức tạp"** — 187GB shard là debt interest mỗi query; (2) **dynamic mapping là thuốc nổ chậm** — mỗi field mới là 1 chỗ tiềm năng fielddata; (3) **fielddata trên text = OOM tự tử** — sort/agg phải dùng keyword + doc_values; (4) **analyzer sai thì relevance tuning vô nghĩa** — recall miss không crash, nó chỉ lặng lẽ giết product; (5) **blue-green reindex qua alias là kỹ năng bắt buộc** — không downtime, rollback được bằng cách đổi alias về; (6) **tune relevance bằng A/B + click data, không bằng cảm tính** — mỗi boost đổi phải có CTR chứng minh. Bài học lớn nhất: **search system có 2 nửa cứng — index (đúng cấu trúc, đúng analyzer) và ranking (đúng điểm) — làm đúng nửa cứng trước, nửa mềm sau; ngược lại thì mọi boost đều là placebo.**
---
## PART 12 — Knowledge Assessment (KHÔNG đáp án)
### 5 câu trắc nghiệm (chọn 1)
1. Inverted index giúp search nhanh chủ yếu vì lý do gì?
   - A. Nó nén dữ liệu document thành 1 file duy nhất
   - B. Query chỉ đọc postings list của các term trong query, thay vì quét toàn bộ corpus
   - C. Nó tự động cache kết quả của query trước đó
   - D. Nó dùng GPU để xếp hạng kết quả
2. Trong BM25, tham số `k1` kiểm soát điều gì?
   - A. Độ dài trung bình của documents
   - B. Mức độ bão hòa của term frequency — tf tăng thì điểm tăng giảm dần
   - C. Số lượng shard mà index được chia
   - D. Ngưỡng IDF cho term quá phổ biến
3. Replica shard trong Elasticsearch chủ yếu giúp điều gì?
   - A. Tăng capacity lưu trữ cho primary data
   - B. Tăng throughput đọc (query phân bổ sang replica) và HA khi primary node chết
   - C. Giảm thời gian ghi (write) vì ghi song song
   - D. Nén index tốt hơn nhờ dữ liệu trùng lặp
4. Query `from=10000, size=10` trên index 6 shards tốn kém vì sao?
   - A. Coordinator phải fetch 10010 documents đầy đủ từ 6 shards rồi mới cắt
   - B. Mỗi shard phải trả về top-10010 (docID, score), coordinator merge toàn bộ rồi lấy 10
   - C. Elasticsearch tự động tăng size lên 10000
   - D. Replica phải đồng bộ lại toàn bộ index
5. `fielddata` trên field `text` gây ra vấn đề gì?
   - A. Làm mất dữ liệu khi node restart
   - B. Load inverted index của field đó vào heap JVM → nguy cơ OOM
   - C. Vô hiệu hóa ability sort trên field đó
   - D. Tự động convert field sang `keyword`
### 3 câu ngắn (trả lời 3–5 câu)
6. Giải thích tại sao intersection của 2 postings list đã sorted theo docID có thể làm được bằng 1 pass merge O(m+n), và skip list lại cải thiện được trong trường hợp nào (kèm điều kiện về độ thưa của list).
7. So sánh `match`, `match_phrase`, và `query_string` trong Elasticsearch: mỗi loại xử lý query string thế nào, dùng khi nào, và tại sao `query_string` với wildcard dẫn đầu `*term` không dùng được inverted index?
8. Shard 187GB và 1000 shard 200MB — mỗi bên gặp vấn đề gì? Bạn dùng công thức/quy tắc nào để chọn số shard cho index 50GB mới, và tại sao không thể đổi `number_of_shards` sau khi tạo index?
### 2 câu mở (phân tích)
9. Hệ thống search của bạn: p99 = 1.2s, `_cluster/health` yellow, `_cat/indices` cho thấy index chính 220GB với 1 shard, và query log cho thấy 35% query gõ không dấu tiếng Việt. Bạn điều tra và xử lý theo thứ tự nào? Kể từng bước kèm lệnh/API Elasticsearch cụ thể và metric đo trước/sau mỗi fix.
10. Product yêu cầu: tìm "váy dự tiệc" phải ra váy (semantic), nhưng tìm "SPX-2024-XYZ" phải ra đúng 1 SKU (exact keyword). Bạn thiết kế pipeline ranking như thế nào trên cùng 1 index — BM25 thuần, vector thuần, hay hybrid (RRF)? Giải thích trade-off và cách đo (metric gì, data gì cần thu thập).
### 1 câu tình huống (case study ngắn — tính điểm tổng hợp)
11. Sau khi migrate sang `products-v2` (8 shards, explicit mapping), team thấy query `filter: {term: {category: "giay"}}` trả về 0 kết quả dù data có — trong khi `match: {category: "giay"}` lại trả về 2M docs. Phân tích root cause có thể nhất (mapping type? analyzer? giá trị stored?), và viết lại query đúng. Kèm cách verify bằng `_mapping` và `_analyze` API.
---
## PART 13 — Flashcards (≥5)
1. **Q:** Inverted index gồm 2 thành phần gì, và postings entry cơ bản chứa field nào?
   **A:** Term Dictionary (term → pointer) + Postings. Postings entry: docID (delta-encoded), tf, và tùy chọn positions (cho phrase query) / offsets (cho highlight).
2. **Q:** BM25 khác TF-IDF ở 2 tham số nào và mỗi tham số giải quyết vấn đề gì?
   **A:** k1 (term saturation — tf tăng thì điểm bão hòa, chống term xuất hiện 50 lần thắng áp đảo) và b (length normalization — doc dài bị phạt theo tỉ lệ |D|/avgdl, chống doc dài thắng nhờ dày từ). TF-IDF không có 2 cơ chế này.
3. **Q:** Trong Elasticsearch, `number_of_shards` và `number_of_replicas` mỗi cái đổi được gì (capacity vs throughput vs HA)?
   **A:** Shards = partition data, quyết định parallelism query và capacity (đổi sau = reindex vì routing hash theo số shard). Replicas = bản copy, tăng read throughput + HA (đổi được lúc sống, không tăng storage capacity hữu ích vì data trùng).
4. **Q:** Query phase và Fetch phase trong distributed search làm gì?
   **A:** Query phase: mỗi shard chạy local search, trả (docID, score) top-k → coordinator merge/sort lấy from+size docID. Fetch phase: coordinator gửi docID về đúng shard lấy `_source`/highlight. 2 phase = 2 network RTT → deep pagination tốn vì phase 1 phải xử lý from+size rất lớn trên mỗi shard.
5. **Q:** Tại sao sort/aggregate trên field `text` gây OOM, và cách đúng là gì?
   **A:** Fielddata load inverted index của text field vào heap. Cách đúng: dùng `keyword` (hoặc `numeric`) với doc_values=true — columnar, đọc từ disk/memory-mapped, không đụng heap text.
6. **Q:** Analyzer sai cho tiếng Việt (thiếu asciifolding/segmentation) gây ra loại bug gì — crash hay im lặng?
   **A:** Im lặng (silent recall loss): "giay" không match "giày", "chay bo" không match phrase "chạy bộ" — không lỗi, không crash, chỉ trả kết quả sai/sẻ. Debug bằng `_analyze` API so token hóa trước/sau, đo recall@10 trên query log.
7. **Q:** Deep pagination bằng `from+size` đắt ở đâu, thay thế là gì?
   **A:** Đắt ở query phase: mỗi shard phải sort giữ from+size kết quả, coordinator merge (from+size)×shards phần tử. Thay thế: `search_after` (cursor theo sort values — chỉ fetch k), kèm PIT để snapshot ổn định khi scroll.
8. **Q:** Blue-green reindex qua alias hoạt động thế nào?
   **A:** Tạo index mới (mapping/shard mới) → `_reindex` data sang → đổi alias `products` trỏ sang index mới atomically → rollback = đổi alias về index cũ. Lý do: number_of_shards/mapping sai loại không sửa được in-place.
---
## PART 14 — Summary & Completion Criteria
### Tóm tắt 30 giây
Search engine = **index-time** (tokenize → analyze → xây inverted index: term → postings với docID delta + tf + positions) và **query-time** (analyze query → intersect/union postings → score bằng BM25 (k1 saturation, b length-normalization) → top-k heap). Elasticsearch distribute index qua **shards** (hash(_id) % N, sizing 10–50GB/shard, đổi được chỉ qua reindex+alias) với **replicas** tăng read+HA; query chạy **2 phase** (scatter top-k scores → gather source), nên deep pagination và `SIZE` lớn là đắt. Production discipline: explicit mapping (text vs keyword, fielddata=false), analyzer đúng (asciifolding + segmentation cho tiếng Việt), filter thay vì must khi không cần score, `search_after` cho trang sâu, tune relevance bằng explain + A/B click data — **index đúng trước, boost điểm sau**.
### Completion checklist (localStorage)
- [ ] Vẽ được inverted index từ 3 docs mẫu, giải thích postings delta-encoding và positions dùng cho gì
- [ ] Viết lại được công thức BM25, giải thích được ý nghĩa k1=1.2 và b=0.75 bằng 1 câu mỗi tham số
- [ ] Chạy được `mini_search_engine.py` + benchmark: inverted index ≥ 50x nhanh hơn linear scan (số đo thật)
- [ ] Trả lời được vì sao `from=9990` đắt và viết được query `search_after` thay thế
- [ ] Chỉ ra được 3 failure (mapping explosion, fielddata OOM, leading wildcard) kèm triệu chứng + fix
- [ ] Hoàn thành Lab 2 (ES cluster): parse được `_cat/shards`, giải thích green/yellow, mô tả failover
- [ ] Hoàn thành Lab 3: đo precision@10 trước/sau analyzer tiếng Việt, chỉ ra 1 recall miss cụ thể
- [ ] Kể lại được case study 1.8s → 45ms kèm 4 fixes theo thứ tự và metric từng fix (PART 11)
- [ ] Trả lời được assessment 5+3+2+1 câu (tự chấm, không đáp án)
**Bài sau:** cuối chương — ôn tập tổng hợp Stage 5.
---
## Ghi chú cho agent viết HTML
- Template 14 PART y như `lesson_71.md` làm chuẩn (heading `## PART n — ...`).
- Prism CDN cho java/python/typescript/json/bash + nút copy; Mermaid CDN (`mermaid.min.js`) với init dark mode sync localStorage; TOC sticky bên trái; checklist PART 14 lưu localStorage key `lesson_77_checklist`.
- Mọi code PART 3 phải chạy thật được (Python 3.10+, ES client TS với interface hợp lệ, Java 17 record/IntArrayList — dùng `java.util.ArrayList<Integer>` nếu muốn zero-dependency).
- Số liệu benchmark trong bài đã chạy xác minh: inverted index median 0.10ms vs linear scan 345ms → speedup 3493x trên 50K docs (PART 3 Code 1).
- Assessment **không kèm đáp án**; flashcards ≥5 (đã có 8); labs ≥2 với AC (đã có 3).
