# Answer Key - Lesson 48: RFC Culture, Design Docs và Quyết Định Kỹ Thuật Đa Đội

## PART 12 - Knowledge Assessment Answers

### Câu hỏi ngắn (5 câu)

**1. Phân biệt ADR, Design Doc và RFC:**

| Artifact | Câu hỏi trả lời | Tuổi thọ | Kết quả |
|----------|----------------|----------|---------|
| **RFC** | "Ai được comment, khi nào chốt, ai decide?" | Process artifact (sống trong review window) | Tạo ra ADR sau khi accepted |
| **Design Doc** | "Phương án nào, trade-off gì, vì sao chọn?" | 1-4 tuần review, sau đó chuyển thành ADR | Nội dung thảo luận, ≥3 alternatives |
| **ADR** | "Quyết định là gì, lý do gì, alternatives nào đã cân nhắc?" | Vĩnh viễn, immutable (chỉ supersede) | Bản ghi bất biến của quyết định đã chốt |

**Mối quan hệ:** Design Doc (bản thảo) → RFC process → Decision → ADR (bất biến)

---

**2. "Lazy consensus" hoạt động như thế nào?**

**Cơ chế:**
- Im lặng sau comment window (5-10 ngày) = đồng ý
- Phản đối phải kèm theo: (1) alternative cụ thể, (2) effort estimate
- Không cần mọi người approve, chỉ cần không có phản đối có luận điểm

**Đảo ngược gánh nặng chứng minh:**
- **Consensus truyền thống:** Mọi người phải approve → ai không phản hồi = block ngầm
- **Lazy consensus:** Ai phản đối phải đưa ra giải pháp thay thế → im lặng = agree

**Lý do:** Tránh "hidden veto" (senior im lặng rồi block lúc implement), giảm meeting không cần thiết, tăng tốc decision cycle.

---

**3. Khi nào cần heavyweight RFC thay vì lightweight RFC?**

**Heavyweight RFC (10-21 ngày, nhiều reviewer, meeting):**
- 1-way door: khó đảo ngược, ảnh hưởng ≥3 squad
- Protocol/data format thay đổi
- Migration dữ liệu lớn
- API contract công khai

**Ví dụ 1-way door trong payment:**
1. **Đổi message schema của webhook** (consumer phải update code, rollback phức tạp)
2. **Chuyển từ synchronous sang asynchronous processing** (thay đổi SLA, cần queue infrastructure)

**Lightweight RFC (3-7 ngày, 2 reviewers, time-box):**
- 2-way door: đảo ngược được
- Thay đổi nội bộ 1-2 squad
- Library choice, naming convention
- Feature flag rollout

---

**4. RFC open 16 ngày, 2 reviewer im lặng, 1 senior comment vặt về naming - xử lý theo Part 5 và Part 8:**

**Chẩn đoán:** Đây là **F3 (RFC graveyard)** + **F1 (bike-shedding)**.

**Các bước xử lý:**

1. **Day 10 đã quá SLA** → bot reminder đã gửi (nếu có)
2. **Escalate day 14:**
   - Author ping trực tiếp 2 reviewer: "RFC đã 16 ngày, cần approve hoặc phản đối có luận điểm trước day 18"
   - Nếu vẫn im lặng → áp dụng lazy consensus: silence = agree
3. **Xử lý senior comment:**
   - Comment về naming không cite risk → yêu cầu: "Comment này có ảnh hưởng risk nào không? Nếu không, sẽ merge sau day 18"
   - Nếu senior muốn block → phải đưa alternative + effort estimate
4. **Day 18:** Nếu không có phản đối có luận điểm → merge theo lazy consensus
5. **Retro:** Cập nhật quy trình: "Comment phải cite risk hoặc alternative, không có = informational, không block"

**Prevention cho tương lai:**
- Template bắt buộc comment theo section (Risk/Alternative/Question)
- Time-box cứng: auto-close day 21 nếu không có decision
- CODEOWNERS auto-assign reviewer từ team affected

