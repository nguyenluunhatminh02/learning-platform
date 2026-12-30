# Answer Key – Lesson 77: Search Systems Internals — Inverted Index, Elasticsearch Sharding, Relevance Ranking, BM25

**Stage 05 | Module: Distributed Systems & SaaS | Lesson 77**
**Nguồn:** `lessons/stage-05/lesson_77.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Inverted index giúp search nhanh chủ yếu vì lý do gì?

**Đáp án: B) Query chỉ đọc postings list của các term trong query, thay vì quét toàn bộ corpus**

**Giải thích:**
- PART 4 nguyên tắc 2: "Postings list của một term hiếm = vài KB, thay vì scan 20M docs × 500KB/doc" — chính là đáp án B diễn đạt bằng con số.
- PART 2 Socratic: đường đi dữ liệu đổi từ O(N rows) xuống O(postings của term hiếm).
- Diagram 1 (PART 6): "query chỉ đụng postings của term nó cần, không đụng 20M docs".
- A sai: nén dữ liệu không phải lý do chính (nén có thật nhưng không đổi chiều truy vấn). C sai: không có "query cache" trong inverted index (segment có OS page cache nhưng đó không phải cơ chế chính). D sai: không dùng GPU trong Lucene/ES.

---

#### Câu 2 (C2): Trong BM25, tham số `k1` kiểm soát điều gì?

**Đáp án: B) Mức độ bão hòa của term frequency — tf tăng thì điểm tăng giảm dần**

**Giải thích:**
- PART 5.3: "k1 = 1.2 (saturation): tf=10 không '10 điểm' mà bão hòa → thêm lần xuất hiện thứ 11 gần như không đổi điểm."
- Công thức BM25: `tf·(k1+1) / (tf + k1·(...))` — khi tf → ∞, điểm hội tụ về `idf·(k1+1)` — đó là saturation.
- A sai: độ dài trung bình là `avgdl`, không phải tham số. C sai: số shard là `number_of_shards`, không liên quan BM25. D sai: IDF không có ngưỡng — Lucene dùng `ln(1 + (N − df + 0.5)/(df + 0.5))` để IDF luôn dương (Lab 1 Hint), không cắt ngưỡng.

---

#### Câu 3 (C3): Replica shard trong Elasticsearch chủ yếu giúp điều gì?

**Đáp án: B) Tăng throughput đọc (query phân bổ sang replica) và HA khi primary node chết**

**Giải thích:**
- PART 5.4: "Replica: copy của primary, phục vụ query song song; primary fail → replica promoted. Tăng replica = tăng read QPS, KHÔNG tăng storage capacity."
- Flashcard Q3: "Replicas = bản copy, tăng read throughput + HA (đổi được lúc sống, không tăng storage capacity hữu ích vì data trùng)".
- A sai: replica là dữ liệu trùng lặp — không tăng capacity (Failure 8: "replica không phải backup"). C sai: replica làm ghi **chậm hơn** vì phải sync. D sai: nén không liên quan replica.

---

#### Câu 4 (C4): Query `from=10000, size=10` trên index 6 shards tốn kém vì sao?

**Đáp án: B) Mỗi shard phải trả về top-10010 (docID, score), coordinator merge toàn bộ rồi lấy 10**

**Giải thích:**
- PART 5.4 (2-phase query): "Lý do `from=10000, size=10` vẫn bắt 10 shard xử lý 10010 kết quả mỗi shard" — mỗi shard local top-(from+size), coordinator merge rồi mới lấy 10.
- Failure 4 (PART 8): "`from=9990, size=10` → mỗi shard phải sort 10000 kết quả, coordinator merge 60000".
- A sai: fetch phase chỉ fetch **10 docID cuối cùng** đã chọn, không fetch 10010 documents đầy đủ (đó chính là lý do có 2 phase — tiết kiệm _source transfer). C sai: ES không tự tăng size. D sai: replica không đồng bộ lại index khi query.

---

#### Câu 5 (C5): `fielddata` trên field `text` gây ra vấn đề gì?

**Đáp án: B) Load inverted index của field đó vào heap JVM → nguy cơ OOM**

**Giải thích:**
- PART 7.1: "**Fielddata trên `text` = load toàn bộ inverted index vào heap → OOM** — lỗi kinh điển #1 của người mới."
- Failure 3 (PART 8): "sort trên field `text` → Lucene load postings vào heap → circuit breaker `FielddataCircuitBreaker` ném lỗi hoặc node OOM."
- Case study PART 11 (issue 3): "heap dùng 92% — fielddata chiếm 18GB vì có code sort trên field `description` (type text)".
- A sai: không mất dữ liệu khi restart (fielddata là cache, rebuild được nhưng tốn RAM). C sai: fielddata chính là thứ **cho phép** sort — nhưng bằng cách đốt heap. D sai: không tự convert type — phải rebuild index mới đổi được mapping.

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): Tại sao intersection của 2 postings list đã sorted theo docID có thể làm được bằng 1 pass merge O(m+n), và skip list lại cải thiện được trong trường hợp nào (kèm điều kiện về độ thưa của list)?

**Đáp án:**

**1) Merge O(m+n):**
- Hai list đều sorted theo docID ↑ → dùng 2 con trỏ (i, j) giống merge-sort: so sánh `a[i]` vs `b[j]`.
- `a[i] < b[j]` → i++ (doc a nhỏ hơn không thể nằm trong intersection, vì mọi doc sau `a[i]` còn lớn hơn nữa — sorted đảm bảo prune).
- `a[i] > b[j]` → j++; bằng nhau → ghi kết quả, cả 2++.
- Mỗi bước chỉ advance 1 trong 2 con trỏ → tối đa m+n bước = **O(m+n) 1 pass**, không cần random access, sequential access tốt cho CPU cache (PART 3 Code 3: "linear merge thường thắng in-memory nhờ sequential access + cache locality").

**2) Skip list cải thiện khi nào:**
- **Điều kiện: list thưa (sparse)** — docID cách nhau xa, hai list không overlap nhiều.
- Skip pointer mỗi block 128 entries (PART 5.1): khi `a[i] < b[j]` mà `a[i]` còn cách target `b[j]` rất xa, ta nhảy thẳng `i = skip[i]` thay vì i++ từng bước.
- **Cải thiện đúng lúc:** pattern "advance far" — 1 list rất thưa (mục tiêu nhảy xa), list kia dày. Đo trong Code 3 Scenario 2: 2.37 tỷ bước linear → 37 triệu bước skip = **63.9x fewer steps**.
- **Không cải thiện khi:** full intersection 2 list cùng density in-memory → skip overhead nhảy có kiểm tra làm chậm hơn (~0.79x, Code 3 Scenario 1).
- **Trong Lucene:** lợi ích skip biểu hiện ở **disk I/O** (không đọc block trung gian) và khi postings không load hết vào RAM — không phải CPU so sánh nhanh hơn.

**3) Tóm tắt:** sorted → merge O(m+n) 1 pass; skip list đổi overhead nhảy lấy số bước/IO khi list thưa và target nhảy xa — chọn theo bottleneck (disk vs CPU).

---

#### Câu 7 (C7): So sánh `match`, `match_phrase`, và `query_string` trong Elasticsearch: mỗi loại xử lý query string thế nào, dùng khi nào, và tại sao `query_string` với wildcard dẫn đầu `*term` không dùng được inverted index?

**Đáp án:**

| Query type | Xử lý query string | Dùng khi nào |
|---|---|---|
| **`match`** | Query string được **analyze** bằng analyzer của field → thành nhiều term → mặc định **OR** (đặt `operator: "and"` để ép AND); có scoring | Full-text search mặc định; user gõ tự nhiên; kết hợp `bool` + `filter` |
| **`match_phrase`** | Query string cũng analyze → yêu cầu các term xuất hiện **cạnh nhau** (đúng thứ tự, cách nhau ≤ `slop` positions) — dùng **positions** trong postings | Precision cao: tên riêng, cụm từ ("giay chay" phải cạnh nhau), cải thiện rank với proximity |
| **`query_string`** | Mini query language: `AND/OR/NOT`, `field:term`, wildcard `*?`, fuzzy `~`, boost `^` — mỗi term vẫn analyze theo field; **power user syntax** | Query phức tạp từ user biết cú pháp; **nguy hiểm** với input free-for-all (case study PART 11: thay bằng `bool`+`match`) |

**Tại sao `*term` (leading wildcard) không dùng được inverted index:**
- Inverted index tra được "term này có trong docs nào" **chỉ khi biết chính xác term** (tra term dictionary → postings pointer).
- Leading wildcard `*chay*` = **substring match trên toàn bộ vocabulary** — không biết term đích, nên phải **quét term dictionary O(vocab)** rồi mới lấy postings từng term khớp (PART 8 Failure 5: "không dùng inverted index, quét term dictionary O(vocab)").
- Trái lại, prefix wildcard `chay*` có thể dùng (FST/term dictionary hỗ trợ range scan theo prefix), nhưng leading `*` thì không.
- Fix: `analyze_wildcard`, giới hạn, hoặc `match_phrase` + `fuzzy` (Levenshtein automaton, edit distance 1–2 — PART 5.6).

---

#### Câu 8 (C8): Shard 187GB và 1000 shard 200MB — mỗi bên gặp vấn đề gì? Bạn dùng công thức/quy tắc nào để chọn số shard cho index 50GB mới, và tại sao không thể đổi `number_of_shards` sau khi tạo index?

**Đáp án:**

**1) Shard 187GB (quá ít shard — Failure 2b):**
- Vượt xa rule 10–50GB → merge/query chậm, node disk pressure; mỗi query fan-out ít shard nhưng mỗi shard scan postings khổng lồ, khó parallelize.
- Node crash = mất nhiều data cùng lúc (1 shard = đơn vị fault domain).
- Case study: "1 shard = 187GB — vượt xa rule 50GB, mỗi query bắt 1 shard scan postings khổng lồ, segment merge chạy song song ngốn I/O".

**2) 1000 shard 200MB (quá nhiều shard — Failure 2a):**
- Master node yaml/cluster-state overhead, heap metadata, thread pool coordination chết; `_cluster/health` yellow kéo dài (unassigned shards).
- Mỗi shard là 1 index mini riêng → overhead per-shard (file handle, memory) × 1000.

**3) Quy tắc chọn số shard cho index 50GB:**
- **Rule: 10–50GB/shard** (PART 5.5) → 50GB → **1–5 shards**, thực tế hay chọn **2–3 primary shards** (đủ parallel query + rebalance, không vượt window).
- Framework sizing theo docs (PART 9): <10M docs → 1 shard; 10M–100M → 3–5; >1B → 10+ (kết hợp với GB rule).
- Công thức thực tế: `N_shards ≈ ceil(index_size / 20–30GB)` với safety margin.

**4) Tại sao không đổi `number_of_shards` sau tạo:**
- Routing: `shard = hash(_id) % number_of_shards` (PART 5.4) — doc đã map vào shard theo N cũ; đổi N → hash mod khác → doc không về đúng shard → **routing sai, mất dữ liệu logic**.
- Postings/segment đã ghi theo cấu trúc shard cũ — không có cơ chế redistribute in-place (split chỉ trường hợp hiếm, thực tế = reindex).
- **Đường production:** alias + reindex blue-green (PART 5.5, Flashcard Q8): tạo `products-v2` với N mới → `_reindex` → đổi alias `products` atomically → rollback = đổi alias về.

---

### C. Câu mở (2 câu — phân tích)

#### Câu 9 (C9): Hệ thống search của bạn: p99 = 1.2s, `_cluster/health` yellow, `_cat/indices` cho thấy index chính 220GB với 1 shard, và query log cho thấy 35% query gõ không dấu tiếng Việt. Bạn điều tra và xử lý theo thứ tự nào? Kể từng bước kèm lệnh/API Elasticsearch cụ thể và metric đo trước/sau mỗi fix.

**Đáp án: THỨ TỰ — "đo trước, fix cứng trước, fix mềm sau; KHÔNG tune boost vội" (tinh thần PART 11: "relevance tuning trên hệ thống méo mó = tô son trên xác").**

**Bước 0 — Baseline (30 phút, không fix gì):**
- `GET _cluster/health` → ghi status (yellow = replica unassigned?), number_of_nodes.
- `GET _cat/indices?v` → store.size, docs.count, pri/rep.
- `GET _cat/shards?v` → shard nào ở node nào, assigned/unassigned.
- `GET _nodes/stats` → heap.percent, CPU, fielddata memory.
- Chạy 20–50 query mẫu lấy `took` + p50/p99 (hoặc `_profile/query`).
- **Metric baseline:** p99=1.2s, health=yellow, 220GB/1 shard, 35% query không dấu.

**Bước 1 — Shard sizing (ưu tiên #1, 220GB 1 shard = Failure 2b):**
- Fix: tạo `products-v2` với `number_of_shards: 8` (220/8 ≈ 27GB/shard — đúng window 10–50GB), `number_of_replicas: 1`.
- `POST _reindex` (parallel slices) docs sang v2 → `POST _aliases` đổi alias `products` → v2 atomically.
- **Metric sau:** `_cat/indices` store.size phân đều 8 shard ~27GB mỗi; p99 giảm (parallel fan-out); `_cluster/health` xanh nếu replica phân bổ đủ.

**Bước 2 — Fix yellow + mapping discipline:**
- Yellow → `GET _cat/shards?v` tìm unassigned replica → thường do node đủ chỗ (disk watermark) hoặc master chưa assign → kiểm tra disk `GET _cat/allocation?v`; hoặc giảm `number_of_replicas` nếu node không đủ.
- Kiểm tra mapping: `GET products-v2/_mapping` — nếu còn dynamic fields → explicit mapping (`fielddata: false` cho mọi text, dynamic_templates chặn field mới → `keyword` + `ignore_above`).
- **Metric sau:** health=green; số fields ổn định; `GET _nodes/stats` heap.percent < 60% (không còn fielddata nổ).

**Bước 3 — Analyzer tiếng Việt (fix "recall âm thầm" — 35% query không dấu):**
- `POST _analyze` với analyzer mặc định: text "giay chay bo" → tokens ["giay","chay","bo"] không match "giày chạy bộ".
- Fix: custom analyzer `vi_search` = standard tokenizer + lowercase + **asciifolding** + synonym (giay→giày, ao→áo...) + light stemmer; tạo index template để môi trường dev/prod cùng mapping.
- Reindex (lần 2 — đã có template chỉ chạy lại).
- **Metric sau:** recall@10 trên 500 query log thật (target ~61% → ~89% theo case study); `_analyze` verify "giay" → token match doc "giày".

**Bước 4 — Query hygiene (p99 cuối cùng):**
- Viết lại query DSL: `query_string` free-for-all → `bool` + `match` (`title^3`) + `filter` cho range/status (bitset cache, không tính score).
- `from+size` limit ≤ 100; deep page → `search_after` + PIT; `track_total_hits: 10000` (hoặc `false`); `_source: false` khi không cần.
- **Metric sau:** p99 mục tiêu < 200ms; `_profile/query` cho thấy filter cache hit.

**Bước 5 — Chỉ MỚI tune relevance (sau khi 2 halves cứng đúng):**
- `match_phrase` slop=1 cho title, boost `title^3` vs `^5` A/B trên 5% traffic — **metric: CTR top-10**, không phải cảm tính.

**Trình tự tóm tắt (6 lesson PART 11):** sizing bằng số → chặn dynamic mapping → fielddata/keyword → analyzer đúng → query hygiene → A/B relevance. Mỗi bước 1 con số đo được, rollback được qua alias.

---

#### Câu 10 (C10): Product yêu cầu: tìm "váy dự tiệc" phải ra váy (semantic), nhưng tìm "SPX-2024-XYZ" phải ra đúng 1 SKU (exact keyword). Bạn thiết kế pipeline ranking như thế nào trên cùng 1 index — BM25 thuần, vector thuần, hay hybrid (RRF)? Giải thích trade-off và cách đo (metric gì, data gì cần thu thập).

**Đáp án: KHUYẾN NGHỊ — Hybrid BM25 + vector search (kNN) với Reciprocal Rank Fusion (RRF) trên cùng 1 index (PART 7.3 + Decision Framework câu 4 PART 9).**

**1) Tại sao không BM25 thuần:**
- "SPX-2024-XYZ" → BM25 thắng (keyword chính xác, SKU khớp exact token) — PART 9 Bảng 2: "Query là keyword chính xác (SKU, tên sản phẩm) → BM25".
- Nhưng "váy dự tiệc" semantic mơ hồ → BM25 chỉ match lexical "váy"/"tiệc", miss docs mô tả "đầm dạ hội", "party dress" — recall kém.

**2) Tại sao không vector thuần:**
- Vector kNN giỏi semantic nhưng **exact identifier yếu** — embedding của "SPX-2024-XYZ" có thể gần nhiều SKU khác; không guarantee ra đúng 1 doc.
- Latency cao hơn, index lớn hơn (vectors), khó explain.

**3) Thiết kế hybrid (cùng 1 index):**
- **Index:** mapping có cả `title`/`description` (text, BM25) + `title_vec`/`description_vec` (`dense_vector`, cosine) — embed khi index.
- **Query pipeline:** query → (a) BM25 `match` trên text fields, (b) kNN trên vector fields → 2 top-k danh sách → **RRF fusion**: `score(d) = Σ 1/(k + rank_i(d))` (k ~ 60) — không cần normalize điểm BM25 và cosine về cùng thang.
- **Routing/branch (tùy chọn):** query match pattern SKU (`^[A-Z]{2,3}-\d{4}-...$`) → boost exact `match` trên `sku` keyword; query tự nhiên → hybrid. Hoặc luôn hybrid — RRF tự nhiên ưu tiên doc top ở cả 2.
- **Đo (metrics):**
  - **Offline:** NDCG@10, MRR, recall@10 trên labeled set (query → relevant docs).
  - **Online:** A/B CTR@10, zero-result rate, "no-result" rate cho SKU queries.
- **Data cần thu thập:** click logs (query, doc clicked, position), query logs (frequency, zero-result queries), editorial judgments hoặc implicit labels (click = relevant) để train/eval.

**Trade-off nêu rõ:**
- Hybrid tăng complexity (2 đường score, embed pipeline, model version) + index size (vectors) — đổi lấy cả semantic lẫn exact.
- RRF ưu điểm: parameter-light (chỉ k), không cần blend weights; nhược: không dùng magnitude điểm, chỉ rank.
- PART 9 Decision Framework câu 4: "Lexical đủ → BM25. Semantic → hybrid RRF (BM25 + vector)" — 2 requirement trong 1 câu hỏi → hybrid.

---

### D. Câu tình huống (1 câu — case study ngắn, tính điểm tổng hợp)

#### Câu 11 (C11): Sau khi migrate sang `products-v2` (8 shards, explicit mapping), team thấy query `filter: {term: {category: "giay"}}` trả về 0 kết quả dù data có — trong khi `match: {category: "giay"}` lại trả về 2M docs. Phân tích root cause có thể nhất (mapping type? analyzer? giá trị stored?), và viết lại query đúng. Kèm cách verify bằng `_mapping` và `_analyze` API.

**Đáp án:**

**1) Root cause có thể nhất — check theo thứ tự:**

**(a) `category` là `keyword` nhưng giá trị stored khác chuỗi query:**
- `keyword` = không analyze → term query so **exact byte-level** với giá trị trong index.
- Data có thể lưu `"Giày"` (hoa), `"giày"` (có dấu), `"Giay "` (trailing space)… → `"giay"` ≠ giá trị → 0 kết quả.
- Nếu field là keyword chuẩn thì `match` cũng sẽ cho 0 — nhưng ở đây `match` trả 2M, nên nghiêng về (b); vẫn verify bằng `_mapping` để loại trừ.

**(b) `category` là `text` (đã analyze) — term query không analyze query string (khả năng cao nhất):**
- `term` query **không chạy analyzer** trên giá trị `"giay"` — nó tra thẳng inverted index với term `"giay"` nguyên bản.
- Field `text` đã analyze khi index: token trong index có thể khác `"giay"` raw (lowercase theo analyzer, stemming, giữ nguyên "Giày"... tùy mapping) → term `"giay"` không khớp token nào → 0 kết quả.
- `match` **có** analyze query → `"giay"` → token khớp được → 2M docs (mặc định OR, match 1 token là đủ — 2M hợp lý với field phổ biến).
- **Kết luận có khả năng nhất:** `category` là `text` (hoặc keyword không normalize) và **term query bypass analyzer** → mismatch giữa query raw và token đã analyze — lỗi kinh điển "term on analyzed field".

**2) Verify bằng API:**

```bash
# (a) Kiểm tra mapping — type của category là text hay keyword, analyzer nào
GET /products-v2/_mapping/field/category

