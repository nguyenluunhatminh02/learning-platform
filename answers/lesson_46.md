# Answer Key — Lesson 46: Technology Strategy and Roadmapping

> Nguồn: `lessons/stage-07/lesson_46.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Phân biệt strategy, roadmap và feature list — mỗi khái niệm trả lời câu hỏi gì?**

| Khái niệm | Câu hỏi trả lời | Bản chất |
|---|---|---|
| **Strategy** | "Chúng ta đi hướng nào và KHÔNG đi hướng nào?" | Chuỗi lựa chọn nhất quán (bao gồm cả non-goals) — theo Roger Martin |
| **Roadmap** | "Tại sao cái này trước cái kia, cái gì bị hy sinh, và khi nào?" | Hệ quả hiển thị của strategy thành capacity allocation theo horizon + confidence |
| **Feature list** | "Chúng ta sẽ ship cái gì?" | Danh sách output, không có conservation law, không nói gì về capacity hay trade-off |

**Điểm then chốt:** Strategy là lựa chọn (kèm non-goals), roadmap là hệ quả của lựa chọn đó, feature list chỉ là queue nhận mọi yêu cầu. Lẫn lộn 3 khái niệm này là nguyên nhân gốc của hầu hết thất bại planning.

---

**Câu 2 — Tại sao feature list không có conservation law, và hệ quả của việc đó là gì?**

**Conservation law** = capacity cố định → thêm 1 initiative nghĩa là CẮT 1 initiative khác. Feature list KHÔNG có ràng buộc này vì:
- Mỗi dòng chỉ là "ship X" — không gắn với capacity allocation.
- Không có cơ chế buộc phải chọn: mọi stakeholder đều thêm được, không ai bị yêu cầu bỏ.
- Sắp xếp theo "ngày đến hạn" thay vì cost of delay / strategic alignment.

**Hệ quả:**
1. Danh sách **phình vô hạn** — mọi yêu cầu đều "quan trọng", không có gì bị hy sinh.
2. **Không thể defend** trước leadership: khi bị hỏi "tại sao không ship cả 47 cái?" — không có câu trả lời dựa trên số.
3. **Không phát hiện được conflict** giữa các team — vì không ai nhìn thấy capacity thật.
4. Kết quả thực tế (như case PART 2): 47 initiative → 12 hoàn thành, 20 dở dang, 15 bỏ dở không ai giải thích.

---

**Câu 3 — Giải thích cấu trúc outcome-based: targetMetric, hypothesis, confidence — mỗi trường ngăn chặn loại lỗi nào?**

| Trường | Định nghĩa | Lỗi ngăn chặn |
|---|---|---|
| **targetMetric** | Đo được trước/sau khi ship (vd: "p95 checkout latency từ 800ms → 200ms") | Ngăn "cải thiện mơ hồ" — không đo được = không biết thành công hay thất bại |
| **hypothesis** | Cấu trúc "nếu [X] thì [metric thay đổi] vì [cơ chế Z]" | Ngăn "ship rồi mới nghĩ tại sao" — buộc team viết ra cơ chế tin tưởng trước khi làm |
| **confidence** | validated / probable / speculative — gắn với horizon H1/H2/H3 | Ngăn "roadmap tự lừa" — H1 mà speculative = hứa chắc chắn điều chưa biết |

**Cơ chế hoạt động together:** Khi metric KHÔNG đạt sau khi ship → hypothesis sai → sửa giả thuyết (chứ không sửa lung tung). Khi confidence thấp ở H1 → hàm `horizonConfidenceViolations()` gắn cờ → buộc thu thập evidence trước khi cam kết.

---

**Câu 4 — Tại sao confidence của initiative H1 phải là validated/probable, và hàm `horizonConfidenceViolations` bảo vệ điều gì?**

**Lý do H1 phải validated/probable:**
- H1 = horizon 0–6 tháng = **cam kết** (commitment layer) — team sẽ dành capacity thật để thực hiện.
- Nếu H1 = speculative → roadmap đang hứa chắc chắn điều chưa có evidence → khi thất bại, mất **credibility** với stakeholder (tài sản dài hạn).
- Credibility mất 1 lần → mọi kế hoạch sau đều bị nghi ngờ.

**Hàm `horizonConfidenceViolations` bảo vệ 2 điều:**
1. **H1 speculative → cảnh báo "roadmap tự lừa"**: buộc hạ xuống H2 hoặc thu thập evidence (discovery sprint) trước.
2. **H3 validated → cảnh báo "insight bị bỏ phí"**: nếu đã validated mà vẫn nằm ở H3 = kéo lên H1/H2 để thực thi, đừng để insight cũ nằm chờ.

**Quy tắc tối thiểu:** H1 = validated/probable; H2 = probable/speculative; H3 = speculative được phép. Mức cam kết TỈ LỆ với confidence.

---

**Câu 5 — Capacity "thật" khác capacity "lý thuyết" ở đâu, và sai số 20–30% đó biểu hiện ra sao trên roadmap?**

| | Capacity lý thuyết | Capacity thật |
|---|---|---|
| Công thức | `engineers × weeksPerQuarter` | `engineers × weeks × measuredFactor` (0.7–0.8) |
| Bao gồm | 100% thời gian làm việc | Trừ: on-call rotation, họp chéo, hiring, nghỉ phép, context switching |
| Ví dụ | 8 engineers × 12 tuần = 96 eng-weeks | 8 × 12 × 0.75 = 72 eng-weeks |

**Sai số 20–30% biểu hiện trên roadmap:**
1. **Over-commitment hàng quý**: roadmap lập trên 96 eng-weeks nhưng thực tế chỉ có 72 → 25% initiative bị trượt.
2. **Tech-debt/platform bị cắt đầu tiên**: khi capacity thiếu, dòng "tự do" (không hard-partition) bị chiếm → tech-debt = 0% → incident tăng xoắn ốc.
3. **Tổ chức kết luận sai**: "team kém" thay vì "sai mô hình capacity".
4. **Discovery = 0%**: không có capacity cho đổi mới → H2/H3 chỉ là guesswork được đóng gói đẹp.

**Fix:** `measuredFactor` phải DO TEAM ĐO (không copy 0.75), và `allocation` 4 dòng (feature/tech-debt/platform/discovery) là CAM KẾT, không phải ước mơ.

---

### Phần B — 3 câu phân tích tình huống

**Câu 6 — "CEO in roadmap 12 tháng ra poster treo văn phòng, nói với board đây là cam kết. Quý sau thị trường đổi, cần pivot 3 team. Bạn xử lý thế nào mà không phá niềm tin lẫn không kẹp công ty vào kế hoạch chết?"**

**Phân tích gốc rễ:** CEO đang lẫn lộn **commitment** (H1) với **direction** (H2/H3) — Failure 1 trong PART 8. Poster 12 tháng = roadmap theater + cam kết cứng = anti-pattern.

**Xử lý 4 bước:**

1. **Không phủ nhận công khai** (giữ credibility): "Kế hoạch 12 tháng vẫn đúng tại thời điểm chốt — nhưng evidence mới từ thị trường yêu cầu điều chỉnh. Đây là dấu hiệu roadmap HOẠT ĐỘNG, không phải thất bại."

2. **Phân lớp roadmap công khai**:
   - **Lớp Cam kết (H1)**: giữ nguyên — đã validated, team đã thực thi.
   - **Lớp Ý định (H2/H3)**: điều chỉnh theo evidence mới — đây là GIẢ THUYẾT, không phải lời hứa.
   - Giải thích với board: "mức cam kết tỉ lệ với confidence" — nguyên tắc cơ bản của roadmap sống.

3. **Dùng capacity model làm trọng tài**:
   - Chạy lại `planQuarter()` với initiative mới (pivot 3 team).
   - Chỉ ra rõ: muốn thêm X → phải cắt Y (conservation law).
   - Stakeholder thấy trade-off bằng số, không phải bằng cảm tính.

4. **Ghi decision log công khai**:
   - Lý do pivot: evidence nào thay đổi?
   - Điều kiện đảo ngược (pre-mortem): nếu sau 1 quý pivot không đạt metric → quay lại kế hoạch cũ.
   - Metric theo dõi: commitment accuracy quý này có giảm không?

**Bài học:** Roadmap credibility là tài sản dài hạn. Công khai khi kế hoạch sai + giải thích bằng evidence = giữ niềm tin. Giấu lỗi + bám kế hoạch chết = mất credibility vĩnh viễn.

---

**Câu 7 — "Product lead muốn chuyển 25% capacity tech-debt sang feature cho 1 quý vì deadline ra mắt. Incident 6 tháng trước mất $200K. Phân tích trade-off và đề xuất quyết định có cấu trúc."**

**Phân tích bằng capacity model (PART 5):**

| Dòng | Allocation hiện tại | Nếu chuyển 25% tech-debt → feature | Hệ quả |
|---|---|---|---|
| Feature | 50% | 50% + 25%×25% = 56.25% | Ship nhanh hơn 1 quý |
| Tech-debt | 25% | 25% − 25%×25% = 18.75% | **Dưới ngưỡng 15–25%** → Failure 3 kích hoạt |
| Platform | 15% | 15% | Không đổi |
| Discovery | 10% | 10% | Không đổi |

**Trade-off định lượng:**
- **Lợi ngắn hạn**: ra mắt đúng deadline → doanh thu tăng (cần ước tính bằng $).
- **Rủi ro dài hạn**: tech-debt < 15% → incident rate tăng (historical: $200K/6 tháng = $400K/năm).
- **Break-even**: nếu doanh thu ra mắt > $400K + chi phí incident tăng → có thể chấp nhận; ngược lại → KHÔNG.

**Đề xuất quyết định có cấu trúc (4 nước đi PART 11):**

1. **Hiểu trước khi phản hồi**: "Metric nào requirement này phục vụ? Doanh thu dự kiến bao nhiêu?"
2. **Định giá bằng số**: "Chuyển 25% tech-debt = 18.75% tech-debt — dưới ngưỡng an toàn. Risk = incident tăng $X/năm. Benefit = doanh thu $Y. Anh chọn cắt cái nào?"
3. **Đưa lối thoát (option C)**: thay vì chuyển 25% vĩnh viễn → **mượn tạm 1 quý**, cam kết quý sau bù lại (tech-debt = 31.25% quý sau). Hoặc: chỉ chuyển 10% (vẫn trên ngưỡng 15%).
4. **Ghi decision log**: quyết định + lý do + metric chứng minh đúng/sai sau 2 quý.

**Khuyến nghị:** KHÔNG chuyển 25% (dưới ngưỡng). Nếu bắt buộc → option C (mượn tạm + bù quý sau) + decision log + pre-mortem: nếu incident tăng > 30% → revert ngay.

---

**Câu 8 — "Hai team cùng build feature giống nhau, cả hai đều 'đúng roadmap' của team mình. Bạn trace nguyên nhân cấu trúc từ artifact, và sửa cơ chế nào để không tái diễn?"**

**Trace nguyên nhân cấu trúc:**

1. **Artifact không có dependency view**: mỗi team lập roadmap riêng → không thấy overlap.
2. **`dependencies` không phải field bắt buộc**: Failure 5 trong PART 8 — dependency sống trong Slack thread, không trong artifact.
3. **Không có cross-team planning ritual**: không ai check "team khác có đang làm cái tương tự không?"
4. **Strategy themes không rõ**: nếu có 2–3 themes cấp công ty, feature này rõ ràng thuộc 1 theme → chỉ 1 team làm.

**Sửa cơ chế (theo PART 5 + PART 8):**

1. **`dependencies` là field bắt buộc** trong schema initiative (như code PART 3):
   ```typescript
   interface Initiative {
     // ...
     dependencies: string[];  // BẮT BUỘC, không optional
     crossTeamEdges: TeamEdge[];  // thêm: team nào phụ thuộc team nào
   }
   ```

2. **`findDependencyCycles()` chạy TRƯỚC planning workshop**:
   - Phát hiện cycle + overlap (2 team cùng dependency vào cùng resource).
   - Nếu phát hiện overlap → flag để review trong workshop.

3. **Cross-team dependency phải có owner + date trong artifact**:
   - Không sống trong Slack thread.
   - Mỗi edge = 1 dòng trong artifact: "Team A cần Team B deliver API X trước ngày Y".

4. **Quarterly planning có session "dependency review"**:
   - 30 phút đầu workshop: chiếu dependency map toàn công ty.
   - Staff/Principal điều phối: "Team A và Team B đều làm feature checkout — ai làm, ai dùng?"

5. **Platform team build golden path** (PART 9): nếu feature thuộc platform → platform team làm 1 lần, mọi team dùng. Adoption đo bằng metric, không bằng mệnh lệnh.

**Bài học:** Vấn đề không phải team thiếu giao tiếp — vấn đề là **artifact không buộc phải thấy nhau**. Fix bằng schema + ritual, không bằng "hãy giao tiếp nhiều hơn".

---

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế quarterly planning process cho tổ chức 6 team, 2 timezone, có 1 team đang hiring gấp. Đảm bảo: dependency cross-team không bị bỏ sót, capacity không bị over-commit, và decision log tồn tại sau 12 tháng.**

**Thiết kế 4 pha (90 ngày):**

**Pha 1: Thu thập input (T-21 ngày)**
- Mỗi team lead viết 1 trang RFC theo template (PART 11):
  - Problem (đo bằng số)
  - Proposed initiative (metric + hypothesis + confidence)
  - Dependencies (cross-team edges)
  - Cost & timeline (engineer-weeks)
- Product lead thu thập stakeholder asks → map vào strategy themes (2–3 themes/quý).
- **Output:** 12–18 RFC draft.

**Pha 2: Chốt capacity model (T-14 ngày)**
- Mỗi team đo `measuredFactor` thật (on-call, hiring, nghỉ phép):
  - Team đang hiring → `measuredFactor` thấp hơn (0.6–0.7) vì onboarding cost.
  - 2 timezone → họp overlap chỉ 4–5 giờ/ngày → giảm throughput 10–15%.
- Phân bổ 4 dòng (feature/tech-debt/platform/discovery) — thỏa thuận bằng chữ giữa tech lead + product lead.
- **Output:** capacity model công khai (spreadsheet/code), tổng allocation = 1.0 mỗi team.

**Pha 3: Prioritization + dependency check (T-7 ngày)**
- Chạy `planQuarter()` (code PART 3) trên tất cả RFC:
  - Sort theo WSJF (costOfDelay × strategicAlignment / sizeWeeks).
  - `findDependencyCycles()` → phát hiện cycle + overlap.
  - `horizonConfidenceViolations()` → gắn cờ H1 speculative.
- **Output:** danh sách committed/deferred + utilization theo dòng + cảnh báo.

**Pha 4: Planning workshop (T-0)**
- **Async trước:** mọi reviewer đọc RFC + output code trước họp (không đọc trong họp).
- **Sync (2 giờ, xoay giờ friendly cho 2 timezone):**
  - 30' đầu: dependency review — chiếu map, resolve overlap.
  - 60' giữa: thương lượng scope — 3 option A/B/C cho mỗi yêu cầu thêm.
  - 30' cuối: chốt committed list + decision log.
- **Decision log** (tồn tại 12 tháng+):
  - Lưu ở nơi cố định (Notion/Confluence/Git repo).
  - Mỗi entry: quyết định + lý do + ngày + người quyết định + metric theo dõi.
  - Link từ roadmap artifact → decision log (ai đọc roadmap đều thấy quyết định đằng sau).

**Đảm bảo 3 yêu cầu:**
1. **Dependency không bỏ sót:** `dependencies` bắt buộc + `findDependencyCycles()` chạy tự động + 30' dependency review trong workshop.
2. **Capacity không over-commit:** `planQuarter()` enforce conservation law; deferred list LUÔN tồn tại (nếu rỗng = tăng ambition hoặc giảm capacity).
3. **Decision log tồn tại 12 tháng:** lưu Git/Notion, link từ artifact, review lại mỗi quarterly ("nếu làm lại, quyết định khác không?").

**Rủi ro riêng cho team hiring:**
- `measuredFactor` = 0.6 (thay vì 0.75) → capacity thật thấp hơn 20%.
- Không assign initiative H1 critical cho team này trong quý đầu.
- Mentor từ team khác (pair programming) → tính vào capacity mentor (giảm 10% throughput mentor).

---

**Câu 10 — Thiết kế dashboard sức khỏe roadmap (4 chỉ số PART 11) — data lấy từ đâu, cập nhật khi nào, ai xem, và ngưỡng cảnh báo nào kích hoạt leo thang?**

**4 chỉ số + thiết kế chi tiết:**

| Chỉ số | Công thức | Data source | Cập nhật | Ngưỡng cảnh báo | Escalate |
|---|---|---|---|---|---|
| **Commitment accuracy** | % initiative committed hoàn thành đúng hạn | Jira/Linear → status "Done" trước deadline | Hàng tuần (auto) | < 50% (kế hoạch sai) hoặc > 95% (quá thận trọng) | < 50%: VP Eng review planning process |
| **Capacity drift** | |allocation cam kết − allocation thực tế| theo dòng | Timesheet/tool tracking × 4 dòng | > 10 điểm % | Tech lead + product lead họp điều chỉnh allocation |
| **Hypothesis yield** | % initiative có hypothesis validated sau checkpoint | Checkpoint 30/60/90 report | Mỗi checkpoint (30/60/90 ngày) | ~ 0% (không học được gì) | Product lead review discovery process |
| **Defer rate** | % initiative bị hoãn | Output `planQuarter()` → deferred list | Mỗi quý | 0% (không dám ước lớn) hoặc > 60% (kế hoạch tách rời thực tế) | > 60%: Principal review strategy themes |

**Dashboard design:**
- **Tool:** Grafana / internal tool / Notion database.
- **Layout:** 4 stat tiles (1 hàng) + trend chart 4 quý (1 hàng) + breakdown table (chi tiết theo team/dòng).
- **Color coding:** xanh (trong ngưỡng), vàng (sắp vi phạm), đỏ (leo thang).

**Ai xem:**
- **Hàng tuần:** Tech lead + product lead (team-level) — phát hiện drift sớm.
- **Hàng tháng:** Staff engineer (cross-team) — phát hiện overlap, dependency.
- **Hàng quý:** Principal + VP Eng + stakeholders — review strategy alignment.

**Ngưỡng leo thang cụ thể:**
1. **Commitment accuracy < 50% 2 quý liên tiếp** → Principal triệu tập review: planning process hỏng hay execution hỏng?
2. **Capacity drift > 15%** → Tech lead phải explain trong 48 giờ: tại sao allocation thực tế lệch cam kết?
3. **Hypothesis yield = 0% 2 quý** → Product lead + Staff design lại discovery process: team không học = roadmap chỉ là guesswork.
4. **Defer rate > 60%** → Principal review: strategy themes có quá tham vọng? capacity model có sai?

**Auto-alert:**
- Slack/Email khi chỉ số vượt ngưỡng.
- Dashboard update realtime (data pipeline từ Jira/Timesheet → DB → Grafana).
- Quarterly report tự động generate (PDF) cho board.

**Bài học:** Dashboard không phải để trang trí — nó kích hoạt hành động. Ngưỡng cảnh báo + escalate rule = dashboard sống. Không có rule = dashboard chết (roadmap theater biến thể).

---

### Phần D — 1 bài tổng hợp

**Câu 11 — Bạn vừa nhận vai tech lead cho scale-up 200 người đang thoát khỏi giai đoạn startup-product-fit. Hiện trạng: không có roadmap, mỗi team tự chốt backlog, tech debt 3 quý không được cấp capacity, board đòi "12-month plan" trong 3 tuần. Viết kế hoạch 90 ngày đầu của bạn.**

**Kế hoạch 90 ngày (12 tuần):**

---

**Tuần 1–2: Đo capacity thật**
- **Deliverable:** capacity model cho 6 team (giả sử), mỗi team có `engineers`, `weeksPerQuarter`, `measuredFactor` (đo thật), `allocation` 4 dòng.
- **Người tham gia:** bạn (tech lead) + 6 team lead + product lead.
- **Cách đo:**
  - Pull data 2 quý gần nhất: bao nhiêu eng-weeks cho feature / tech-debt / platform / discovery?
  - Trừ on-call, họp, nghỉ phép → `measuredFactor`.
  - Thảo luận với từng team lead: "allocation hiện tại là gì? có defend được không?"
- **Fail signal:**
  - Team lead không biết allocation hiện tại → họ không kiểm soát capacity.
  - `measuredFactor` > 0.9 → đang over-estimate (thực tế không bao giờ 100%).
  - Tech-debt = 0% ở mọi team → confirmation bias: "không có tech debt" = đang đào hố.

---

**Tuần 3–4: Chốt strategy themes**
- **Deliverable:** 2–3 strategy themes cho 6 tháng tới (H1), có non-goals rõ ràng.
- **Người tham gia:** bạn + product lead + VP Eng/CEO (nếu có).
- **Cách chốt:**
  - Review business goals: "6 tháng tới công ty cần đạt gì?"
  - Dịch sang investment themes: vd "Tăng retention 20%" → theme 1; "Mở thị trường B2B" → theme 2; "Giảm incident 50%" → theme 3.
  - Explicit non-goals: "Chúng ta KHÔNG làm mobile app native trong 6 tháng tới" → ngăn feature list phình.
- **Fail signal:**
  - Themes quá mơ hồ ("cải thiện sản phẩm") → không map được vào initiative.
  - Không có non-goals → strategy chưa phải strategy.
  - CEO/VP Eng không đồng ý → phải renegotiate trước khi tiếp.

---

**Tuần 5–6: Build artifact + chạy prioritization**
- **Deliverable:**
  - Schema initiative (như code PART 3): id, title, horizon, workType, targetMetric, hypothesis, confidence, sizeWeeks, costOfDelayScore, strategicAlignment, dependencies.
  - 8–12 initiative draft từ 6 team (mỗi team đề xuất 2–3).
  - Output `planQuarter()`: committed/deferred list + utilization theo dòng.
- **Người tham gia:** bạn + 6 team lead (viết RFC 1 trang) + bạn chạy code.
- **Cách build:**
  - Mỗi team lead viết RFC 1 trang (template PART 11): problem, proposed change, alternatives, cost/timeline, risks, rollback conditions.
  - Bạn tổng hợp vào artifact chung, chạy prioritization (WSJF).
  - `findDependencyCycles()` + `horizonConfidenceViolations()` → fix trước khi review.
- **Fail signal:**
  - Initiative không có targetMetric → chưa outcome-based.
  - Confidence H1 = speculative → roadmap tự lừa.
  - Deferred list rỗng → capacity dư (tăng ambition) hoặc capacity model sai.

---

**Tuần 7–8: Review với stakeholders**
- **Deliverable:**
  - Roadmap approved (committed list + deferred list + 3 rủi ro top).
  - Decision log cho mọi lựa chọn quan trọng (tại sao initiative X đứng trên Y).
  - Checkpoint 30/60/90 schedule (ngày cụ thể, agenda cụ thể).
- **Người tham gia:** bạn + product lead + VP Eng/CEO + 6 team lead + board representative (nếu cần).
- **Cách review:**
  - KHÔNG trình bày 47 dòng Excel → trình bày: 8 cam kết, 5 lý do hoãn, 3 rủi ro, 1 metric success cho quý.
  - Thương lượng scope tại đây (không phải sau khi team nhận việc).
  - Ghi decision log: "Nếu làm lại, quyết định khác không?" — câu hỏi phản biện.
- **Fail signal:**
  - Stakeholder yêu cầu thêm 5 initiative mà không cắt cái nào → conservation law chưa được hiểu → giải thích lại.
  - Board vẫn đòi "12-month plan chi tiết" → giải thích 3 horizon (H1 cam kết, H2 định hướng, H3 north star) — mức cam kết tỉ lệ với confidence.
  - Không ai đọc decision log sau 1 tháng → artifact không có chỗ trong quy trình.

---

**Checkpoint 30/60/90:**

| Checkpoint | Ngày | Agenda | Fail signal |
|---|---|---|---|
| **30 ngày** | Tuần 10 | Hypothesis nào validated? Metric nào chuyển? Re-rank hay không? | Không ai chuẩn bị data → checkpoint theater |
| **60 ngày** | Tuần 14 | Capacity drift bao nhiêu? Tech-debt có được cấp không? Dependency nào bị block? | Drift > 15% → allocation sai, phải adjust |
| **90 ngày** | Tuần 18 | Commitment accuracy quý này? Hypothesis yield? Defer rate? Planning quý sau | Accuracy < 50% → planning process hỏng |

---

**Liên hệ concept từ bài:**
- **PART 4:** Strategy là lựa chọn (kèm non-goals) → tuần 3–4 chốt themes + non-goals.
- **PART 5:** Capacity 4 dòng là cam kết → tuần 1–2 đo allocation thật.
- **PART 8:** Failure mode "tech-debt biến mất" → hiện trạng đang gặp, phải fix ngay.
- **PART 9:** Trade-off "cam kết vs optionality" → deferred list là feature, không phải bug.

**Bài học tổng thể:** 90 ngày không phải để tạo artifact đẹp — 90 ngày để tạo **ritual** (planning workshop, checkpoint 30/60/90, decision log). Artifact không dùng để quyết định = roadmap theater.

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1 — Capacity Planner cho team thật của bạn (TypeScript, ~60')

**Mục tiêu:** Thay planning cảm tính bằng model chạy được. Output: committed/deferred list + utilization theo dòng + cảnh báo.

**Đáp án các TODO:**

**Nhiệm vụ 1 — Điền dữ liệu thật:**
```typescript
const myTeam = {
  name: "Core Product",
  engineers: 6,              // Học viên: điền số thật
  weeksPerQuarter: 12,
  measuredFactor: 0.72,      // Học viên: đo thật (không copy 0.75)
  allocation: {
    feature: 0.55,
    "tech-debt": 0.20,
    platform: 0.15,
    discovery: 0.10
  }
};
// Kiểm tra: tổng allocation = 1.0
// measuredFactor = (tổng eng-weeks làm việc quý trước) / (engineers × 12)
```

**Nhiệm vụ 2 — Viết 8 initiative:**
```typescript
const myInitiatives: MyInitiative[] = [
  {
    id: "M-01", title: "Giảm p95 checkout latency",
    workType: "feature",
    targetMetric: "p95 checkout latency (ms)",
    hypothesis: "nếu cache session + connection pooling thì p95 giảm từ 800ms xuống dưới 200ms",
    confidence: "validated",
    sizeWeeks: 6,
    costOfDelayScore: 9,
    strategicAlignment: 9,
    dependencies: []
  },
  // ... 7 initiative khác, mỗi cái BẮT BUỘC có targetMetric + hypothesis
];
```

**Nhiệm vụ 3 — Implement greedy fit:**
```typescript
function planMyQuarter(inits: MyInitiative[]) {
  const budgetWeeks =
    myTeam.engineers * myTeam.weeksPerQuarter * myTeam.measuredFactor;

  const budgetByType = {} as Record<MyInitiative["workType"], number>;
  for (const [wt, share] of Object.entries(myTeam.allocation)) {
    budgetByType[wt as MyInitiative["workType"]] = budgetWeeks * share;
  }

  const sorted = [...inits].sort((a, b) => wsjf(b) - wsjf(a));

  const committed: MyInitiative[] = [];
  const deferred: MyInitiative[] = [];
  const used: Record<MyInitiative["workType"], number> = {
    feature: 0, "tech-debt": 0, platform: 0, discovery: 0
  };
  const committedIds = new Set<string>();

  for (const i of sorted) {
    // Kiểm tra dependency: mọi dependency phải đã committed
    const depsOk = i.dependencies.every(d => committedIds.has(d));
    // Kiểm tra capacity: workType còn budget
    const fits = used[i.workType] + i.sizeWeeks <= budgetByType[i.workType];

    if (depsOk && fits) {
      committed.push(i);
      committedIds.add(i.id);
      used[i.workType] += i.sizeWeeks;
    } else {
      deferred.push(i);
    }
  }

  return { committed, deferred, used, budgetByType, budgetWeeks };
}
```

**Nhiệm vụ 4 — In báo cáo + cảnh báo:**
```typescript
const result = planMyQuarter(myInitiatives);