---

**5. 4 section tối thiểu của Design Doc và vì sao Non-Goals quan trọng hơn Goals:**

**4 section tối thiểu:**
1. **Context & Problem:** Số liệu cụ thể (latency p99, error budget, số team affected) - "không có số = opinion"
2. **Alternatives (≥3):** Bao gồm "do nothing", mỗi alternative có cost + risk + reversibility
3. **Decision:** Phương án chọn + lý do đánh bại alternatives (không phải mô tả lại phương án)
4. **Risks & Mitigations:** Kèm rollback plan cụ thể

**Vì sao Non-Goals quan trọng hơn Goals trong review đa đội:**

- **Chống scope creep:** Khi reviewer đề xuất thêm feature, author trỏ vào Non-Goals: "Đây là non-goal, sẽ tách RFC riêng"
- **Ranh giới rõ ràng:** Goals nói "làm gì", Non-Goals nói "không làm gì" - giúp review tập trung
- **Giảm debate không cần thiết:** Reviewer không waste time đề xuất thứ đã được declare là out-of-scope
- **Ví dụ:** Non-Goal: "Không hỗ trợ multi-region trong phase 1" → reviewer không debate về region strategy

---

### Câu hỏi trắc nghiệm (3 câu)

**6. Dịch vụ có 3 squad cùng consume message schema. Theo DAI matrix, điều nào đúng nhất khi schema đổi?**

**Đáp án: B** - 1 squad Decided + squad khác Informed qua RFC, consult từ consumer chính

**Giải thích:**
- **D (Decided):** 1 squad duy nhất chốt (chịu trách nhiệm khi consumer vỡ)
- **C (Consulted):** Consumer chính được consult về impact
- **I (Informed):** Các squad khác được notify qua RFC merge, không cần approve
- Không phải A (consensus = chậm, hidden veto), không phải C (senior nhất = không rõ accountability), không phải D (schema change = 1-way door, cần RFC)

---

**7. Metric nào cho thấy RFC culture đang "theater" (Part 8, F5)?**

**Đáp án: B** - Median review time < 3 ngày nhưng % quyết định có ADR ≈ 0 và incident vẫn truy không ra record

**Giải thích:**
- **RFC theater = F5:** RFC viết SAU khi code xong để "hợp thức hóa"
- **Dấu hiệu:**
  - Số RFC merge cao (tốc độ nhanh) nhưng không có ADR tương ứng
  - Incident vẫn không truy ngược được decision record
  - % RFC có `created_at` < commit date đầu tiên của feature branch (RFC viết sau code)
- Không phải A (số RFC tăng = tốt nếu có chất lượng), không phải C (nhiều comment = có thể bike-shedding), không phải D (bot reminder = tooling, không phải culture)

---

**8. ADR-0001 bị ADR-0007 thay thế. Trạng thái đúng của ADR-0001 và truy vết như thế nào?**

**Đáp án: B** - superseded, ADR-0007.supersedes = ADR-0001

**Giải thích:**
- **ADR bất biến:** Không bao giờ delete, chỉ thay đổi status
- **Supersede mechanism:**
  - ADR-0001.status = "superseded"
  - ADR-0007.supersedes = "ADR-0001" (link ngược)
  - Decision log query được: "ADR nào đang điều khiển service này?"
- Không phải A (delete = mất audit trail), không phải C (deprecated nhưng không link = không truy vết được), không phải D (accepted song song = conflict)

---

### Câu hỏi phân tích (2 câu)

**9. Công ty 120 engineers, hiện 0 RFC, incident do đổi format không báo. Lập lộ trình 30-60-90 ngày:**

**Giai đoạn 1: Ngày 1-30 (Foundation)**

**Mục tiêu:** Dựng infrastructure + pilot 2-3 RFC

