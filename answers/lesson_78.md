# Answer Key – Lesson 78: RAG Production Stack — Vector DB, Chunking, Retrieval Eval, Hybrid Search

**Stage 07 | Module: AI Engineering | Lesson 78**
**Nguồn:** `lessons/stage-07/lesson_78.html`
**Ngày tạo:** 2026-12-30
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (2 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): RAG pipeline gồm 2 pha chính nào?

**Đáp án: B) Ingestion phase và Retrieval phase**

**Giải thích:**
- PART 4 Nguyên tắc 1: "RAG = Retrieval + Generation... pipeline 2 pha: 1. Retrieval phase: tìm K chunks... 2. Generation phase: đưa K chunks + query vào LLM".
- PART 6 Diagram 1: minh họa 2 pha — Ingestion phase (documents → chunking → embedding → vector DB) và Retrieval phase (query → hybrid search → rerank → generation).
- PART 5.1: "Ingestion phase (trái)... Retrieval phase (phải)".
- A sai: RAG không phải training/inference (đó là paradigm của model training). C sai: embedding là 1 bước trong ingestion, không phải phase riêng; generation là 1 bước trong retrieval phase. D sai: chunking là bước trong ingestion, ranking là bước trong retrieval — không phải phase độc lập.

---

#### Câu 2 (C2): Chunking strategy nào tôn trọng ngữ nghĩa tự nhiên (paragraph/sentence boundary)?

**Đáp án: B) Semantic chunking**

**Giải thích:**
- PART 5.1: "Semantic chunking: Chia text ở paragraph/sentence boundary, tôn trọng ngữ nghĩa tự nhiên."
- PART 4 Nguyên tắc 2: "Chunk boundary nên tôn trọng ngữ nghĩa tự nhiên (paragraph, sentence) thay vì arbitrary token count."
- PART 6 Diagram 2: semantic chunking minh họa cắt theo Paragraph 1/2/3, không cắt giữa.
- A sai: fixed-size chia đều theo token count, có thể cắt giữa câu. C sai: late chunking embed toàn bộ doc trước rồi chunk ở embedding space — không cắt theo paragraph boundary (đó là research direction khác). D sai: random chunking không tồn tại trong bài.

---

#### Câu 3 (C3): Hybrid search kết hợp những gì?

**Đáp án: A) Vector search + BM25 search + RRF rerank**

**Giải thích:**
- PART 5.4: "Hybrid search kết hợp strength của BM25 (lexical matching) và vector search (semantic matching): 1. BM25 search... 2. Vector search... 3. RRF rerank."
- PART 3 Code 1: hàm `hybrid_search` gọi `vector_search` + `bm25_search` + `rrf_rerank`.
- PART 6 Diagram 3: sequence diagram cho thấy VectorSearch + BM25Search → RRF → LLM.
- B sai: cross-encoder rerank là phương án nâng cao hơn RRF, không phải thành phần mặc định của hybrid search trong bài. C sai: thiếu vector search. D sai: "keyword search" chính là BM25 — không có gì thêm, và thiếu RRF.

---

#### Câu 4 (C4): Metric nào đo "bao nhiêu % relevant chunks được retrieve trong top-k"?

**Đáp án: B) Recall@k**

**Giải thích:**
- PART 5.5: "recall@k: bao nhiêu % relevant chunks được retrieve trong top-k."
- PART 3 Code 1: `compute_metrics` tính `recall = len(set(retrieved_k) & relevant_set) / len(relevant_set)`.
- Flashcard Q4: "recall@k = bao nhiêu % relevant chunks được retrieve trong top-k."
- A sai: precision = |relevant ∩ retrieved| / |retrieved| (tỉ lệ retrieved là relevant, không phải % relevant được tìm thấy). C sai: MRR = vị trí của first relevant chunk. D sai: nDCG = quality of ranking có trọng số discount theo vị trí.

---

#### Câu 5 (C5): Failure mode nào là "silent" (không crash, chỉ trả lời sai)?

**Đáp án: C) Stale index**

**Giải thích:**
- PART 8 Failure 2: "Stale index: LLM trả lời outdated information... ingestion pipeline không chạy, hoặc chạy nhưng fail silently."
- PART 4 Nguyên tắc 4: "RAG failure mode thường silent (không crash, chỉ trả lời sai)".
- PART 11 case study: 12% ticket do "index chưa rebuild 3 tháng" — user không biết cho đến khi câu trả lời outdated bị phát hiện.
- A sai: vector DB down = crash/error rõ ràng (HTTP 500), user thấy ngay. B sai: OOM = crash. D sai: API timeout = error rõ ràng, retry được.

