# Answer Key – Lesson 80: AI-assisted Development Workflow — Copilot/Cursor Patterns, AI Code Review, Prompt Engineering cho Dev

**Stage 07 | Module: Innovation | Lesson 80**
**Nguồn:** `lessons/stage-07/lesson_80.html`
**Ngày tạo:** 2026-12-30
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + gợi ý/rubric PART 10 (2 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Trong agentic coding loop, tại sao phase VERIFY phải chạy sau IMPLEMENT và trước CHECKPOINT, không được nhảy cóc?

**Đáp án: B) Vì verify (test/lint/typecheck với exit code thật) là oracle độc lập chứng minh code đúng, human checkpoint chỉ có ý nghĩa khi prior phases đã pass**

**Giải thích:**
- PART 4 nguyên tắc 3: "Verify phải là oracle độc lập, không phải self-assessment. AI nói 'đã xong' ≠ code đúng. Test command với exit code thật là oracle duy nhất không bias."
- PART 5.1: "Verify: execSync(testCommand) thật + type-check + lint. Exit code != 0 → loop lại implement... AI không được tự chốt pass."
- Checkpoint chỉ approve trên *bằng chứng* (evidence) — nếu verify chưa chạy, không có evidence → checkpoint = approve trên niềm tin = theater.
- A sai: AI "suy nghĩ thêm" không phải mục đích verify. C sai: verify chạy trước để human review *có căn cứ*, không phải tiết kiệm thời gian. D sai: verify không liên quan token.

---

#### Câu 2 (C2): Khi nào comment của AI code review NÊN được tin cao nhất?

**Đáp án: C) Race condition: `if (!exists) create()` không atomic, evidence: 2 request song song có thể tạo 2 record**

**Giải thích:**
- PART 5.3 "Nên tin": "Race condition — check-then-act không atomic, missing await, TOCTOU — pattern đã thấy hàng triệu lần." + "Mỗi finding MUST cite evidence (code snippet or test name)."
- C có *evidence cụ thể* (2 request song song) + thuộc category CONCURRENCY (rubric 5 categories).
- A sai: thẩm mỹ cá nhân (nên nghi — category "thẩm mỹ cá nhân"). B sai: comment chung chung (nên nghi). D sai: "thêm comments" boilerplate (cấm trong rubric Do NOT comment on).

---

#### Câu 3 (C3): "Human-in-the-loop theater" có triệu chứng nào dưới đây?

**Đáp án: A) Review time p50 = 18 giây cho PR 620 dòng, 100% approve**

**Giải thích:**
- PART 5.5 bảng: "Review < 30s cho PR > 200 dòng" + "100% approve, 0 reject" = theater.
- PART 11 case study: "Review time p50 = 18 giây" → "Rubber-stamp theater."
- B sai: reject 14% với lý do = checkpoint *thật* (PART 11: "Reject rate tăng là tín hiệu tốt"). C sai: đòi evidence = friction có chủ đích (anti-theater). D sai: dashboard metric = chống theater.

---

#### Câu 4 (C4): Test-first với AI chống lại vòng luận quẩn nào?

**Đáp án: A) AI viết code, AI viết test cho code đó, test pass vì test mô tả code chứ không mô tả intent → bug ẩn ship**

**Giải thích:**
- PART 5.4: "Vòng luận quẩn cần tránh: AI viết code → AI viết test cho code đó → test pass (vì test mô tả code, không mô tả intent)."
- PART 4 nguyên tắc: "Test = spec executable" — test-first: human viết test từ acceptance *trước* khi AI thấy code.
- Diagram 3 (PART 6) vẽ rõ BAD path: AI viết code → AI viết test → pass → ship bug ẩn.
- B/C/D không phải vòng luận quẩn — chỉ là so sánh speed/coverage.

---

#### Câu 5 (C5): Anti-pattern "AI-generated cruft" bao gồm các loại nào?