**Hành động:**
- Tạo `docs/adr/` và `docs/rfc/` trong repo chính
- Viết PR template: `## Context / ## Alternatives / ## Decision / ## Rollback`
- Chọn 2-3 tình huống 1-way door gần nhất để viết RFC pilot (vd: đổi message queue, đổi API contract)
- Train 5-7 senior engineer làm deciders

**Metric:**
- Số RFC pilot: ≥2
- Median review time: baseline (chưa có data)
- % engineer biết quy trình: ≥50%

**Rủi ro văn hóa:** "RFC là gánh nặng, làm chậm delivery"
**Giảm thiểu:** Chọn pilot nhỏ, show quick win (RFC giúp tránh incident X), công nhận người viết RFC tốt ngang người ship feature

---

**Giai đoạn 2: Ngày 31-60 (Scale)**

**Mục tiêu:** RFC trở thành default cho 1-way door

**Hành động:**
- Ban hành policy: "Thay đổi >1 service, >1 squad = bắt buộc RFC"
- Setup bot reminder (day 10, day 14)
- CODEOWNERS auto-assign reviewer từ team affected
- Weekly RFC review meeting 30 phút (chỉ discuss RFC deadlock, không review tất cả)

**Metric:**
- Số RFC merge: ≥5
- Median review time: ≤14 ngày
- % 1-way door có RFC: ≥80%
- Số incident do "không ai biết quyết định": 0

**Rủi ro văn hóa:** "RFC quá nhẹ cho change lớn, quá nặng cho change nhỏ"
**Giảm thiểu:** Tiering rõ ràng (heavyweight cho ≥3 squad, lightweight cho 1-2 squad)

---

**Giai đoạn 3: Ngày 61-90 (Optimize)**

**Mục tiêu:** Đo và cải thiện culture health

**Hành động:**
- Chạy `rfc-health.sh` hàng tuần, publish metric lên dashboard
- Retro hàng tháng: "3 quyết định gần nhất có truy ngược được decision record không?"
- Cập nhật template dựa trên feedback (section nào hay bị bỏ qua?)
- Delegation: principal chỉ review RFC 1-way door ≥3 squad, lightweight RFC để senior approve

**Metric:**
- Median review time: ≤7 ngày
- RFC stale >14 ngày: ≤1
- % incident truy ngược được decision record: ≥90%
- Số RFC superseded: 1-3 (quá 0 = đang học, quá nhiều = chốt vội)

**Rủi ro văn hóa:** "RFC thành hình thức, viết cho có"
**Giảm thiểu:** Đo "% RFC có ≥1 reviewer ngoài team" (leading indicator), phạt RFC theater (viết sau code xong)

---

**10. Principal phản đối mọi lightweight RFC ("phải heavyweight mới chắc chắn"). Phân tích trade-off và đề xuất thỏa hiệp:**

**Phân tích trade-off từ bảng Part 9:**

| Tiêu chí | Heavyweight | Lightweight |
|----------|-------------|-------------|
| Review latency | 10-21 ngày (chậm) | 3-7 ngày (nhanh) |
| Audit trail | Xuất sắc | Tốt |
| Phù hợp khi | Multi-team, 1-way door | 1-2 squad, 2-way door |
| Rủi ro | Paralysis, theater | Quá nhẹ cho change lớn |
| Chi phí vận hành | High (meeting + editing) | Medium |

**Principal đúng ở đâu:**
- 1-way door (protocol, migration) CẦN heavyweight để tránh incident
- Lightweight cho change lớn = cowboy coding

**Principal sai ở đâu:**
- Áp dụng heavyweight cho MỌI thứ = analysis paralysis
- 2-way door (library choice, naming) không cần 21 ngày review
- Cost of delay: lightweight RFC 7 ngày vs heavyweight 21 ngày = 14 ngày chênh lệch × nhiều feature = chậm delivery đáng kể

**Thỏa hiệp test được:**

**Đề xuất:** Tiering dựa trên impact scope + reversibility

**Tiêu chí chứng minh lightweight đủ an toàn:**