---

### B. Câu ngắn (3 câu, trả lời 3–5 câu mỗi câu)

#### Câu 6 (C6): Tại sao semantic chunking thường tốt hơn fixed-size chunking cho RAG? Kèm ví dụ.

**Đáp án mẫu:**

Semantic chunking tốt hơn vì **embedding đại diện đúng ngữ nghĩa của unit đã cắt** — nếu cắt giữa câu/paragraph, vector của chunk không phản ánh trọn vẹn ý nghĩa → retrieval sai.

- **Fixed-size fail**: Document có đoạn: "Điều khoản chấm dứt hợp đồng yêu cầu 60 ngày thông báo trước. [đoạn tiếp] Khách hàng có thể gia hạn thêm 12 tháng...". Fixed-size 512 token cắt ngay sau câu đầu → chunk A chỉ chứa "60 ngày thông báo", chunk B chứa phần gia hạn. Query "điều khoản gia hạn" có thể retrieve chunk A (vì có "điều khoản") nhưng mất context "gia hạn 12 tháng" nằm ở chunk B → LLM trả lời sai/truncated.
- **Semantic chunking succeed**: cắt theo paragraph boundary → mỗi paragraph (một ý hoàn chỉnh) nằm trọn trong 1 chunk → embedding đại diện đúng ngữ nghĩa → retrieve đúng chunk chứa cả "điều khoản" và "gia hạn".

Số liệu từ PART 3/5.1: semantic chunking recall@5 = 0.85 (vector) / 0.95 (hybrid) vs fixed_512 = 0.80/0.90 vs fixed_256 = 0.70/0.85.

*(3–5 câu: nêu nguyên lý unit ngữ nghĩa, ví dụ cắt mất context, dẫn số liệu.)*

---

#### Câu 7 (C7): So sánh HNSW và IVFFlat: trade-off recall/build/RAM/incremental. Khi nào dùng loại nào?

**Đáp án mẫu:**

| Tiêu chí | HNSW | IVFFlat |
|---|---|---|
| Recall | Cao (> 95%) | Thấp hơn |
| Build time | Chậm (xây graph đa tầng) | Nhanh (clustering) |
| RAM | Tốn (graph structure, m×ef) | Ít hơn |
| Incremental insert | OK (thêm node vào graph) | Kém (phải rebuild khi data distribution thay đổi nhiều) |

- **Dùng HNSW khi**: production RAG, cần high recall + fast query + insert data mới real-time (m=16–32, ef_construction=64–256).
- **Dùng IVFFlat khi**: corpus rất lớn (> 100M chunks), RAM limited, insert theo batch/nightly rebuild OK (lists ≈ sqrt(N), probes 1–10).

*(PART 5.3: parameters và recommendation — HNSW cho production RAG, IVFFlat cho batch rebuild + RAM limited.)*

---

#### Câu 8 (C8): Tại sao hybrid search thường tốt hơn pure vector? Ví dụ query vector fail, hybrid succeed.

**Đáp án mẫu:**

Vì **BM25 bù được semantic miss của vector search** (exact keyword) và **vector bù được lexical miss của BM25** (paraphrase/ synonym) — RRF combine cả hai.

- **Ví dụ**: Query "SPX-2024-XYZ hủy hợp đồng". Pure vector search: embedding không capture well identifier chính xác (mỗi SKU/code là token hiếm, vector các code gần nhau) → retrieve nhầm chunk có code khác. BM25: match chính xác token "SPX-2024-XYZ" → retrieve đúng chunk. Hybrid (RRF): chunk đúng được điểm cao ở cả 2 danh sách hoặc ít nhất 1 → rank cao.
- Ngược lại: query "cách hủy hợp đồng" vs docs viết "chấm dứt hợp đồng" — BM25 miss (không share keyword), vector match (semantic) → hybrid vẫn recall được.

Số liệu PART 5.4: pure vector recall@5 = 0.80–0.85, hybrid = 0.90–0.95 (+10–15%).

*(3–5 câu: nêu 2 weakness đối ứng, ví dụ code/SKU, dẫn số liệu.)*

---

### C. Câu mở (2 câu, phân tích)

#### Câu 9 (C9): 10M chunks, latency < 100ms, RAM 64GB — chọn DB/index/parameters + trade-off + cost estimate.

**Đáp án mẫu (khung phân tích):**