console.log("=== Capacity ===");
console.log(`Tổng budget: ${result.budgetWeeks.toFixed(1)} eng-weeks`);

console.log("\n=== Utilization theo dòng ===");
for (const [wt, budget] of Object.entries(result.budgetByType)) {
  const util = budget > 0 ? (result.used[wt as MyInitiative["workType"]] / budget) : 0;
  console.log(`  ${wt}: ${(util * 100).toFixed(0)}% (${result.used[wt as MyInitiative["workType"]].toFixed(1)}/${budget.toFixed(1)}w)`);

  // Cảnh báo
  if (wt === "discovery" && util === 0) {
    console.warn(`  ⚠️  DISCOVERY = 0% — roadmap không có đổi mới, H2/H3 chỉ là guesswork!`);
  }
  if (wt === "tech-debt" && util < 0.10) {
    console.warn(`  ⚠️  TECH-DEBT < 10% — dưới ngưỡng an toàn, incident sẽ tăng!`);
  }
}

const totalUtil = Object.values(result.used).reduce((a, b) => a + b, 0) / result.budgetWeeks;
if (totalUtil > 0.90) {
  console.warn(`\n⚠️  OVERALL UTILIZATION > 90% — roadmap mỏng manh, 1 incident = cascade trượt!`);
}