1. **Impact scope:**
   - ≥3 squad affected → heavyweight
   - 1-2 squad → lightweight

2. **Reversibility:**
   - 1-way door (khó rollback) → heavyweight
   - 2-way door (feature flag, rollback <15 phút) → lightweight

3. **Test criteria (30 ngày):**
   - Chạy 10 lightweight RFC cho 2-way door
   - Đo: % incident do lightweight RFC gây ra
   - Nếu = 0 → lightweight đủ an toàn cho 2-way door
   - Nếu >0 → xem xét tighten criteria (thêm reviewer, thêm section)

4. **Leading indicator:**
   - % lightweight RFC có ≥1 reviewer ngoài team
   - Nếu ≥80% → quality OK
   - Nếu <80% → cần cải thiện reviewer assignment

**Kết luận:** Principal đúng về nguyên tắc (1-way door cần heavyweight), sai về áp dụng (không phân loại). Thỏa hiệp: tiering rõ ràng + đo metric 30 ngày để validate.

---

### Câu hỏi mở (1 câu)

**11. Thiết kế "decision review retro" hàng tháng:**

**5 câu hỏi cho retro:**

1. **"3 quyết định gần nhất có truy ngược được decision record không?"**
   - Data: % incident có link tới ADR/RFC
   - Target: ≥90%

2. **"Thời gian từ RFC draft đến accepted là bao nhiêu ngày?"**
   - Data: Median review time từ `rfc-health.sh`
   - Target: ≤7 ngày

3. **"Có bao nhiêu RFC stale >14 ngày?"**
   - Data: Count từ `rfc-health.sh`
   - Target: ≤1

4. **"Có bao nhiêu quyết định phải revert trong 60 ngày?"**
   - Data: Count ADR status = "superseded" trong 60 ngày qua
   - Target: 1-3 (quá 0 = đang học, quá nhiều = chốt vội)

5. **"Có bao nhiêu RFC có ≥1 reviewer ngoài team?"**
   - Data: % từ GitHub PR metadata
   - Target: ≥80%

**Data sources:**
- `rfc-health.sh` output (median review time, stale count)
- GitHub PR metadata (reviewer diversity, created_at vs merged_at)
- Incident reports (truy ngược được decision record không?)
- ADR registry (status changes, supersede count)

**Nếu 3 quyết định gần nhất đều phải revert trong 60 ngày:**

**Chẩn đoán:**
- Có thể: (1) chốt vội không đủ alternatives, (2) thiếu data trong Context, (3) không consult đúng người

**Hành động:**

1. **Root cause analysis:**
   - Đọc lại 3 RFC/ADR: có ≥3 alternatives không? Có số liệu trong Context không? Có reviewer từ team affected không?
   - Interview deciders: "Lúc đó thiếu thông tin gì?"

2. **Process changes:**
   - Nếu thiếu alternatives → bắt buộc template có section "Alternatives (≥3)" với cost/risk cho mỗi cái
   - Nếu thiếu data → bắt buộc Context có ≥3 metric (latency, error rate, cost)
   - Nếu thiếu reviewer → CODEOWNERS auto-assign từ team affected, block merge nếu không có

3. **Leading indicator mới:**
   - Thêm metric: "% RFC có ≥3 alternatives" và "% RFC có ≥3 metric trong Context"
   - Target: 100%

4. **Training:**
   - Workshop 1 giờ: "Cách viết Context có số liệu" và "Cách brainstorm alternatives"
   - Pair writing: junior viết RFC, senior review trước khi mở comment window

---

## PART 10 - Hands-on Labs Answer Key

### Lab 1: Viết Design Doc + ADR (45-60 phút)

**Tình huống:** Đội Payment muốn đổi webhook retry từ exponential backoff sang dead-letter queue + manual replay; 2 squad khác consume cùng webhook.

**Answer key - Design Doc mẫu:**