**1. Vector DB**: 
- **pgvector** với 10M chunks: borderline — 10M × 384 dims × 4 bytes ≈ 15GB vectors + graph HNSW (~1–2×) + data → fits 64GB nhưng query fan-out và maintenance khó hơn. Chọn pgvector nếu team đã rành PostgreSQL và scale chưa vượt.
- **Pinecone/Weaviate/Qdrant (distributed)**: an toàn hơn cho 10M — managed hoặc sharding. Nếu latency < 100ms nghiêm ngặt và không muốn ops → Pinecone. Nếu cần control + open-source → Qdrant/Weaviate self-host.

**2. Index type**: **HNSW** (không phải IVFFlat) vì cần latency < 100ms + incremental insert (RAG corpus thay đổi).

**3. Parameters (HNSW)**:
- m = 32 (RAM 64GB chấp nhận được, recall > 95%)
- ef_construction = 128 (build chậm hơn nhưng recall cao)
- ef_search = 64–128 (tune theo latency: 64 nếu < 100ms, tăng nếu recall thiếu)
- Measure: recall@10 trên golden dataset phải ≥ 0.95 với ef_search đã chọn.

**Trade-off**: RAM 64GB — nếu chọn HNSW m=32, ef=128 thì index memory ≈ 10M × (384×4 + graph overhead ~200–400B) ≈ 15–20GB → còn chỗ cho OS + PostgreSQL. Nếu corpus tăng 3x → phải xem lại (sharding hoặc managed).

**Cost estimate**:
- pgvector self-host: ~$0 (chỉ cloud VM —2–4 vCPU, 64GB RAM ≈ $100–300/tháng AWS/GCP)
- Pinecone: ~$70/tháng (10M vectors standard) + query overage
- Embedding re-index 10M × 512 tokens: text-embedding-3-small ≈ $100 one-time.

*(Rubric: chọn đúng HNSW cho latency + incremental; nêu được m/ef_construction/ef_search và hướng tune; estimate RAM 15–20GB fit 64GB; ít nhất 1 trade-off rõ + cost order-of-magnitude.)*

---

#### Câu 10 (C10): recall@5 0.85 → 0.70 sau 3 tháng — điều tra + xử lý theo thứ tự, metric trước/sau.

**Đáp án mẫu (thứ tự điều tra — PART 8 failures):**

1. **Kiểm tra ingestion freshness trước (Failure 2)**: query `SELECT max(indexed_at) FROM chunks` — nếu newest chunk > 7–30 days → ingestion pipeline fail. Fix: health check + alert. Metric: newest_chunk_age trước 90 days → sau < 2 days; recall@5: đo lại sau khi reindex → nếu stale là root cause, recall hồi phục.
2. **Kiểm tra embedding drift (Failure 4)**: corpus thay đổi nhưng model cũ? So sánh version embedding hiện tại với lúc build golden dataset. Fix: re-embed toàn bộ với model mới (hoặc model version pin). Metric: recall@5 re-measure trên cùng golden dataset.
3. **Kiểm tra chunk boundary / corpus change (Failure 3)**: docs mới thêm có format khác (PDF table, code) bị chunk sai? Audit 20 sample chunks mới. Fix: semantic chunking cho format mới. Metric: recall@5 theo cohort docs cũ vs mới.
4. **Kiểm tra golden dataset drift**: query distribution thay đổi (user hỏi kiểu mới)? So sánh query log 3 tháng gần với golden dataset. Fix: expand golden dataset. Metric: recall@5 trên subset query mới.
5. **Không tune prompt/model vội** — retrieval là upstream; fix ingestion/index trước.

**Metric trước/sau mỗi step**: recall@5, newest_chunk_age, % chunks re-indexed, query log coverage.

*(Rubric: điều tra theo thứ tự freshness → embedding → chunking → dataset; mỗi bước có metric; không nhảy vào generation.)*

---

### D. Câu tình huống (1 câu, tính điểm tổng hợp)

#### Câu 11 (C11): Legal RAG — trả lời "30 days notice" nhưng contract thật yêu cầu 60 days. Root cause + plan fix + metric.

**Đáp án mẫu:**

**Phân tích root cause (xác suất cao → thấp):**

1. **Chunk boundary (xác suất cao nhất)**: Contract SPX-2024-XYZ có thể có nhiều điều khoản "notice period" (30 days cho termination vì convenience, 60 days cho termination for cause). Fixed-size chunking cắt giữa → retrieve nhầm chunk chứa "30 days" (điều khoản khác) và mất clause "60 days" ở chunk khác. LLM tổng hợp sai.
2. **Retrieval sai (hybrid/semantic miss)**: query "termination clause in SPX-2024-XYZ" — BM25 match được contract ID nhưng ranking trả clause 30 days lên trên do tf cao hơn; vector không phân biệt được 2 clause trong cùng contract.
3. **Embedding/chunk metadata**: chunk không có metadata `contract_id` + `clause_type` → không filter được theo contract cụ thể → cross-contract contamination (clause của contract khác lọt vào context).
4. **Generation (xác suất thấp nhất)**: LLM đọc đúng 60 days nhưng paraphrase sai — hiếm, và nếu có thì guardrail citation sẽ bắt.