**Đáp án: A) Dead code, hallucinated API, tutorial artifact, overengineering**

**Giải thích:**
- PART 5.7 anti-pattern 2: "AI-generated cruft: Dead code, hallucinated API, tutorial artifact, overengineering."
- Code 2 template 3 (cruft-check) list đúng 5 flags: DEAD_CODE, HALLUCINATED_API, OVERENGINEERING, COPY_PASTE_ARTIFACT, INCONSISTENT_STYLE.
- B sai: code dài không phải cruft (cruft = *unnatural* complexity). C sai: Vitest vs Jest = style preference. D sai: naming = thẩm mỹ, có linter/convention.

---

### B. Câu ngắn (3 câu, trả lời 3–5 câu)

#### Câu 6: Tại sao context engineering leverage hơn "prompt chi tiết mỗi lần"? 3 layer cho repo payments + trade-off.

**Gợi ý đáp án (không phải đáp án duy nhất):**

- **Leverage:** Prompt chi tiết = *per-session* — mỗi engineer tự viết, mỗi lần lặp lại, dễ drift. Context file = *per-repo* — viết 1 lần, mọi session/engineer đọc, version control được, review được như code. Lint rules = *mechanical enforcement* — 0 token, chặn slop *trước khi* model sinh ra (rẻ hơn 1000 comment review).
- **3 layer payments:** (1) Global `CLAUDE.md`: "money = cents integer, không float", "không hardcoded secret", "luôn chạy test:payment". (2) Module `payments/AGENTS.md`: webhook retry pattern, idempotency key, Stripe event types. (3) Task: PR description + diff + test liên quan. (Bonus layer 4: ESLint `no-console`, `no-unused-vars`.)
- **Trade-off:** Ngắn = ít token, ít lost-in-the-middle nhưng dễ hallucinate convention. Dài = đủ info nhưng tốn token, model quên middle. Quy tắc: global < 1 page, module < ½ page, task-focused khi prompt.

#### Câu 7: AI review bot adoption 0% — 3 lý do + fix.

**Gợi ý đáp án:**

1. **Rubric quá rộng / chung chung:** Findings như "consider refactoring" không actionable → ignore. **Fix:** bounded rubric (5 categories), cấm comment style đã có linter, max 10 findings prioritized (Code 2 template 1).
2. **Không evidence:** AI comment không cite code snippet/test → human không verify được → ignore. **Fix:** bắt buộc evidence per finding, "No evidence = delete finding".
3. **Không ownership:** AI comment *thay* human review, human vẫn approve blind → AI comment = noise. **Fix:** AI = *thêm* lớp, human owner verdict; dashboard AI_comment_adoption; mỗi finding phải có verdict (resolve/dismiss + lý do).

#### Câu 8: AI self-test vs test-first — vòng luận quẩn + khi nào AI được viết test.

**Gợi ý đáp án:**

- **Vòng luận quẩn:** AI viết code → AI viết test *mô tả code đó* → test pass vì khớp implementation, không khớp *intent* → bug ẩn ship. Test là *mirror* của code, không phải *spec*.
- **Test-first chống:** Human viết test từ acceptance criteria *trước* khi AI thấy code → test = executable spec, AI implement để pass test thật → oracle độc lập.
- **Khi nào AI viết test được:** (1) Test *từ* acceptance đã human-approved (AI convert criteria → test code). (2) Mở rộng coverage từ test cũ (AI thêm edge case, human review diff test). *Không bao giờ:* AI tự chốt "đủ test rồi".

---

### C. Câu mở (2 câu phân tích)

#### Câu 9: Fintech AI-first, PR 620 lines, review 18s, 100% approve, bug 0.22/PR — audit + plan squad + metrics.

**Gợi ý đáp án (framework):**