```markdown
# Design Doc: Webhook Retry Strategy - Dead Letter Queue

## TL;DR (5 dòng)
- **Vấn đề:** Exponential backoff hiện tại gây 47 phút delay khi webhook fail, 2 squad consumer không biết status
- **Đề xuất:** Chuyển sang dead-letter queue (DLQ) + manual replay API + notification khi fail
- **Trade-off lớn nhất:** Tăng complexity (cần DLQ infrastructure) nhưng giảm delay từ 47 phút xuống <5 phút
- **Blocked:** Cần 2 squad consumer approve schema change cho DLQ message
- **Timeline:** 2 tuần implement, 1 tuần rollout

## Context & Problem
- **Hiện tại:** Exponential backoff 5 lần, total delay 47 phút khi fail
- **Incident:** 11/11/2024, payment webhook fail, consumer không biết → 47 phút downtime
- **Metric:**
  - p99 retry delay: 47 phút
  - % webhook fail không được notify: 12%/tháng
  - Số squad affected: 3 (Payment + 2 consumer)
- **Root cause:** Consumer không biết webhook fail, chỉ phát hiện khi customer complain

## Goals / Non-Goals

**Goals:**
- Giảm retry delay từ 47 phút xuống <5 phút
- Notify consumer khi webhook fail (real-time)
- Cung cấp manual replay API cho ops team

**Non-Goals:**
- Không thay đổi webhook payload schema (chỉ thêm DLQ)
- Không hỗ trợ automatic retry từ DLQ (manual replay thôi)
- Không build dashboard cho consumer (chỉ notification)

## Alternatives

### Alt 1: Do nothing
- **Cost:** 0
- **Risk:** 12% webhook fail/tháng vẫn không được notify, incident lặp lại
- **Reversibility:** N/A

### Alt 2: Giảm exponential backoff (5 lần → 3 lần)
- **Cost:** 0.5 ngày dev
- **Risk:** Delay giảm từ 47 phút → 15 phút, vẫn quá dài
- **Reversibility:** Dễ (chỉnh config)

### Alt 3: Dead-letter queue + manual replay (CHỌN)
- **Cost:** 2 tuần dev + 1 tuần rollout
- **Risk:**
  - Cần 2 squad consumer approve schema change
  - DLQ infrastructure cần maintain
  - Manual replay cần on-call training
- **Reversibility:** Trung bình (có thể revert về exponential backoff nếu DLQ fail)
- **Mitigation:**
  - Rollback plan: feature flag, revert về exponential backoff trong <15 phút
  - Training: 1 giờ on-call training cho manual replay

## Decision
**Chọn Alt 3 (DLQ + manual replay)** vì:
- Giảm delay từ 47 phút → <5 phút (Alt 2 chỉ giảm xuống 15 phút)
- Consumer được notify real-time (Alt 1 và 2 không có)
- Cost 2 tuần acceptable cho 3 squad affected

**Lý do đánh bại Alt 2:** Alt 2 không giải quyết root cause (consumer không biết fail), chỉ giảm delay

## Risks & Mitigations

**Risk 1:** 2 squad consumer không approve schema change
- **Mitigation:** Meeting riêng với 2 squad, show incident data, get buy-in trước

**Risk 2:** DLQ infrastructure fail
- **Mitigation:** Feature flag, revert về exponential backoff trong <15 phút

**Risk 3:** On-call không biết manual replay
- **Mitigation:** 1 giờ training + runbook

**Rollback plan:**
1. Flip feature flag (turn off DLQ, turn on exponential backoff)
2. Time: <15 phút
3. Notify 2 squad consumer

## Open Questions
- **Q:** DLQ retention policy? (bao lâu thì delete message trong DLQ?)
  - **Owner:** @payment-lead
  - **Deadline:** Day 3 của RFC
```

**Answer key - ADR mẫu:**