console.log("\n=== Committed ===");
for (const i of result.committed) {
  console.log(`  [${i.id}] ${i.title} (${i.sizeWeeks}w, WSJF=${wsjf(i).toFixed(2)})`);
}

console.log("\n=== Deferred ===");
if (result.deferred.length === 0) {
  console.warn("  ⚠️  DEFERRED LIST RỖNG — capacity dư, tăng ambition hoặc giảm capacity!");
} else {
  for (const i of result.deferred) {
    console.log(`  [${i.id}] ${i.title} (${i.sizeWeeks}w)`);
  }
}
```

**Acceptance criteria check:**
- [ ] `allocation` cộng đúng 1.0 → check: `Object.values(allocation).reduce((a,b)=>a+b,0) === 1.0`
- [ ] Capacity tính bằng `engineers × weeks × measuredFactor` với measuredFactor do team đo.
- [ ] 8 initiative đều có `targetMetric` + `hypothesis` cấu trúc "nếu … thì …".
- [ ] Script in committed/deferred + utilization; deferred list KHÔNG rỗng (nếu rỗng = tăng ambition).
- [ ] Có ít nhất 1 cảnh báo trigger: discovery = 0%, tech-debt < 10%, hoặc utilization > 90%.
- [ ] Kết quả trình bày trong buổi 30' với team + 1 quyết định allocation thay đổi.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | Script chạy ra committed/deferred + utilization; greedy fit đúng (sort WSJF, check dependency + capacity); cảnh báo trigger đúng | Script crash; greedy fit sai (không check dependency); không có cảnh báo |
| **Performance** | O(n log n) cho sort; O(n) cho greedy fit; không re-sort mỗi iteration | O(n²) hoặc worse; re-compute WSJF mỗi loop |
| **Code quality** | Type-safe (Record<WorkType, number>); measuredFactor do team đo (không copy); allocation validate tổng = 1.0; cảnh báo rõ ràng, actionable | Hardcode magic number; không validate allocation; cảnh báo mơ hồ ("có vấn đề") |

---

### Lab 2 — Roadmap Review Protocol (Decision Brief, ~45')

**Mục tiêu:** Tập nói "không" có cấu trúc. Output: Decision Brief 1 trang + dependency map + roleplay 15'.

**Đáp án template Decision Brief:**

```markdown
# Decision Brief: Thêm feature "Social Login" vào quý này
# Ngày: 2026-12-22 | Người quyết định: VP Eng | Deadline: 2026-12-29

