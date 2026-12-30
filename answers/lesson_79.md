# Answer Key – Lesson 79: LLM Evals & Cost Engineering — Eval Frameworks, Token Cost, Latency Budget

**Stage 07 | Module: AI Engineering | Lesson 79**
**Nguồn:** `lessons/stage-07/lesson_79.html`
**Ngày tạo:** 2026-12-30
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (2 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Eval type nào phù hợp nhất cho structured data extraction (extract invoice number)?

**Đáp án: A) Exact match**

**Giải thích:**
- PART 5.1: "Exact match: So sánh text đã normalize... Khi nào dùng: structured data extraction (ví dụ: extract invoice number 'INV-2024-001'), classification (label phải chính xác)."
- PART 3 Code 1: `exact_match_eval` normalize (lowercase, remove punctuation) rồi so sánh equality — phù hợp vì output là 1 chuỗi duy nhất phải đúng 100%.
- PART 12 Câu 6 (mẫu): task phù hợp với exact match = extract invoice number.
- B sai: semantic match chấp nhận paraphrase — invoice number paraphrase = sai (INV-2024-001 không thể "gần đúng"). C sai: LLM-as-judge tốn tiền, không deterministic, overkill cho string equality. D sai: human evaluation chậm, không scale cho CI.

---

#### Câu 2 (C2): Token cost được tính từ những biến nào?

**Đáp án: C) Input tokens, output tokens, cache hit rate, model choice**

**Giải thích:**
- PART 4 Nguyên tắc 2: "Cost = f(input tokens, output tokens, cache hit rate, model choice)... phụ thuộc vào 4 biến."
- PART 3 Code 2: `CostCalculator.calculateCost` tính `uncachedInput × inputPer1K + cachedInput × cachedInputPer1K + output × outputPer1K` — và giá per-1K khác nhau tùy model (`PRICING[modelName]`).
- PART 5.2: công thức `Cost = (uncachedInput × inputPrice + cachedInput × cachedPrice + output × outputPrice) / 1000`.
- A, B, D sai: mỗi biến đơn lẻ đều không đủ — thiếu biến nào cũng tính sai cost (đó là lý do "1 con số cố định" sai).

---

#### Câu 3 (C3): TTFT là gì và tại sao nó quan trọng?

**Đáp án: B) Thời gian từ request đến token đầu tiên — quan trọng vì đây là perceived latency**

**Giải thích:**
- PART 4 Nguyên tắc 3: "TTFT (time to first token) — user perceived latency."
- PART 5.3 component 3: "TTFT (Time to First Token): thời gian từ request đến token đầu tiên — user perceived latency."
- Flashcard Q4: "user judge speed bằng token đầu tiên, không phải toàn bộ answer."
- PART 11 Fix 4: đo TTFT 4.5s → bottleneck, streaming giảm perceived latency.
- A sai: total latency = TTFT + generation, nhưng user judge bằng TTFT. C sai: retrieval là stage riêng. D sai: prompt build ~50–100ms, không phải perceived latency chính.

---

#### Câu 4 (C4): Prompt caching giảm cost bằng cách nào?

**Đáp án: B) Giảm input tokens tính full price (thay vào đó tính cached price rẻ hơn)**

**Giải thích:**
- PART 5.2: "Prompt caching: system prompt + few-shot examples được cache → giảm input cost 50-90%."
- PART 3 Code 2: `compareWithCaching` — cached tokens tính `cachedInputPer1K` (rẻ hơn `inputPer1K`); GPT-4o cached = $0.00125 vs full = $0.0025 (50%).
- PART 6 Diagram 2: Cache Hit? → Yes (Cached Price) / No (Full Price) → Total Cost.
- A sai: caching không đụng output tokens. C sai: model choice là biến khác (pattern 3). D sai: số requests không đổi — chỉ giá per token đổi.

---

#### Câu 5 (C5): Khi nào nên dùng fine-tune thay vì RAG?

**Đáp án: B) Data > 10000 examples + custom behavior cần customize + data ổn định**

**Giải thích:**
- PART 5.5 bảng: Fine-tune cần "10000+ labeled examples", customization "High", maintenance "High" (retrain khi data thay đổi).
- PART 4 Nguyên tắc 4: "Data > 10000 examples + custom behavior → fine-tune (nhưng cần retrain pipeline)."
- PART 5.5 recommendation: "Fine-tune: custom behavior (tone, format), data ổn định, cần low latency (không muốn retrieval overhead)."
- A sai: data < 100 → prompt-only. C sai: "luôn luôn" sai — fine-tune đắt và maintenance cao, không phải default. D sai: fine-tune có chỗ đứng (custom behavior + low latency).