```json
{
  "id": "ADR-0048",
  "title": "Webhook Retry Strategy: Dead Letter Queue + Manual Replay",
  "status": "accepted",
  "context": "Exponential backoff gây 47 phút delay khi webhook fail, 2 squad consumer không biết status, 12% webhook fail/tháng không được notify",
  "decision": "Chuyển sang dead-letter queue + manual replay API + notification khi fail",
  "consequences": [
    "Giảm retry delay từ 47 phút xuống <5 phút",
    "Consumer được notify real-time khi webhook fail",
    "Cần maintain DLQ infrastructure",
    "On-call cần training manual replay"
  ],
  "supersedes": null,
  "decidedAt": "2026-12-22",
  "deciders": [
    "@payment-lead(Decided)",
    "@consumer-squad-1(Consulted)",
    "@consumer-squad-2(Consulted)",
    "@platform-team(Informed)"
  ]
}
```

**Rubric chấm Lab 1:**

| Tiêu chí | Đạt (1 điểm) | Không đạt (0 điểm) |
|----------|--------------|-------------------|
| **Design Doc ≤ 2 trang** | ≤ 2 trang A4 | > 2 trang |
| **≥ 3 alternatives** | Có ≥3 alternatives (gồm "do nothing") | < 3 alternatives |
| **Mỗi alternative có cost + reversibility** | Tất cả alternatives có cost + risk + reversibility | Thiếu 1 trong 3 |
| **Non-Goals ≥ 2 mục** | Có ≥2 non-goals, chặn được scope creep | < 2 non-goals hoặc không chặn được scope creep |
| **ADR đủ fields** | Có đủ: status, context, decision, consequences, deciders, decidedAt | Thiếu ≥1 field |
| **Rollback plan cụ thể** | Nêu được bước cụ thể + thời gian <15 phút | Không có rollback hoặc >15 phút |

**Test scope creep:**
- Reviewer cố ý đề xuất: "Thêm dashboard cho consumer đi"
- **Đạt:** Author trỏ vào Non-Goals: "Dashboard là non-goal, sẽ tách RFC riêng"
- **Không đạt:** Author thêm dashboard vào scope

---

### Lab 2: Đo và cải thiện RFC health metric (30-45 phút)

**Starter code - JSON mẫu:**

```bash
cat > /tmp/rfc-mau.json <<'EOF'
[
  {"number": 1,  "created": "2026-10-01T02:00:00Z", "merged": "2026-10-24T02:00:00Z"},
  {"number": 2,  "created": "2026-10-03T02:00:00Z", "merged": "2026-10-11T02:00:00Z"},
  {"number": 3,  "created": "2026-10-05T02:00:00Z", "merged": "2026-10-19T02:00:00Z"},
  {"number": 4,  "created": "2026-10-08T02:00:00Z", "merged": "2026-10-20T02:00:00Z"},
  {"number": 5,  "created": "2026-10-10T02:00:00Z", "merged": "2026-10-16T02:00:00Z"}
]
EOF
```

**Expected output:**

```bash
Số RFC đã merge: 5
Thời gian review trung vị: 12 ngày
RFC > 14 ngày (cảnh báo): 1
```

**Giải thích output:**
- RFC #1: 23 ngày (>14 ngày, cảnh báo)
- RFC #2: 8 ngày
- RFC #3: 14 ngày (không >14, không cảnh báo)
- RFC #4: 12 ngày
- RFC #5: 6 ngày
- Median: sort [6, 8, 12, 14, 23] → index 2 (0-based, floor(5/2)) = **12 ngày**
- RFC > 14 ngày: chỉ RFC #1 (23 ngày) → **1** (RFC #3 đúng 14 ngày nên không tính)

**Phân tích bottleneck (nếu median = 19 ngày như case study):**

**Bottleneck 1:** Thiếu reviewer ngoài team
- **Triệu chứng:** RFC chờ 1 reviewer từ team author, không có perspective khác
- **Root cause:** Không có CODEOWNERS auto-assign reviewer từ team affected
- **Fix:** Setup CODEOWNERS, block merge nếu không có ≥1 reviewer ngoài team