## Yêu cầu
Product lead muốn thêm "Social Login (Google/Facebook)" vào quý này vì competitor vừa ship. Tin là urgent vì sợ mất user.

## Capacity hiện tại (trích từ Lab 1)
- Tổng capacity quý: 51.8 engineer-weeks (6 engineers × 12 weeks × 0.72)
- Đã cam kết: 45.2w (87%)
- Buffer còn lại: 6.6w (13%)

## 3 options
| Option | Init. bị đẩy | Capacity cost | Metric rủi ro | Khuyến nghị |
|--------|--------------|---------------|---------------|-------------|
| A: Nhận | I-07 (tech-debt refactor DB) hoãn sang quý sau | 4w (social login) + 0w (I-07 hoãn) | DB incident tăng 30% (historical) | KHÔNG — risk quá cao |
| B: Hoãn sang quý sau | Social login hoãn | 0w | Mất 1 quý competitor advantage | **KHUYẾN NGHỊ** — buffer < 15%, không an toàn |
| C: Đổi scope (chỉ Google, không Facebook) | I-07 hoãn 2w | 2w (social login Google only) | DB incident tăng 15% | Có thể — nếu competitor advantage thật |

## Dependency ảnh hưởng
- Social login phụ thuộc Auth team (team B) — cần API token refresh.
- Nếu chọn A: Auth team phải ưu tiên social login over API stability work → risk cho 3 team khác dùng Auth API.
- Cross-team edge: Core Product → Auth team (new dependency, chưa có trong artifact).