- **Audit 3 ngày:** (1) Đo baseline: PR size p50, review time p50, reject rate, escape rate, acceptance coverage %, AI comment adoption. (2) Root cause: 70% PR không acceptance → verify không có gì check; verify chỉ `npm test` (không typecheck/security); không có CLAUDE.md → 12 người 12 style; AI review bot 0% adoption.
- **Plan theo squad (không mandate top-down):**
  - *Tuần 1–2 Pilot (payments):* CLAUDE.md 1 trang + acceptance generator bắt buộc trong PR template + checkpoint policy (payment PR = đọc toàn bộ diff, approve có lý do) + verify mở rộng (typecheck + gitleaks + integration test sandbox).
  - *Tuần 3–4 Mở rộng:* Template repo (CLAUDE.md + ESLint + PR template) + anti-cruft sampling 20% PR/sprint + metric dashboard.
  - *Tuần 5–8 Retrospective + waves:* Mỗi squad retrospective 1 giờ, update guideline.
- **Metrics chứng minh sau 2 tháng:** reject rate 2% → 14% (checkpoint thật), escape rate 0.22 → 0.08/PR, time-to-PR p50 14h → 5h, AI comment adoption 0% → 71%, review time p50 18s → 2–5 phút (đọc thật).

#### Câu 10: 3 task types (CRUD, payment webhook, refactor legacy) — workflow khác nhau.

**Gợi ý đáp án:**

| | (a) CRUD internal | (b) Payment webhook | (c) Refactor legacy 10k |
|--|-------------------|---------------------|-------------------------|
| **Acceptance** | 3–5 criteria đơn giản (status codes, fields) | 5–6 criteria + idempotency + race + money format cents | Characterization tests trước, behavior-preserving criteria |
| **Verify depth** | Unit test + lint + typecheck | + Integration test sandbox + security scan + concurrency test | + Full regression suite + benchmark trước/sau |
| **Checkpoint friction** | Lightweight (1 lý do approve) | Full diff đọc + approve có lý do (payment = human owner) | Full diff + 2 reviewers (blast radius lớn) |
| **AI review policy** | AI review trước, human verify | AI review *thêm*, human owner verdict | AI review + human deep-dive (domain legacy) |
| **Tại sao khác** | Risk thấp, velocity quan trọng | Risk cao, correctness > speed | Knowledge trong head, AI không có context legacy |

*1 workflow cho cả 3 = sai:* CRUD friction cao = waste velocity; payment friction thấp = ship bug; refactor không characterization test = AI "refactor" đổi behavior âm thầm.

---

### D. Câu tình huống (1 câu — tính điểm tổng hợp)

#### Câu 11: PR #482 — hardcoded secret, dead code, swallowed exception, CI xanh, approve 12s, production leak + silent error.

**Gợi ý đáp án (phân tích theo lớp):**

1. **Context layer:** Không có CLAUDE.md với "no hardcoded secrets" + "luông use env vars" → AI copy-paste tutorial pattern. Không có lint rule `no-magic-strings` / secret scanner → slop đi qua.
2. **Verify layer:** CI chỉ `npm test` — test không cover edge case (10MB upload), không có gitleaks pre-commit, không typecheck cho unused function (`validateSize` never called → `no-unused-vars` bắt được nếu bật).
3. **Checkpoint layer:** Approve 12 giây cho 800 dòng = theater. Không đọc diff, không thấy secret/dead code/swallowed catch. Không có review_time metric → không flag.
4. **Anti-cruft layer:** Không có cruft-check prompt (Code 2 template 3) → dead code + tutorial artifact tích lũy. Không có quarterly cleanup.

**Viết lại quy trình sprint sau:**
- Pre-commit: `gitleaks` + ESLint `no-unused-vars` + `no-empty` (chặn `catch {}`).
- PR template: acceptance criteria 3–6 measurable + test plan.
- Verify: `npm test` + `typecheck` + `lint` + security scan + integration test với edge case (10MB file).
- Checkpoint: payment/auth/user upload = đọc toàn bộ diff, approve có lý do ≥ 1 dòng; dashboard review_time flag < 30s.
- Anti-cruft: sampling 20% PR/sprint chạy cruft-check prompt.