---

### B. Câu ngắn (3 câu, trả lời 3–5 câu mỗi câu)

#### Câu 6 (C6): Khác biệt 3 eval types + ví dụ task mỗi loại.

**Đáp án mẫu:**

1. **Exact match**: so sánh string đã normalize (lowercase, bỏ punctuation) — deterministic, fast, không cần LLM. **Nhược**: paraphrase = fail. **Ví dụ**: extract invoice number "INV-2024-001", classification label "spam"/"ham".
2. **Semantic match**: similarity metric (Jaccard/embedding/BLEU/ROUGE) với threshold — paraphrase được chấp nhận. **Nhược**: cần tune threshold, có false positive. **Ví dụ**: summarization (answer tóm tắt cùng ý), QA ("Paris" vs "Paris is the capital").
3. **LLM-as-judge**: LLM chấm điểm multi-dimension (faithfulness, relevance, coherence). **Nhược**: tốn tiền, không deterministic. **Ví dụ**: customer support chatbot — cần vừa faithful với context, vừa relevant với query, vừa đúng tone.

**Recommendation**: mixed eval — exact cho structured, semantic cho free-form, judge cho complex.

*(3–5 câu: 1 câu/loại + ví dụ + 1 câu recommendation.)*

---

#### Câu 7 (C7): Tính cost 1 request (1500 input 80% cached, 300 output, GPT-4o) + savings cache 80% → 95%.

**Đáp án mẫu (tính toán):**

Giá GPT-4o: input $0.0025/1K, cached $0.00125/1K, output $0.01/1K.

**Cache 80%:**
- cached = 1500 × 0.8 = 1200 tokens; uncached = 300 tokens
- input cost = 300/1000 × 0.0025 = $0.00075
- cached cost = 1200/1000 × 0.00125 = $0.0015
- output cost = 300/1000 × 0.01 = $0.003
- **Tổng = $0.00525/request** (khớp Code 2 expected output)

**Cache 95%:**
- cached = 1425; uncached = 75
- input cost = 75/1000 × 0.0025 = $0.0001875
- cached cost = 1425/1000 × 0.00125 = $0.00178125
- output cost = $0.003 (không đổi)
- **Tổng = $0.00496875/request**

**Savings** = 0.00525 − 0.00496875 = **$0.00028125/request (~5.4%)**.

Ở30K requests/tháng: $157.50 → $149.06, tiết kiệm ~$8.44/tháng. (Lesson: cache 80→95% thêm ~5%; phần lớn savings đã có ở 80% — output $0.003 vẫn chiếm 57–60% cost → giảm output length mới là đòn bẩy lớn hơn.)

*(5 câu: setup giá → tính 80% → tính 95% → savings → insight output dominance.)*

---

#### Câu 8 (C8): Latency budget 2000ms vs actual (retrieval 350, ttft 800, gen 900) — phân tích bottleneck + fix.

**Đáp án mẫu:**

**Đối chiếu budget:**
| Stage | Budget | Actual | Vượt? |
|---|---|---|---|
| retrieval | 300ms | 350ms | +50ms |
| promptBuild | 100ms | (không nêu) | — |
| ttft | 600ms | 800ms | **+200ms** |
| generation | 1000ms | 900ms | −100ms (under) |

**Bottleneck chính: TTFT** (+200ms vượt budget, vượt nhiều nhất; retrieval +50ms là phụ).

**Recommend fix theo PART 5.3 + Code 2 `getRecommendation`:**
1. **TTFT**: streaming response (perceived latency cải thiện ngay); giảm input tokens (cache system prompt → input 1500 → 300); chọn model nhanh hơn cho simple queries (GPT-4o-mini/Haiku — TTFT thường thấp hơn); giảm few-shot examples.
2. **Retrieval (+50ms)**: giảm top-k (20 → 10), cache frequent queries, dùng hybrid đã tune (HNSW ef_search thấp hơn nếu recall vẫn OK).
3. **Generation under budget**: giữ nguyên hoặc có thể tăng output nếu cần detail (không phải bottleneck).

**Metric verify sau fix**: TTFT p50/p99 trước800ms → target < 600ms; total p99 < 2000ms.