## Recommendation + lý do
**Chọn B (hoãn)** vì:
- Buffer 13% < 15% ngưỡng an toàn (PART 9: 10–15% buffer cho incident + cơ hội).
- WSJF social login = (7 × 6) / 4 = 10.5 — thấp hơn I-07 (tech-debt) = (9 × 8) / 3 = 24.
- Competitor advantage chưa validate (hypothesis: "sợ mất user" — có data không?).

## Nếu stakeholder gật đầu, ghi lại:
- Quyết định đổi lấy gì: Hoãn social login, giữ I-07.
- Metric chứng minh quyết định đúng/sai: competitor market share sau 2 quý; user churn rate.
- Người owner: Product lead theo dõi competitor + churn.
```

**Dependency map (6+ node, 5+ edge):**

```
Initiatives:
  I-01: Checkout latency (Core Product)
  I-02: Data contracts (Platform)
  I-03: Internal dev platform (Platform) → depends on I-02
  I-04: Fraud scoring (Discovery)
  I-05: Monolith migration (Core Product) → depends on I-03
  I-06: AI triage (Discovery)
  I-07: DB refactor (Core Product)
  I-08: Social login (Core Product) → depends on Auth team (cross-team)

Edges:
  I-03 → I-02 (intra-team, Platform)
  I-05 → I-03 (intra-team, Core Product)
  I-08 → Auth team API (CROSS-TEAM edge)
  I-01 → I-02 (intra-team, Core Product needs data contracts)
  I-04 → I-01 (cross-team, Fraud needs checkout events)
  I-06 → I-04 (intra-team, Discovery)