**Plan fix theo thứ tự có metric:**

1. **Audit retrieval (1 ngày)**: trace top-5 chunks cho query test — paste chunk content. Xác định có phải nhầm clause không. Metric: % query trả đúng contract + clause trước 40% → mục tiêu > 90%.
2. **Fix chunking + metadata (2 ngày)**: parent-child chunking (retrieve small, generate với parent context) + metadata filter `contract_id = 'SPX-2024-XYZ'` bắt buộc. Re-index contracts. Metric: recall@5 cho clause-level golden set0.55 → 0.85.
3. **Fix retrieval (1 ngày)**: hybrid search + rerank với cross-encoder; thêm filter contract_id trước vector search. Metric: MRR cho clause retrieval0.4 → 0.75.
4. **Guardrail generation (1 ngày)**: citation bắt buộc — answer phải trích clause text; nếu không match pattern "days notice" trong context → refuse. Metric: hallucination rate trên adversarial set 30% → < 5%.
5. **Golden dataset legal (ongoing)**: 50 contracts × 5 clause queries, human annotate. CI gate trước khi ship.

**Chống tái phát**: eval dataset + ingestion health check + metadata filter = bắt buộc trong template RAG mới.

*(Rubric: identify chunk boundary/cross-contamination là root cause chính; fix có thứ tự (audit → chunk+metadata → retrieval → guardrail); mỗi fix có metric; mention golden dataset + CI.)*

---

## PHẦN 2: RUBRIC LABS

### Lab 1 — RAG Pipeline với pgvector + Hybrid Search (60–90 phút)

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| Corpus ≥ 100 pages / ≥ 1000 chunks | 2 | Có chạy thật, in được số chunk |
| Benchmark 3 strategy × 2 retrieval (bảng 6 rows) | 3 | Đủ recall@5, MRR, nDCG cho 6 configs |
| Semantic + hybrid recall@5 ≥ 0.85 | 3 | Số đo thật, không ước lượng |
| Plot recall@5 6 configs | 1 | Chart đọc được (matplotlib/plotter) |
| Paragraph giải thích bằng số liệu | 1 | Trích số, không "có vẻ tốt hơn" |

**Pass ≥ 7/10.** Hint: nếu thiếu pgvector → FAISS acceptable nhưng mất điểm hybrid (trừ 2 điểm, ghi rõ).

**Thời gian ước tính:** setup Docker+pgvector 15' · ingest+eval 30' · visualize+writeup 15' · tune unexpected 15–30'.

---

### Lab 2 — Evaluation Framework với Golden Dataset (45–60 phút)

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| Golden dataset ≥ 100 query + ground truth | 3 | Cover ≥ 3 loại eval type |
| Bảng metrics (precision, recall, F1, faithfulness, relevance) | 2 | Đủ 5 metrics, có trung bình |
| Histogram faithfulness (0–5) | 1 | Chart phân bố |
| Scatter relevance vs faithfulness | 1 | Mỗi điểm = 1 query |
| Paragraph correlation dựa trên scatter | 2 | Đọc được trend từ chart |
| Regression gate demo (baseline vs current) | 1 | Pass 93%, fail 85% |

**Pass ≥ 8/10.** Hint: không có LLM API → heuristic mock accepted nhưng ghi rõ limitation.

**Thời gian ước tính:** tạo dataset 20' · implement eval 20' · visualize 10' · regression demo 10'.

---

## PHẦN 3: TỔNG THỜI GIAN

| Phần | Ước tính |
|---|---|
| Đọc bài + objectives + problem | 10–15' |
| PART 3 code walkthrough (2 scripts) | 20–25' |
| PART 4–5 theory + diagrams | 15–20' |
| PART 7–9 engineering + trade-offs | 10–15' |
| Lab 1 | 60–90' |
| Lab 2 | 45–60' |
| PART 11 case study + PART 12 assessment | 20–30' |
| **Tổng** | **3–4 giờ** (bài 90–120' reading + labs mở rộng) |

**Assessment tự chấm:** 5 MCQ × 2đ + 3 short × 5đ + 2 essay × 10đ + 1 case × 15đ = 50đ. Pass ≥ 35đ. Đáp án trên để self-check — KHÔNG ghi trong HTML.
