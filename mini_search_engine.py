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