```

**Roleplay script (15'):**

**Stakeholder (peer đóng):** "Social login urgent lắm, competitor vừa ship, user đang rời bỏ chúng ta!"

**Bạn (tech lead):**
1. **Hiểu trước khi phản hồi:** "Giúp tôi hiểu metric nào requirement này phục vụ? User churn tăng bao nhiêu % vì chưa có social login?"
2. **Định giá bằng số:** "Điều này là 4 engineer-weeks — nó đẩy I-07 (DB refactor) ra quý sau. DB incident 6 tháng trước mất $200K. Anh chọn cắt cái nào?"
3. **Đưa lối thoát:** "Nếu anh muốn test hypothesis trước, option C: chỉ làm Google login (2w), đo conversion impact 2 tuần, nếu đạt thì làm Facebook sau."
4. **Ghi lại:** "OK, quyết định là B (hoãn). Lý do: buffer < 15%, WSJF thấp hơn tech-debt. Metric theo dõi: competitor market share + user churn sau 2 quý. Owner: product lead."

**Câu hỏi khó nhất (thường gặp):** "Nếu không làm bây giờ, chúng ta mất cơ hội vĩnh viễn!"

**Câu trả lời:** "Cơ hội không vĩnh viễn — nó chỉ dời lại 1 quý. Nếu hypothesis đúng (user churn vì chưa có social login), quý sau vẫn còn. Nếu hypothesis sai (user churn vì lý do khác), làm bây giờ = waste 4w. Decision log sẽ chứng minh sau 2 quý."

**Acceptance criteria check:**
- [ ] Decision Brief có đủ 3 option, mỗi option có số capacity cụ thể (không mơ hồ).
- [ ] Dependency map có tối thiểu 6 node + 5 edge, ít nhất 1 cross-team edge.
- [ ] Roleplay 15' diễn ra; ghi lại ít nhất 1 câu hỏi khó + câu trả lời trơn tru.
- [ ] 1 quyết định thật được chốt (có timestamp + metric theo dõi).
- [ ] Giải thích được: "tại sao lời 'không' này vì capacity, không vì thái độ" trong 30 giây.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | Decision Brief có 3 option với số cụ thể; dependency map đúng (6+ node, 5+ edge, cross-team); roleplay diễn ra | Brief mơ hồ ("có thể ảnh hưởng ít nhiều"); dependency map thiếu cross-team; không roleplay |
| **Performance** | Brief viết trong 30'; roleplay 15' đúng giờ; decision chốt trong buổi | Brief viết 2 giờ (quá dài); roleplay lan man; không chốt decision |
| **Code quality** | Brief rõ ràng, actionable; WSJF/capacity số cụ thể; decision log có metric + owner + timestamp; ngôn ngữ trung lập (không cảm tính) | Brief dùng ngôn ngữ cảm tính ("tôi nghĩ", "có vẻ"); không có metric theo dõi; không có owner |

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Estimated time | Breakdown |
|---|---|---|
| **Lab 1** | 60 phút | Đọc starter (10') + Điền dữ liệu thật (15') + Implement greedy fit + báo cáo (25') + Chạy + debug (10') |
| **Lab 2** | 45 phút | Viết Decision Brief (20') + Vẽ dependency map (10') + Roleplay 15' + ghi chép (15') |
| **Tổng** | 105 phút (~1.75 giờ) | Không tính extension |

**Note:** Thời gian ước tính cho học viên đã đọc kỹ lý thuyết (Part 1–9). Nếu chưa đọc, cộng thêm 40–50 phút đọc. Tổng bài (đọc 50' + lab 105' + assessment 30') ~185' như mục tiêu bài.

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### Part 2 — Socratic questions

**Q1 — Nếu strategy là "chuỗi lựa chọn nhất quán", thì tại sao 80% technology roadmap chỉ liệt kê việc sẽ làm mà không nói việc sẽ không làm?**

Vì **non-goals khó bán** hơn goals. Leadership muốn nghe "chúng ta sẽ làm X, Y, Z" — tích cực, dễ approve. Nói "chúng ta KHÔNG làm A, B, C" → stakeholder bị từ chối → phản kháng. Hệ quả: roadmap nhận mọi yêu cầu → không phải roadmap mà là queue. Fix: buộc strategy themes phải có explicit non-goals (PART 4).

---

**Q2 — Một roadmap 12 tháng có ý nghĩa gì trong ngành mà requirements đổi mỗi quý — nó là cam kết, là giả thuyết, hay là tài liệu chính trị?**

Câu trả lời đúng: **nó PHẢI là 3 thứ, nhưng ở 3 horizon khác nhau** (PART 9, Trade-off 1):
- **H1 (0–6 tháng) = cam kết**: validated/probable, không đổi giữa quý (trừ khi evidence thay đổi).
- **H2 (6–18 tháng) = giả thuyết**: probable/speculative, review hàng tháng, đổi khi evidence đổi.
- **H3 (18–36 tháng) = north star**: speculative, đổi khi strategy đổi.

Nếu roadmap 12 tháng là cam kết cứng → Failure 1 (PART 8). Nếu là tài liệu chính trị → roadmap theater (Failure 4).

---

**Q3 — Tại sao tech debt biến mất khỏi mọi roadmap dù nó là thứ giết production team mỗi tuần?**

Vì **capacity không hard-partition theo work type** (Failure 3, PART 8). Tech-debt là "dòng chảy tự do" — khi có áp lực "khẩn cấp", nó bị chiếm đầu tiên. Fix: `allocation` trong `TeamCapacity` là CAM KẾT, tổng mỗi dòng có trần và sàn; vượt sàn hoặc vượt trần là exception phải review, không phải mặc định. Hiển thị utilization theo dòng mỗi quý (output cuối code PART 3).

---

**Q4 — Làm sao biết roadmap "đúng" — và ai có thẩm quyền nói nó sai?**

**"Đúng" không có nghĩa tuyệt đối** — roadmap là giả thuyết có cấu trúc, không phải tiên tri. Đo bằng 4 chỉ số sức khỏe (PART 11):
1. Commitment accuracy 70–85% (dưới 50% = kế hoạch sai, trên 95% = quá thận trọng).
2. Capacity drift < 10 điểm %.
3. Hypothesis yield > 0% (team có học được gì không).
4. Defer rate 20–40% (0% = không dám ước lớn, >60% = kế hoạch tách rời thực tế).

**Ai có thẩm quyền nói nó sai:**
- **Tech lead**: nói capacity model sai (measuredFactor, allocation).
- **Product lead**: nói hypothesis sai (metric không đạt).
- **Staff/Principal**: nói strategy themes sai (alignment không khớp).
- **Devil's advocate** (chỉ định mỗi workshop): phản biện có cấu trúc, không phải cảm tính.

---

### Part 3 — Expected output (code roadmap-prioritizer.ts)

```
=== Horizon confidence violations ===
  [ I-06: H1 nhưng confidence speculative — hạ xuống H2 hoặc thu thập evidence trước. ]