**Bottleneck 2:** Không time-box review
- **Triệu chứng:** RFC open 30+ ngày, không ai dám close
- **Root cause:** Không có staleness SLA, không có bot reminder
- **Fix:** Bot comment day 10, day 14 escalate, auto-close day 21

**Đề xuất thay đổi quy trình:**

```markdown
# RFC Health Improvement Plan

## Baseline (hiện tại)
- Median review time: 19 ngày
- RFC stale >14 ngày: 5
- % RFC có ≥1 reviewer ngoài team: 30%

## Target (sau 30 ngày)
- Median review time: ≤7 ngày
- RFC stale >14 ngày: ≤1
- % RFC có ≥1 reviewer ngoài team: ≥80%

## Changes

### 1. Template + CODEOWNERS
- PR template bắt buộc section: Context, Alternatives, Decision, Rollback
- CODEOWNERS auto-assign reviewer từ team affected
- Block merge nếu không có ≥1 reviewer ngoài team

### 2. Bot reminder
- Day 10: Bot comment "RFC đã 10 ngày, cần approve hoặc phản đối có luận điểm"
- Day 14: Bot escalate "RFC đã 14 ngày, sẽ auto-close day 21 nếu không có decision"
- Day 21: Auto-close với comment "Re-open if needed"

### 3. Tiering
- 1-way door (≥3 squad): Heavyweight RFC, 10-14 ngày
- 2-way door (1-2 squad): Lightweight RFC, 3-7 ngày

## Leading indicator
- % RFC có ≥1 reviewer ngoài team (thay vì chỉ đo lagging metric là median review time)
```

**Rubric chấm Lab 2:**

| Tiêu chí | Đạt (1 điểm) | Không đạt (0 điểm) |
|----------|--------------|-------------------|
| **Script chạy được** | Output đúng 3 số liệu (số RFC, median, stale count) | Script lỗi hoặc output sai |
| **≥ 2 bottleneck truy ngược Part 8** | Nêu ≥2 bottleneck, mỗi bottleneck link tới 1 failure scenario (F1-F6) | < 2 bottleneck hoặc không link tới Part 8 |
| **Baseline → target cụ thể** | Ghi cụ thể: baseline X → target Y (vd: median 19 → ≤7 ngày) | Không có baseline/target hoặc mơ hồ |
| **Leading indicator** | Có ≥1 leading indicator (vd: % RFC có reviewer ngoài team) | Chỉ có lagging metric (median, stale count) |

---

### Lab 3: Decision tiering workshop (20 phút, tùy chọn)

**8 tình huống quyết định - đáp án:**

| # | Tình huống | Tier | Decided |
|---|-----------|------|---------|
| 1 | Chọn library logging nội bộ | 2-door | Team lead |
| 2 | Đổi API contract công khai | 1-door | Principal engineer |
| 3 | Đổi DB schema (migration) | 1-door | Principal engineer |
| 4 | Đổi format log (internal) | 2-door | Senior engineer |
| 5 | Chọn framework frontend | 2-door | Team lead |
| 6 | Đổi message queue (Kafka → RabbitMQ) | 1-door | Principal engineer |
| 7 | Thêm feature flag cho rollout | 2-door | Senior engineer |
| 8 | Đổi authentication protocol (OAuth2 → OIDC) | 1-door | Principal engineer |

**Rubric:**
- ≥ 7/8 đúng = đạt
- Mọi 1-way door đều có plan viết RFC = đạt

---

## Thời gian làm bài

| Part | Thời gian ước lượng |
|------|-------------------|
| Part 12 - 5 câu ngắn | 20-25 phút |
| Part 12 - 3 câu trắc nghiệm | 5-10 phút |
| Part 12 - 2 câu phân tích | 25-30 phút |
| Part 12 - 1 câu mở | 15-20 phút |
| **Tổng Part 12** | **65-85 phút** |
| Lab 1 | 45-60 phút |
| Lab 2 | 30-45 phút |
| Lab 3 | 20 phút |
| **Tổng Labs** | **95-125 phút** |
| **Tổng cộng** | **160-210 phút (2.5-3.5 giờ)** |