*(5 câu: bảng đối chiếu → identify TTFT → 2–3 fix → metric.)*

---

### C. Câu mở (2 câu, phân tích)

#### Câu 9 (C9): Feature summarize email 100K users — chọn model/cache/output limit + trade-off + cost/tháng.

**Đáp án mẫu (khung phân tích):**

**Requirement**: input 2000 tokens, output 200 tokens, 100K requests/day = 3M requests/tháng. Summarize = task trung bình — cần faithful nhưng không cần reasoning sâu.

**1. Model choice**: **GPT-4o-mini** (hoặc Claude 3.5 Haiku) — summarize không cần GPT-4o; mini rẻ hơn ~17x. Trade-off: quality summary có thể kém hơn GPT-4o một chút → verify bằng eval dataset (semantic match / LLM-as-judge faithfulness ≥ threshold trước khi commit).

**2. Prompt caching**: **Có** — system prompt + summarization instructions ổn định giữa requests (> 1024 tokens nếu đủ few-shot) → cache hit 70–90% → input cost giảm 50–90%. Trade-off: nếu system prompt thay đổi hàng ngày → cache miss, cần pin prompt version.

**3. Output length limit**: **Có** — "Summarize in ≤ 150 words" → output 200 → ~150 tokens; verify eval không drop. Trade-off: quá ngắn mất detail — tune threshold trên golden dataset.

**Cost/tháng estimate (GPT-4o-mini, cache 80%, output 150):**
- Giá mini: input $0.00015/1K, cached $0.000075/1K, output $0.0006/1K
- uncached 400 × 0.00015/1000 = $0.00006; cached 1600 × 0.000075/1000 = $0.00012; output 150 × 0.0006/1000 = $0.00009
- ≈ $0.00027/request × 3M = **~$810/tháng**
- So sánh không cache + output 200 + GPT-4o: ≈ (2000×0.0025 + 200×0.01)/1000 = $0.007/request × 3M = **$21,000/tháng** → savings ~96%.

**Decision sequence**: eval baseline với mini trước (semantic/faithfulness) → ship nếu pass gate → bật caching → set output limit → monitor cost/day + eval hàng tuần.

*(Rubric: chọn mini/haiku + caching + output limit; mỗi lựa chọn có trade-off + eval gate; cost estimate order-of-magnitude đúng so với GPT-4o baseline; mention regression gate.)*

---

#### Câu 10 (C10): Extract invoice accuracy 95% → 70% sau prompt update — điều tra + fix + chống regression.

**Đáp án mẫu (thứ tự):**

1. **Đo lại trên golden dataset trước** (không đoán): chạy eval hiện tại — confirm 70% (hay chỉ 1 vài case fail). Metric: pass_rate trước 0.95 → sau 0.70.
2. **Diff prompt/output format cũ vs mới**: extract invoice thường đổi output format (thêm JSON keys, đổi label) → exact match fail dù nội dung đúng. Kiểm tra 10 failures: nếu "INV-2024-001" vs `{"invoice": "INV-2024-001"}` → root cause = format mismatch, KHÔNG phải model kém. Fix: normalize parser hoặc cập nhật expected_output cho format mới. Metric: fail do format 70% → 0% sau parser fix.
3. **Nếu fail là content sai thật**: rollback prompt (git revert), bisect từng thay đổi trong prompt. Metric: accuracy về 95% sau rollback.
4. **Trace edge cases**: có thêm few-shot mới không? Có đổi model không? So sánh từng biến. Metric: accuracy theo từng biến prompt.
5. **Chống regression lần nữa**:
   - CI gate bắt buộc: `regression_gate(baseline={pass_rate:0.95}, current)` — drop > 5% → block merge (PART 3).
   - Golden dataset ≥ 50–100 cases cover format variants, version-controlled.
   - Prompt changes = PR với eval report đính kèm.
   - Baseline update chỉ sau khi ship intentional (kèm sign-off).

**Metric tổng**: accuracy hàng tuần trên CI; alert nếu drop > 5%.

*(Rubric: đo lại trước → diff format (thường gặp) → rollback/bisect nếu content sai → CI gate + golden dataset chống tái diễn; mỗi step có metric.)*

---

### D. Câu tình huống (1 câu, tính điểm tổng hợp)

#### Câu 11 (C11): 3 feature LLM (10K/50K/100K req per day), bill $50K — plan giảm 50% cost không giảm quality.

**Đáp án mẫu:**