=== Dependency cycles ===
Không có cycle — kế hoạch không tự mâu thuẫn.

=== Cam kết quý này (theo WSJF) ===
  [I-01] Checkout latency dưới 200ms (6w, WSJF=13.50)
  [I-02] Thanh toán dữ liệu (data contracts) (4w, WSJF=16.00)
  [I-03] Internal developer platform (golden path) (16w, WSJF=3.50)
  [I-04] Real-time fraud scoring (12w, WSJF=3.50)
  [I-05] Migrate monolith module sang service (24w, WSJF=1.25)
  [I-06] AI-assisted support triage (thí nghiệm) (3w, WSJF=5.00)

=== Hoãn lại (hết capacity / thiếu dependency) ===
  (không có — tất cả đều fit)

=== Capacity utilization ===
  feature: 43%
  tech-debt: 33%
  platform: 80%
  discovery: 96%
Overloaded: Không
```

**Giải thích:**
- **I-06 bị gắn cờ**: H1 nhưng confidence = speculative → vi phạm horizon-confidence rule.
- **Tất cả 6 initiative đều committed**: discovery dùng 96% capacity (15w/15.6w) — gần ngưỡng quá tải.
- **I-05 phụ thuộc I-03**: cả hai đều fit vì I-03 committed trước (WSJF cao hơn), nên I-05 dependency satisfied.
- **Deferred list rỗng**: cảnh báo "capacity dư, tăng ambition hoặc giảm capacity" — nhưng thực tế discovery 96% nên không dư.

---

### Part 8 — Failure modes (tóm tắt)

| # | Failure | Detection | Mitigation chính |
|---|---|---|---|
| 1 | Roadmap cam kết cứng 12 tháng | Leadership in poster; mọi thay đổi cần "leo thang" | Chia 2 lớp: Cam kết (H1) + Ý định (H2/H3); công khai khác nhau |
| 2 | HiPPO chiếm đoạt prioritization | WSJF bị chỉnh tay sau khi tính | Chốt weights TRƯỚC khi xếp hạng; mọi chỉnh điểm kèm lý do trong decision log |
| 3 | Tech debt biến mất | 4 quý liên tiếp không initiative tech-debt | Hard-partition capacity; allocation là cam kết, có trần/sàn; hiển thị utilization theo dòng |
| 4 | Roadmap theater | Artifact đẹp nhưng 90 ngày không ai mở lại | Checkpoint 30/60/90 bắt buộc; nếu bị hủy 2 quý liên tiếp → sửa ritual, không làm artifact đẹp hơn |
| 5 | Dependency ẩn giữa các team | Team A block 3 tuần chờ team B; cả hai "đúng kế hoạch" | `dependencies` bắt buộc; `findDependencyCycles()` chạy trước workshop; cross-team edge có owner + date trong artifact |

---

### Part 9 — Trade-offs (tóm tắt)

| Trade-off | Cân bằng |
|---|---|
| **Horizon dài vs linh hoạt** | 3 horizon: H1 cam kết, H2 định hướng, H3 north star — mức cam kết tỉ lệ với confidence |
| **Top-down vs bottom-up** | Strategy themes từ trên (2–3 chủ đề); initiative từ dưới (team đề xuất); phân xử bằng capacity model trung lập |
| **Standardization vs autonomy** | Chuẩn hóa outcome + metric, không chuẩn hóa cách làm; platform team build golden path, adoption đo bằng metric |
| **Số liệu vs kế hoạch** | WSJF mua transparency + contestability, không phải sự thật tuyệt đối; hiệu chỉnh trọng số sau 2 quý bằng lịch sử quyết định |
| **Cam kết vs optionality** | Giữ 10–15% capacity không cam kết (buffer); deferred list là feature, không phải bug; roadmap 100% utilization = mỏng manh nhất |

---

## 5. Liên hệ bài trước/sau

- **Lesson 45 (Cross-Team Collaboration and Influence):** bài 45 dạy cách tạo ảnh hưởng không cần quyền lực. Bài 46 áp dụng đúng kỹ năng đó vào artifact cụ thể: **roadmap** — thứ chỉ có tác dụng khi nhiều team cùng tin và cùng dùng. Artifact thay thế authority.
- **Lesson 47 (Build vs Buy vs Partner):** bài 46 xây roadmap với các capability được xếp hạng; bài 47 trả lời cho từng capability: làm, mua, hay hợp tác. Liên kết: roadmap xác định **đi đâu**, bài 47 xác định **đi bằng cách nào**.

---

**End of Answer Key — Lesson 46**