---

## Self-check Questions (Câu hỏi tự kiểm tra trong bài)

### Part 2 - Problem First (3 câu hỏi mở đầu)

**1. Vì sao "ai cũng thông báo trên Slack" vẫn không đủ?**

**Đáp án:**
- **Slack = high bandwidth, zero persistence:** Message bị trôi sau 3 ngày, search không ra
- **Async problem:** Người ở timezone khác không thấy message lúc quan trọng
- **Không có audit trail:** Không biết ai đã approve, khi nào decide, lý do gì
- **Ví dụ:** Team B đổi message format, Slack message 3 ngày trước lúc merge → Team A không thấy → incident 47 phút

---

**2. Chuyện gì xảy ra khi quyết định kỹ thuật sống trong đầu 1 người và biến mất sau khi người đó đổi team?**

**Đáp án:**
- **Lossy compression:** Quyết định bị biến dạng qua từng lần truyền miệng
- **Re-litigation cost:** Team mới phải debate lại từ đầu, waste time
- **Incident risk:** Không biết lý do đằng sau quyết định → thay đổi sai, gây incident
- **Ví dụ:** Senior engineer nghỉ việc, team mới không biết vì sao chọn Postgres làm queue → đổi sang Kafka không đúng lúc → system overload

---

**3. Chi phí thực sự của việc không có quyết định được ghi lại là bao nhiêu?**

**Đáp án:**
- **47 phút downtime × conversion rate:** Vd: 47 phút × $1000/phút = $47,000
- **3× maintenance load:** 3 codebase trùng lặp (18,000 LOC) → 3× cost maintain
- **Hàng tuần đào Slack history:** Engineer waste time search Slack, hỏi người cũ
- **Tổng hợp:** $47,000 (incident) + $30,000/năm (3× maintenance) + $5,000 (engineer time) = $82,000+/năm

---

### Part 14 - Completion Criteria (Checklist)

**Học viên tự kiểm tra:**

- ☐ Viết được 1 Design Doc ≤ 2 trang đạt mọi section của Part 5.2
- ☐ Tạo được ADR với đủ fields, demonstrate supersede trên registry (Lab 1)
- ☐ Chạy được rfc-health.sh / jq và đọc đúng 3 metric (Lab 2)
- ☐ Phân loại đúng 8/10 tình huống vào 1-door/2-door + DAI (Lab 3)
- ☐ Trả lời được Assessment 5+3+2+1 mà không cần đáp án mẫu
- ☐ Áp dụng được cho bài sau: dùng RFC framework để chốt quyết định technical debt trong Lesson 49

---

## Notes for Instructors

**Điểm cần lưu ý khi chấm:**

1. **Câu 4 (RFC open 16 ngày):** Chấp nhận nhiều cách xử lý miễn là cite đúng Part 5 (lazy consensus) và Part 8 (F1, F3)
2. **Câu 9 (Lộ trình 30-60-90):** Không cần chính xác từng ngày, quan trọng là có metric cụ thể và rủi ro văn hóa + cách giảm thiểu
3. **Câu 10 (Principal phản đối):** Chấp nhận nhiều thỏa hiệp miễn là có tiêu chí test được (vd: đo % incident sau 30 ngày)
4. **Lab 1:** Focus vào quality của Design Doc (≥3 alternatives, Non-Goals chặn scope creep) hơn là độ dài
5. **Lab 2:** Acceptable nếu học viên không chạy được script nhưng phân tích đúng bottleneck từ Part 8

**Common mistakes:**
- Nhầm ADR và RFC (ADR = kết quả, RFC = process)
- Quên "do nothing" trong alternatives
- Non-Goals quá mơ hồ ("không làm những thứ không cần làm")
- Rollback plan không cụ thể ("revert nếu có vấn đề")