**Phân tích cost trước (giả sử average cost/request ~ $0.01 → 160K req/day × 30 × $0.01 ≈ $48K ≈ $50K):**

**Thứ tự optimize — theo ROI (feature lớn nhất + fix rẻ nhất trước):**

1. **Chatbot (100K/day, ~62% bill) — week 1**:
   - Output length control: "Answer in ≤ 150 words" → output tokens giảm 50–70% (output thường chiếm 50–70% cost). Savings est: ~30–40% bill chatbot ≈ **$9–12K/tháng**.
   - Prompt caching system prompt + few-shot (stable): input cost −50–90% hit portion. Savings est: ~$2–4K/tháng.
   - Metric verify: eval chatbot (faithfulness/relevance LLM-as-judge) trước/sau — pass_rate drop ≤ 2%.
2. **Extract (50K/day, ~31% bill) — week 1–2**:
   - **Model routing**: extract = structured task → GPT-4o-mini (17x rẻ hơn GPT-4o nếu đang dùng 4o). Savings est: nếu 50% traffic chuyển mini → **$7–10K/tháng**.
   - Exact match eval trên golden 100 invoices — accuracy giữ ≥ 95% trước khi switch.
   - Batch API nếu extract không realtime (−50% nếu eligible).
3. **Summarize (10K/day, ~6% bill) — week 2** (ROI thấp nhất — làm cuối):
   - Mini model + output limit như trên. Savings est: ~$1–2K/tháng.

**Tổng ước tính savings**: 60–70% bill → **$30–35K/tháng** — vượt target 50% ($25K) với margin.

**Quality guardrails (bắt buộc)**:
- Golden dataset per feature (≥ 50 cases) + regression gate CI trước mọi prompt/model change.
- A/B 5–7 ngày cho model switch (metric: eval pass_rate + user thumbs-up/down).
- Weekly eval report; alert nếu pass_rate drop > 5%.

**Monitor**: cost/day per feature dashboard (input/output tokens × giá), cache hit rate target ≥ 70%, TTFT unchanged cho realtime features.

**Không làm** (anti-pattern): giảm quality bằng cách cắt context RAG (gây hallucination — Part 78 lesson); tắt eval để "ship nhanh" — sẽ mất savings do regression.

*(Rubric: rank feature theo bill %; chatbot output+cache trước; extract model routing + eval gate; summarize cuối; savings estimate ~$30K+; quality = golden dataset + CI + A/B; mention anti-pattern.)*

---

## PHẦN 2: RUBRIC LABS

### Lab 1 — Eval Framework với pytest + Regression Gate (60–90 phút)

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| Golden dataset ≥ 50 cases + ground truth | 3 | Cover ≥ 3 eval types, có edge cases |
| Eval report (pass_rate, avg_score, by type) | 2 | In được bảng đủ số |
| Regression gate demo: pass 93%, fail 85% | 2 | Output đúng 2 nhánh |
| GitHub Actions YAML | 2 | Chạy pytest + gate step hợp lệ |
| Paragraph: gate > eval đơn thuần | 1 | Nêu được "eval biết hiện tại, gate chặn regression" |

**Pass ≥ 7/10.** Hint: mock generation function OK nếu không có API — ghi rõ limitation.

**Thời gian ước tính:** dataset 20' · implement 25' · pytest + gate demo 15' · CI YAML 10' · writeup 10'.

---

### Lab 2 — Cost Calculator + Latency Budget (TypeScript) (45–60 phút)

| Tiêu chí | Điểm | Mô tả |
|---|---|---|
| Bảng cost 3 scenarios × 4 models (12 rows) | 3 | Số đúng truy được từ formula |
| Latency budget 3 profiles | 2 | fast/balanced/thorough đủ 4 stage |
| GPT-4o-mini vs GPT-4o savings % | 2 | Số đo thật: ≈98%/request ($0.000315 vs $0.00525) |
| Paragraph cost strategy 1 feature | 2 | Chọn feature + cache/output/model + expected savings |

**Pass ≥ 7/10.** Hint: prices 2024 — verify lại trước production; ghi nguồn.

**Thời gian ước tính:** setup TS 5' · implement 25' · scenarios + comparison 15' · writeup 10'.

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

**Lưu ý chéo bài:** Lesson 79 là downstream của Lesson 78 — nếu Part 78 (RAG retrieval) chưa ổn, cost eval Part 79 trên generation sẽ mất meaning. Thứ tự học: 78 → 79 → 80.