# (b) Xem analyzer xử lý query "giay" thành gì
POST /products-v2/_analyze
{ "field": "category", "text": "giay" }
# → xem tokens trả về (lowercase? có dấu? stem gì?)

# (c) Xem giá trị stored thực tế trong _source
GET /products-v2/_search
{ "size": 5, "_source": ["category"],
  "query": { "match": { "category": "giay" } } }
# → so sánh category trong _source với chuỗi "giay"
```

**3) Query đúng (tùy kết quả mapping):**

- **Nếu category là `text` (full-text):** dùng `match` — nhưng đặt trong **`filter`** (không cần score, cache bitset được):
```json
{ "query": { "bool": { "filter": [ { "match": { "category": "giay" } } ] } } }
```
- **Nếu category nên là `keyword` (facet/filter/sort):** rebuild với `category: { type: "keyword" }` và **normalize giá trị khi index** (lowercase + asciifolding qua `normalizer` → `"giay"`), rồi:
```json
{ "query": { "bool": { "filter": [ { "term": { "category": "giay" } } ] } } }
```

**4) Điểm chốt:** `term` = exact, không analyze → chỉ đúng khi giá trị trong index đã normalize và là keyword; `match` = analyze → đúng cho text. Verify luôn bằng `_mapping` (type + analyzer) + `_analyze` (token thực tế) + `_source` (giá trị stored) — không đoán.

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Mini Search Engine + BM25 Benchmark | **45–60 phút** | Python 3.10+ |
| **Lab 2** | Elasticsearch Sharding & Scatter-Gather (3 nodes Docker) | **45–60 phút** | Docker + Elasticsearch 8.x |
| **Lab 3** | Relevance Tuning cho Tiếng Việt (precision@10) | **45–60 phút** | ES (hoặc Python mini-engine nếu không có Docker) |
| **Tổng 3 lab** | | **135–180 phút** | Khuyến nghị làm đủ 3; nếu thiếu thời gian: bắt buộc **Lab 1 + Lab 2** (Lab 3 có thể chạy trên mini-engine Python thay ES) |

---

### Lab 77.1 — Mini Search Engine + BM25 Benchmark (45–60 phút)

**Mục tiêu:** Xây inverted index + BM25, chứng minh thắng linear scan và tune k1/b bằng số liệu (PART 10 Lab 1).

**Gợi ý các bước:**
1. Hoàn thành `mini_search_engine.py` từ PART 3 Code 1 (Analyzer, InvertedIndex, BM25, generate_corpus, benchmark) — corpus ≥ 30K docs (Code 1 mặc định 50K, seed=42).
2. **AC1:** Chạy `python3 mini_search_engine.py` — verify: indexing ~50K docs xong; benchmark table in ra; **inverted + BM25 median < 5ms/query** và **speedup ≥ 50x** so với linear scan (bài tham chiếu 794x; máy dev khác số nhưng thứ tự >> là ổn định — số liệu phải chạy thật, không ước).
3. **AC2:** Top-10 overlap BM25 vs linear scan ≥ 80% (bài ~93.9%) — giải thích phần trăm khác: BM25 có idf + length normalization + saturation, baseline chỉ đếm overlap.
4. **AC3:** Grid search `k1 ∈ {0.5, 1.2, 2.0} × b ∈ {0.0, 0.75, 1.0}` — thêm hàm `benchmark_grid()` dùng ground-truth synthetic (query có đáp án known) → in bảng MRR (hoặc precision@10) cho 9 cặp. Chỉ ra cặp tối ưu.
   - **Thought experiment (bắt buộc):** generate corpus mà **mọi doc cùng độ dài** → chạy lại grid → `b=0` thắng (vì `|D|/avgdl = 1` mọi doc, length normalization không phân biệt) — verify bằng số, không chỉ nói.
5. **AC4:** `explain(doc_id, query)` in `(term, idf, contribution)` — mô phỏng Lucene explain; verify tổng contribution = score của doc đó.
6. **Bonus:** benchmark mode (b) "inverted + Boolean không score" tách riêng — chứng minh scoring tốn thêm nhưng vẫn << linear scan.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC4: speedup ≥ 50x số thật, overlap ≥ 80% có giải thích, grid 9 ô + thought experiment cùng-độ-dài chạy được, explain khớp score |
| 3/4 | Đúng AC1–AC2, grid in ra nhưng thiếu thought experiment cùng-độ-dài hoặc explain chưa verify bằng tổng |
| 2/4 | Index + search chạy được nhưng benchmark < 50x hoặc overlap không đo / copy số bài không tự chạy |
| ≤1/4 | Chỉ copy Code 1, không benchmark, không grid |

---

### Lab 77.2 — Elasticsearch Sharding & Scatter-Gather (45–60 phút)

**Mục tiêu:** Vận hành cluster ES 3 nodes (Docker), đo hành vi shard/replica/failover bằng API thật (PART 10 Lab 2).

**Gợi ý các bước:**
1. `docker compose` 3 node ES (cùng network, `cluster.initial_master_nodes` + `discovery.seed_hosts` — KHÔNG dùng `discovery.type=single-node` vì chỉ ra được 1 node; xem Hint Lab 2).
2. Tạo index `products`: `number_of_shards: 3, number_of_replicas: 1` + explicit mapping (`title` text, `price` double, `category` keyword).
3. Bulk index ≥ 100K docs synthetic (title, price, category) — dùng `_bulk` NDJSON, batch 5–10K docs/lần.
4. **AC1:** `GET _cat/shards?v` → paste output: 6 shard copies (3P+3R) phân bổ đúng trên 3 nodes; `GET _cluster/health` → **green**.
5. **AC2 — Experiment A (replica và throughput):** đổi `PUT products/_settings { "number_of_replicas": 0 }` → đo QPS concurrent search (ví dụ 20 threads × 100 query) so với `replicas=1` — ghi bảng `took`/QPS; giải thích: replica 0 → không node phụ phân tải → QPS đọc thấp hơn.
6. **AC3 — Experiment B (failover):** `docker stop` 1 node chứa primary → quan sát `_cluster/health` (yellow/red), chờ replica promoted → health quay lại; test query bằng retry loop — ghi: mất bao lâu, query có lỗi lần đầu không (kèm log/retry).
7. **AC4 — Experiment C (deep pagination):** so `from=0,size=10` vs `from=9990,size=10` — lấy `took` (ms) từ response hoặc `_profile/query` → chứng minh C đắt hơn; giải thích: mỗi shard sort giữ 10000 kết quả, coordinator merge 60000 phần tử (Failure 4).
8. **AC5:** Viết lại 1 query từ `query_string` sang `bool` + `match` + explicit mapping — chụp `?explain=true` trước/sau (trước: explain thô của query_string; sau: đóng góp từng term title^3).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC5 với output/`took` thật paste được, failover có timing + retry log, explain before/after |
| 3/4 | Cluster 3 node lên được + AC1 + AC4 (so sánh pagination), chưa đủ experiment failover có log |
| 2/4 | Chỉ index + query đơn giản, chưa đo replicas/QPS hay failover |
| ≤1/4 | Dùng single-node, không phân biệt được shard/replica trong output |

---

### Lab 77.3 — Relevance Tuning cho Tiếng Việt (45–60 phút)

**Mục tiêu:** Đo precision@10 trước/sau khi sửa analyzer + boost trên corpus tiếng Việt, chứng minh "recall âm thầm" do analyzer sai (PART 10 Lab 3).

**Gợi ý các bước:**
1. Tạo corpus ≥ 5K docs tiếng Việt (title + mô tả; có thể generate từ template: "Giày chạy bộ nam Nike Air", "Áo thun nữ cotton"...) + **10 query test với ground-truth relevant docs** (query không dấu "giay chay bo" → docs "Giày chạy bộ...").
2. **Experiment 1 — baseline:** index với `standard` analyzer (không asciifolding, không segmentation) → đo precision@10 trung bình qua 10 query; riêng query không dấu "giay chay bo" → precision@10 dự kiến **thấp** (miss docs "giày").
3. **Experiment 2 — analyzer:** thêm `asciifolding` + custom light stemmer/synonym filter (`vi_analyzer` như Code 2) → reindex → đo lại → **AC1: Experiment 2 ≥ Experiment 1**; query "giay chay bo" phải retrieve được doc "Giày chạy bộ".
4. **Experiment 3 — ranking:** thêm `match_phrase` cho query nhiều từ + boost `title^3` → đo lại precision@10.
5. **AC2:** Bảng 3 experiments × precision@10 trung bình (10 query).
6. **AC3 — phân tích 1 recall miss cụ thể:** trích 1 query, doc relevant bị mất ở Exp 1, chỉ ra stage nào trong analysis chain xử lý sai — in token hóa trước/sau bằng `POST _analyze` (hoặc `Analyzer.analyze()` trong Python) để chứng minh.
7. **AC4 — trade-off kích thước:** đo % index lớn hơn khi thêm stemming/asciifolding — `GET _cat/indices?v` (store.size trước/sau) nếu chạy ES, hoặc so sánh `len(idx.postings)` / tổng postings entries nếu chạy Python.

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ AC1–AC4: bảng 3 experiments số thật, case recall miss trích token được, % index size đo được |
| 3/4 | Exp2 ≥ Exp1 chứng minh + bảng đủ, nhưng thiếu phân tích recall miss cụ thể (token trước/sau) |
| 2/4 | Chỉ đo precision 1 lần, không có before/after analyzer, ground-truth dùng BM25 score (vòng luận quẩn) |
| ≤1/4 | Chỉ mô tả, không chạy query/measure |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Benchmark 3 mode + grid k1×b + explain | 4 |
| Lab 2 — ES cluster 3 shard/replica, failover, deep pagination | 4 |
| Lab 3 — Precision@10 3 experiments + recall miss + size trade-off | 4 |
| Giải thích kỹ thuật (why: postings path, scatter-gather, analyzer chain) | 4 |
| Vệ sinh lab (output thật, ghi version Python/ES/Docker, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 + Lab 2 (completion criteria: speedup ≥ 50x số thật + parse được `_cat/shards`); nếu chỉ làm 2 lab thì tối đa 15/20 và ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML) + lab **135–180 phút** → **~4–5.5 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First sàn e-commerce p99 1.8s):** 10 phút
- **PART 3 (Runnable Code ×3: mini_search_engine.py, ES TypeScript, SkipList Java):** 25 phút — chạy được Code 1 + Code 3 (Code 2 cần ES)
- **PART 4–5 (First Principles 6 nguyên tắc + Deep 5.1–5.6: inverted index, analysis, BM25, ES internals, sharding, relevance):** 35 phút
- **PART 6–9 (Mermaid ×4 + production + 8 failures + 3 bảng trade-off + decision framework):** 25 phút
- **PART 10 (Labs):** 135–180 phút
- **PART 11–12 (Case study 1.8s→45ms + Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy Code 1 (`mini_search_engine.py`) và Code 3 (Java skip list) → bắt đầu **Lab 1** (45–60 phút).
2. **Ngày 2 (~2h):** **Lab 2 ES cluster** (45–60 phút, cần Docker) + **Lab 3 relevance** (45–60 phút) → đọc PART 11 case study (4 fixes, 6 lessons).
3. **Ngày 3 (~1h):** PART 12 assessment 11 câu (tự chấm ≥ 8/11) + 8 flashcards + ôn Decision Framework 4 câu (PART 9).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: Inverted index = Term Dictionary + Postings; entry: docID (delta-encoded) + tf + positions/offsets
- F2: BM25 khác TF-IDF ở **k1** (term saturation) + **b** (length normalization) — TF-IDF không có 2 cơ chế này
- F3: `number_of_shards` = partition (đổi = reindex, routing hash mod N); `number_of_replicas` = copy (read throughput + HA, đổi được lúc sống)
- F4: Query phase = local top-k (from+size) → merge; Fetch phase = lấy _source → 2 RTT; deep pagination đắt vì phase 1
- F5: Sort/agg trên `text` = fielddata load inverted index vào heap → OOM; cách đúng = `keyword`/numeric + doc_values
- F6: Analyzer sai tiếng Việt = **silent recall loss** ("giay"≠"giày") — debug bằng `_analyze`, đo recall@10 trên query log
- F7: Deep `from+size` đắt ở query phase mỗi shard sort from+size → thay bằng `search_after` + PIT
- F8: Blue-green reindex qua alias: tạo index mới → `_reindex` → đổi alias atomically → rollback = đổi alias về (vì shards/mapping sai loại không sửa in-place)

**Completion Criteria (PART 14) — checklist:**
- ✅ Vẽ được inverted index từ 3 docs mẫu, giải thích postings delta-encoding và positions
- ✅ Viết lại công thức BM25, giải thích k1=1.2 và b=0.75 bằng 1 câu mỗi tham số
- ✅ Chạy được `mini_search_engine.py` + benchmark: inverted ≥ 50x nhanh hơn linear (số đo thật)
- ✅ Trả lời được vì sao `from=9990` đắt và viết được query `search_after` thay thế
- ✅ Chỉ ra được 3 failure (mapping explosion, fielddata OOM, leading wildcard) kèm triệu chứng + fix
- ✅ Hoàn thành Lab 2 (ES cluster): parse được `_cat/shards`, giải thích green/yellow, mô tả failover
- ✅ Hoàn thành Lab 3: đo precision@10 trước/sau analyzer tiếng Việt, trích 1 recall miss cụ thể
- ✅ Kể lại case study 1.8s → 45ms kèm 4 fixes theo thứ tự và metric từng fix (PART 11)
- ✅ Trả lời được assessment 5+3+2+1 = 11 câu (tự chấm ≥ 8/11)

**6 "luật bất biến" cần nhớ (tóm tắt PART 11 + 14):**
1. **Sizing shard bằng số đo được (10–50GB), không bằng "1 shard cho đỡ phức tạp"** — 187GB shard là debt interest mỗi query.
2. **Dynamic mapping là thuốc nổ chậm** — mỗi field mới là chỗ tiềm năng fielddata; luôn explicit mapping (text vs keyword).
3. **Fielddata trên text = OOM tự tử** — sort/agg phải dùng keyword + doc_values.
4. **Analyzer sai thì relevance tuning vô nghĩa** — recall miss không crash, nó lặng lẽ giết product; index đúng trước, boost điểm sau.
5. **Blue-green reindex qua alias là kỹ năng bắt buộc** — không downtime, rollback được bằng cách đổi alias về.
6. **Tune relevance bằng A/B + click data, không bằng cảm tính** — mỗi boost đổi phải có CTR chứng minh; giải thích bằng `explain` + `_profile/query`.

---

**Kết thúc Answer Key – Lesson 77**