**3 metric đo được:** (1) review_time p50 (target 2–5 phút, không < 30s), (2) escape_rate (bug/PR post-ship, target < 0.05), (3) secret/dead-code incidents (target 0, đo bằng gitleaks + no-unused-vars warnings/PR).

---

## PHẦN 2: RUBRIC LABS

### Lab 1 — Workflow Script với Checkpoint (45–60 phút)

**Rubric (100 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| 3 scenarios chạy đúng | 25 | Shipped / failed+loop / reject — output khớp expected, state JSON đủ |
| Verify thật (execSync) | 25 | Thay mock bằng test command thật, exit code 0/1 ảnh hưởng outcome |
| Security scan phase | 20 | Phase SECURITY_SCAN giữa verify+checkpoint, secret pattern → BLOCKED |
| Metrics (loop count + timing) | 20 | Summary JSON: total_loops, plan_ms, implement_ms, verify_ms, checkpoint_ms |
| Code quality | 10 | TypeScript types đầy đủ, error handling, đọc được |

**Acceptance criteria (từ HTML):**
- [ ] 3 scenarios chạy đúng, state JSON lưu đủ phases + outcome.
- [ ] Verify thật chạy test command, exit code 0/1 ảnh hưởng outcome.
- [ ] Secret pattern trong impl → checkpoint BLOCKED, không SHIPPED.
- [ ] Summary in ra: total_loops, plan_ms, implement_ms, verify_ms, checkpoint_ms.

**Thời gian:** 45–60 phút.

---

### Lab 2 — Prompt Template Library + Anti-Cruft Review (45–60 phút)

**Rubric (100 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| 3 templates chạy, JSON parse | 25 | Review + acceptance + cruft-check, output đúng schema |
| Diff mẫu ≥ 3 findings, phân loại | 25 | Tin/không tin + lý do (5 categories tin, 4 categories nghi) |
| Bảng so sánh AI vs human | 25 | Overlap, unique findings each side |
| 1 insight cụ thể | 15 | "AI miss X vì Y" hoặc "AI bắt Z mà tôi miss vì W" |
| Evidence discipline | 10 | Mỗi finding cite code snippet, không invent |

**Acceptance criteria (từ HTML):**
- [ ] 3 template chạy, output JSON parse được.
- [ ] Diff mẫu có ≥ 3 findings, phân loại tin/không tin có lý do.
- [ ] Bảng so sánh AI vs human review (overlap, unique findings each side).
- [ ] 1 insight cụ thể: "AI miss X vì Y" hoặc "AI bắt Z mà tôi miss vì W".

**Thời gian:** 45–60 phút.

---

## PHẦN 3: TỔNG THỜI GIAN

| Phần | Thời gian |
|------|-----------|
| Đọc bài + PART 1–9 | 40–50 phút |
| Chạy Code 1 + Code 2 (PART 3) | 15–20 phút |
| Lab 1 | 45–60 phút |
| Lab 2 | 45–60 phút |
| Assessment PART 12 (tự chấm) | 30–40 phút |
| **Tổng** | **~3–4 giờ** |

---

## PHẦN 4: LƯU Ý CHO NGƯỜI CHẤM

1. **Assessment không có đáp án trong HTML** — đáp án ở đây chỉ cho người chấm/self-check.
2. **Câu ngắn/mở (6–11)** chấp nhận nhiều cách diễn đạt, chấm theo *đúng nguyên tắc* (oracle độc independent, evidence bắt buộc, metric chứng minh) không theo từ khóa.
3. **Labs chấm theo acceptance criteria** trong HTML — số cụ thể (loop count, timing) thay đổi theo máy, chấm theo *đạt/không đạt* criteria không theo giá trị tuyệt đối.
4. **Không sửa file HTML** — answer key chỉ để chấm.
