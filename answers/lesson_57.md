# Answer Key – Lesson 57: SRE & Incident Management – SLI/SLO, Error Budget, P0–P3, Blameless Postmortem

**Stage 05 | Infrastructure & DevOps | Lesson 57**  
**Ngày tạo:** 2026-12-22  
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + PART 10 (labs) + self-check trong bài

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu hỏi ngắn (5 câu)

#### Câu 1: Phân biệt SLI, SLO, SLA; cho ví dụ payment service cho từng cái.

**Đáp án:**

| | SLI | SLO | SLA |
|---|-----|-----|-----|
| **Là gì** | Measurement (số đo) | Target (mục tiêu nội bộ) | Contract (hợp đồng ngoài) |
| **Câu hỏi trả lời** | "Đang bao nhiêu %?" | "Chúng ta hứa bao nhiêu?" | "Nếu vi phạm thì sao?" |
| **Ai dùng** | Dashboard, alert | Eng team, error budget | Legal, customer |
| **Sai làm sao** | Vanity metric | Đặt quá cao → alert fatigue | Breach → tiền/priority |

**Ví dụ payment service:**
- **SLI:** `payment_settlement_success_ratio` = số payment settled / số payment initiated (cửa sổ 5 phút) = 99.87%
- **SLO:** payment path availability ≥ 99.9% rolling 30 ngày (cam kết nội bộ của eng team)
- **SLA:** với merchant lớn: 99.5% hàng tháng; nếu breach → service credits 10–25% phí tháng đó (hợp đồng có legal)

**Điểm mấu chốt:** SLI đo, SLO hứa (nội bộ), SLA kiện (ngoài, có penalty). SLA thường lỏng hơn SLO để team còn dư địa kỹ thuật trước khi vi phạm hợp đồng.

---

#### Câu 2: SLO 99.9% trong 30 ngày rolling cho phép bao nhiêu phút downtime? Tính toán chi tiết.

**Đáp án:**

**Công thức:**
```
budget = (100 - SLO%) / 100 × tổng phút trong window
```

**Chi tiết:**
1. Tổng phút trong 30 ngày = 30 × 24 × 60 = **43.200 phút**
2. Error rate cho phép = 100% − 99.9% = 0.1% = 0.001
3. Downtime budget = 0.001 × 43.200 = **43.2 phút**

**So sánh nhanh:**
- SLO 99.5% / 30d = 0.5% × 43.200 = **216 phút**
- SLO 99.99% / 30d = 0.01% × 43.200 = **4.32 phút**

**Lưu ý rolling:** budget trượt theo từng ngày — không reset đầu tháng, khó "chịu đựng nửa đầu rồi đốt nửa cuối" như calendar window.

---

#### Câu 3: Burn rate = 14.4 nghĩa là gì về thời gian cạn error budget? Vì sao threshold này dùng cho page critical?

**Đáp án:**

**Công thức:**
```
burn rate = (1 - actual_availability) / (1 - SLO)
```

**Burn 14.4 nghĩa là:**
- Đang tiêu budget nhanh **14.4×** so với tốc độ kế hoạch
- Với budget 43.2 phút: nếu giữ nguyên tốc độ thì budget cạn trong ~2 ngày theo tỉ lệ window (30 / 14.4 ≈ 2.08 ngày)
- Tức là **còn ~2 ngày ngân sách reliability** — kịp can thiệp trước khi budget = 0

**Vì sao dùng làm ngưỡng page critical:**
1. **Đủ sớm:** page khi còn ~2 ngày budget → team còn thời gian investigate/fix trước khi freeze deploy
2. **Đủ hiếm:** burn nhẹ (1.3x) không page — tránh alert fatigue; chỉ fast/slow bleed thật sự mới page
3. **Multi-window (Google SRE):** short window (5m) bắt fast burn (deploy lỗi, pool exhaustion) → page ngay; long window (30m/6h) bắt slow bleed (leak tích tụ) → warn
4. **Actionable:** page liên kết trực tiếp với error budget + runbook, không phải informational alert

---

#### Câu 4: Phân biệt mitigation và root cause fix; tại sao phải track cả hai?

**Đáp án:**

| | Mitigation (MTTM) | Root cause fix (MTTR) |
|---|---|---|
| **Là gì** | Khôi phục service cho user (rollback, scale, feature flag) | Sửa nguyên nhân gốc để incident không lặp |
| **Mục tiêu** | Dừng đau ngay | Dừng đau vĩnh viễn |
| **Ví dụ** | Scale pool 500 → 1000, kill bad deploy | Fix cache eviction trong `OrderRepository.findByUserId()` |
| **Thời gian** | Thường phút (47m → 12m target) | Thường ngày/tuần |

**Vì sao phải track cả hai:**
1. **Chỉ track MTTM:** dashboard xanh nhưng recurrence rate cao — incident lặp tuần sau (failure mode 8.7)
2. **Chỉ track root cause:** user đau quá lâu trong khi chờ fix
3. **Công thức thật:** MTTR = thời gian đến root-cause fix; mitigation ≠ resolve
4. **Quy tắc:** reopen incident nếu recurrence < 30 ngày; action item "fix root cause" phải có due date trước khi close

---

#### Câu 5: Severity P0–P3 dựa trên tiêu chí gì? Vì sao không dựa trên "bug to hay nhỏ"?

**Đáp án:**

**Tiêu chí: Impact-based severity** (ảnh hưởng đến customer/business NGAY), không phải cause-based.

| Sev | Ví dụ | Response | Roles |
|-----|-------|----------|-------|
| **P0** | Payment down, data loss, security breach, total outage, checkout fail >50% | Page 24/7, war room | IC + full on-call + eng manager |
| **P1** | Checkout fail >50% user, single region down | Page giờ làm việc | IC + primary on-call + SME |
| **P2** | 1 feature lỗi, degraded latency, có workaround | Ticket trong ngày | on-call, async OK |
| **P3** | Cosmetic, non-urgent, workaround exists | Sprint backlog | team tự assign |

**Vì sao không theo "bug to hay nhỏ":**
- **Bug nhỏ có thể = P0:** lỗi1 dòng làm payment gateway down = P0 (impact lớn)
- **Bug to có thể = P2:** crash toàn cluster nhưng chỉ internal admin tool = P2 (impact nội bộ)
- **Cause-based → blame culture:** "bug của team nào" thay vì "user đau bao nhiêu"
- **Impact-based → nhất quán:** severity calibration hàng quý; postmortem review "severity đúng không?"

---

### B. Câu hỏi tình huống (3 câu)

#### Câu 6: Bạn là IC, alert P1 fire lúc 3h sáng, primary on-call không ack 10 phút. Bạn làm gì từng bước (escalation, war room, timeline, status update)?

**Đáp án:**

**Bước 1 — Escalation theo timer (không chờ "ai đó nhớ"):**
- **Đã >5m chưa ack:** → page **secondary on-call** (WARNING: quá 5m chưa ack)
- **Đến 15m chưa ack:** → escalate **eng manager**
- **Đến 30m chưa ack:** → escalate **VP Eng + mở war room khẩn cấp**
- Tại phút 10: đã page secondary; chuẩn bị sẵn path 15m/30m

**Bước 2 — Declare severity + mở war room:**
- Xác nhận P1 (impact-based: major degraded, business hours page — nhưng vì 3h sáng và payment liên quan có thể cân nhắc nâng P0 nếu payment down)
- Mở war room: Zoom + `#inc-[id]` Slack
- Assign roles ICS: **IC** (bạn, quyết định KHÔNG code), **Scribe** (timeline realtime), **Comms** (status page), **SME** (debug)

**Bước 3 — Timeline (Scribe ghi, UTC):**
```
| Time (UTC) | Event                          | Actor (role)     |
|------------|--------------------------------|------------------|
| 03:00:00   | Alert P1 fires                 | prometheus       |
| 03:05:00   | No ack — page secondary        | escalation timer |
| 03:10:00   | IC declare P1, war room mở     | IC               |
| 03:12:00   | SME bắt đầu triage            | SME              |
...
```
- Ghi **role, không tên cá nhân**; mỗi mốc: ai/vì sao/tín hiệu gì

**Bước 4 — Status update:**
- **Update #1 (trong 15 phút đầu):** user-facing status page + stakeholder template — "Đang investigating degraded checkout, ETA update tiếp theo 15 phút"
- **Update #2 khi resolve:** "Mitigated at HH:MM, root cause investigation ongoing, postmortem trong 48h"
- Comms giữ nhịp update định kỳ (mỗi 15 phút cho P0/P1) — không để vacuum thông tin

**Bước 5 — Mitigate + verify:**
- SME propose fix (rollback/scale/feature flag); IC quyết định
- Verify metrics xanh → declare resolved → tính MTTD/MTTM/MTTR
- Bắt buộc: postmortem trong 48h, template 7 phần, timeline ≥ 8 mốc

**Bài học từ scenario:** escalation policy phải **code được và rehearsed** (quarterly fire drill, liên kết Bài 32) — không phụ thuộc "primary on-call online lúc 3h sáng".

---

#### Câu 7: Team viết postmortem: root cause = "alice deploy lúc 2h mà không review". Bạn phê bình gì và viết lại root cause system-level thế nào?

**Đáp án:**

**Phê bình (3 điểm):**
1. **Blame cá nhân** → giấu lỗi → incident lặp lại; alice giấu near-miss lần sau
2. **Không phải root cause system-level:** "alice forgot" là triệu chứng — câu hỏi đúng là "tại sao SYSTEM cho phép deploy không review lúc 2h?"
3. **5 Whys dễ rơi vào blame:** "vì sao deploy lúc 2h?" → "alice buồn ngủ" → sai hướng

**Viết lại root cause (system-level):**
```
Root cause (system-level):
- Không có required review/CI gate trước production deploy → 
  một engineer có thể push thẳng production bất kỳ lúc nào
- Không có deploy window / change-freeze policy cho giờ cao điểm
- Canary/blue-green chưa bắt buộc → bad deploy lan toàn fleet ngay
- Alert thiếu: không có alert cho regression metrics ngay sau deploy
- Runbook on-call không checklist "kiểm tra recent deploys" khi triage
```

**Contributing factors (không phải "ai sai"):**
- Time pressure (release deadline) → system cho phép shortcut
- Test gap: integration test không cover scenario bị regression
- Guardrail thiếu: không có automatic rollback khi SLO burn ngay sau deploy

**Action items SMART (thay cho "be more careful"):**
- [ ] owner: platform-team, due: +1 tuần: bật required CI review + branch protection cho mọi service
- [ ] owner: sre, due: +2 tuần: auto-rollback khi burn rate > 14.4 trong 10 phút sau deploy
- [ ] owner: backend, due: +1 tuần: thêm checklist "recent deploys" vào runbook triage

**Nguyên tắc:** Accountability nằm ở **action items có owner + deadline**, không ở việc chỉ tên ai sai. Blameless ≠ no accountability.

---

#### Câu 8: Error budget còn 5%, product muốn ship feature quan trọng cho campaign. Bạn trình bày quyết định và phương án backup (canary? feature flag? delayed deploy?)?

**Đáp án:**

**Cách trình bày (không đổ lỗi product, dùng budget language):**

> "Budget policy đã set từ trước: budget < 20% → warn eng manager; budget = 0 → freeze. Hiện còn 5% — **dưới ngưỡng freeze**. Đây là data, không phải sở thích của eng. Nếu product muốn exception, cần eng manager + product head cùng ký và ghi vào risk register."

**Đây là ngôn ngữ chung:** product thấy "chi phí của reliability", eng thấy "quyền ship" — không negotiate lại mỗi incident.

**Quyết định chính:** Theo policy → **FREEZE feature deploy mới**, shift capacity sang reliability fix để hồi budget.

**Phương án backup (nếu campaign bắt buộc phải ship — exception có ký):**

| Phương án | Mô tả | Risk | Khi nào chọn |
|-----------|-------|------|---------------|
| **Canary 1% → 5% → 25%** | Deploy từng bước, theo burn rate real-time | Thấp nhất | Campaign cần lên trong 24–48h |
| **Feature flag** | Deploy code OFF, bật dần cho % user | Thấp — revert = tắt flag, không rollback deploy | Feature tách được khỏi deploy |
| **Delayed deploy** | Lùi sau khi budget hồi (incident fix xong, budget rolling tăng) | Campaign trễ | Budget < 5% và có incident đang mở |
| **Tăng budget temporary** | Không làm — gaming budget là failure mode 8.6 | — | KHÔNG chọn |

**Kèm điều kiện (written, không lời hứa miệng):**
1. Canary dừng ngay nếu burn rate vượt 6x trong cửa sổ 30m
2. On-call được bump priority trong 48h sau exception deploy
3. Postmortem bắt buộc nếu exception deploy gây incident tiêu budget
4. **Điều kiện đảo ngược (unfreeze):** budget rolling > 20% AND 0 incident P0/P1 đang mở → ship bình thường trở lại

**Kết luận:** 5% → FREEZE theo policy; exception chỉ qua canary/flag có guardrail + chữ ký đôi, kèm unfreeze criteria rõ ràng.

---

### C. Câu hỏi phân tích (2 câu)

#### Câu 9: Phân tích: vì sao "dashboard availability 99.9% xanh" có thể đi cùng "user không checkout được"? Liệt kê tối thiểu 3 failure mode của SLI sai.

**Đáp án:**

**Cơ chế (Case mở bài):**
- Availability SLI chỉ đếm `2xx/total` — gateway trả `200 OK` kèm body `{"error":"database connection pool exhausted"}`
- HTTP status = 200 → dashboard ghi "thành công" → SLO xanh → budget không burn
- User: "Đặt hàng thất bại" → support cháy → incident 4 giờ không ai biết metric đang nói dối (~$127k mất)

**Tối thiểu 3 failure mode của SLI sai:**

1. **Vanity metric / đo sai góc nhìn:**
   - Đo request rate, container up, CPU, "không phải 5xx" thay vì user outcome
   - Triệu chứng: support ticket tăng mà availability SLO vẫn xanh
   - **Fix:** SLI = user journey outcome (order success, payment settled, search relevant)

2. **Thiếu correctness SLI (semantic failure):**
   - 200-đèn-xanh-kiểu: transport OK nhưng business logic fail
   - Availability bắt được5xx, không bắt được "200 nhưng sai"
   - **Fix:** thêm SLI correctness (order_created success ratio) bên cạnh availability — như recording rule PART 3.1

3. **SLI definition dễ manipulate / gaming:**
   - Team exclude errors khỏi numerator, đổi definition giữa chừng, mute alert → budget xanh giả
   - **Fix:** SLI definition version-controlled, change needs eng manager review, dashboard public, audit trail

4. **(Bonus) Vanity thứ cấp — alert không actionable:**
   - Alert "CPU cao" không liên kết budget/runbook → không ai hành động
   - **Fix:** alert phải linked error budget + runbook + severity + team

**Bài học:** SLI phải đo **user-perceived success**, không phải "hệ thống không chết". Feedback loop: metric thô → recording rules → SLO → budget → alert → quyết định → postmortem → cải thiện SLI.

---

#### Câu 10: So sánh ad-hoc incident response vs on-call + IC cho team 12 người, product payment, SLA có penalty. Bạn chọn gì và metric nào chứng minh nó hoạt động?

**Đáp án:**

**Chọn: On-call rota + IC (Bảng 2 PART 9) — không do dự.**

**Lý do:**
- **Payment + SLA penalty:** cost of failure cao → ad-hoc "ai rảnh" không đủ
- Team 12 người: đủ người cho rota rõ ràng, không cần dedicated NOC (chi phí cao, chỉ khi SLA penalty rất nặng 24/7)
- **Ad-hoc fail modes:** MTTD random cao, burnout ẩn ("ai cũng lo"), decision quality phụ thuộc người đến sớm, không có IC → 3 team phản ứng khác nhau (NovaPay P0: status page trễ 25 phút, $2.3M stuck)

**So sánh nhanh:**

| Tiêu chí | Ad-hoc | On-call + IC | Dedicated NOC |
|----------|--------|--------------|---------------|
| MTTD | Cao, random | Thấp, dự kiến | Thấp nhất |
| Cost | Thấp (ẩn) | Trung bình | Cao |
| Burnout | Cao | Trung bình (rota rõ) | Thấp cho dev |
| Decision quality | Phụ thuộc người đến sớm | IC có thẩm quyền | Chuyên nghiệp |
| Phù hợp | Team <5, pre-incident | **90% companies, chuẩn Staff+** | SLA penalty 24/7 nặng |

**Metric chứng minh hoạt động (baseline → sau 6 tháng — kiểu NovaPay):**
1. **MTTT (mean time to triage):** giảm (vd 8m) — IC assign nhanh
2. **MTTD:** giảm (25m → 4m) — alert + page đúng người
3. **MTTM:** giảm (47m → 12m) — mitigate có quy trình
4. **% ack < 5m:** đo escalation policy có hiệu lực
5. **Status page update time:** 25m → 3m (Comms role)
6. **Incident recurrence rate:** giảm → postmortem + action items follow-up thật
7. **On-call burnout rate:** không tăng (survey + pages/week) — rota healthy

**Kết luận:** On-call + IC cho payment team; dedicated NOC chỉ khi penalty lớn hơn chi phí. Chứng minh bằng MTTD/MTTM/MTTT↓ + recurrence↓ + burnout không↑.

---

### D. Câu hỏi Staff (1 câu)

#### Câu 11: Công ty bạn mới bắt đầu SRE: 8 services, 4 người eng, 0 runbook. Thiết lập 90-day plan: 3 SLI đầu tiên, error budget policy, severity model, incident process — và 3 metric nào bạn dùng để đo chương trình này thành công?

**Đáp án:**

**Nguyên tắc:** *Process proportional to cost of failure* — 8 services, 4 eng → KHÔNG làm 12 SLO (failure mode Case B). Lightweight nhưng đúng.

**90-day plan:**

**Ngày 1–30 — Foundation:**
- **3 SLI đầu tiên** (chỉ 3, cho service critical nhất — payment path):
  1. **Availability:** `success rate = 2xx+3xx / total` (rolling 5m)
  2. **Latency:** p95 < 500ms (histogram_quantile)
  3. **Correctness:** order/payment success ratio (bắt 200-đèn-xanh)
- SLI definition version-controlled, eng manager review khi đổi
- **Error budget policy 1 trang:**
  - SLO 99.9%/30d = 43.2 phút (service Tier 1); Tier 2: 99.5%
  - Budget > 20% → ship; < 20% → warn manager; = 0 → freeze deploy
  - Exception: ký eng manager + product head, ghi risk register
- **Severity model impact-based** (bảng P0–P3 PART 5.3) + ack SLA 5m/15m/30m ghi vào runbook

**Ngày 31–60 — Detect & Respond:**
- Recording rules + multi-window burn-rate alerts (14.4 critical, 6 warning)
- Mọi alert: runbook link + severity + team (0 loitering alert)
- **Incident process:** ICS roles (IC/Scribe/Comms/SME), IC không code; incident channel template
- **2 runbook đầu tiên:** pool exhaustion + bad-deploy rollback
- Weekly: 1 incident simulation nhẹ (tabletop, 15 phút)

**Ngày 61–90 — Learn & Scale:**
- Blameless postmortem template 7 phần; action items vào sprint board với owner + due
- Quarterly fire drill (P1 full drill 60–90 phút — Lab 57.2)
- Alert review monthly: loitering = delete or fix
- On-call health metric bắt đầu track; rotate rõ ràng, "no page for P3"
- Tier classification 8 services (Template B PART 11.10) — service mới classify trong 1 tuần

**3 metric đo chương trình thành công:**

| Metric | Baseline (ngày 0) | Target (ngày 90) | Cách đo |
|--------|-------------------|-------------------|---------|
| **1. % services có SLO defined + alert** | 0% | ≥ 80% (6/8 critical services) | SLO registry audit |
| **2. MTTD trung bình của incident** | (chưa đo — ad-hoc) | < 15 phút; % alert có runbook = 100% | Alert timestamp → declare |
| **3. Postmortem action item completion rate** | 0% (chưa có process) | ≥ 80%, 0 item open > 14 ngày | Action item tracker (owner + due) |

**Metric phụ (health check):** on-call burnout survey; pages/week; % ack < 5m.

**Không đo:** "số lượng postmortem" (khuyến khích postmortem rác) — đo **recurrence rate** thay.

**Kết luận:** 3 SLI đúng > 12 SLO noise; policy 1 trang không negotiate mỗi incident; 90 ngày = foundation → detect → learn, đo bằng SLO coverage + MTTD + action item completion.

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 57.1 — "Error Budget Calculator + Burn Alert" (45–60 phút)

**Mục tiêu:** Tự tay tính budget, cấu hình alert, chứng minh alert fire đúng lúc.

**Gợi ý đáp án:**

**Bước 1 — 3 SLI definition (PromQL):**
```yaml
# Availability (2xx+3xx — KHÔNG phải "không phải 5xx")
- record: job:sli_availability:ratio_rate5m
  expr: |
    sum(rate(http_requests_total{code=~"2..|3.."}[5m]))
    / sum(rate(http_requests_total[5m]))

# Latency p95
- record: job:sli_latency_p95:rate5m
  expr: histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le))

# Correctness (bắt 200-đèn-xanh)
- record: job:sli_correctness:ratio_rate5m
  expr: |
    sum(rate(order_created_total{status="success"}[5m]))
    / sum(rate(order_created_total[5m]))
```

**Bước 2 — Tính budget:**
```
99.9% / 30d: 0.001 × 43200 = 43.2 phút
99.5% / 30d: 0.005 × 43200 = 216 phút
burn rate = (1 - actual) / (1 - SLO)
```
Chạy `npx tsx error-budget.ts` (PART 3.4) → expected: budget 43.2 phút, các case SHIP/INVESTIGATE/FREEZE đúng.

**Bước 3 — Deploy recording rules** vào Prometheus docker (PART 3.1), verify:
```bash
curl -s 'http://localhost:9090/api/v1/query?query=job:sli_availability:ratio_rate5m'
```

**Bước 4 — Alerts (PART 3.2):**
- `ErrorBudgetBurnRateHigh`: burn > 14.4 (5m window), for 5m, severity critical, runbook link
- `ErrorBudgetBurnRateMedium`: burn > 6 (30m), for 15m, warning
- `ErrorBudgetLow`: remaining < 20%, for 30m, notify eng manager
- **0 loitering alert:** mọi alert có runbook + severity + team

**Bước 5 — Chaos test:** k6 script 2% error rate trong 60 phút → observe burn rate tăng → `ErrorBudgetBurnRateHigh` fire.

**Bước 6 — Error budget report 1 trang:** còn bao nhiêu, quyết định (ship/freeze/invest), justification, **điều kiện đảo ngược** (khi nào unfreeze).

**Verify bằng promtool:**
```bash
promtool test rules tests/sli_alerts_test.yml   # → SUCCESS
```

**Acceptance criteria:**
- ✅ 3 SLI PromQL trả đúng kết quả với mock data (`curl /api/v1/query`)
- ✅ Script budget output đúng 43.2 phút cho 99.9%/30d
- ✅ Alert `ErrorBudgetBurnRateHigh` fire trong < 6 phút khi burn vượt 14.4
- ✅ Report nêu quyết định + lý do + điều kiện đảo ngược
- ✅ 0 alert loitering (mọi alert có runbook + severity + team)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 45% | SLI đúng, budget đúng, alert fire đúng lúc |
| **Performance** | 25% | Alert fire < 6 phút, multi-window hoạt động, 0 false page cho burn nhẹ |
| **Code quality** | 30% | PromQL sạch, rules version-controlled, report rõ ràng, 0 loitering alert |

**Điểm chi tiết:**
- **Functional (45%):**
  - 15%: 3 SLI query đúng (availability/latency/correctness) với mock data
  - 15%: Budget calculator đúng 43.2 phút + burn rate đúng
  - 15%: Alert fire đúng ngưỡng (14.4/6/20%) và không fire cho burn 1.3

- **Performance (25%):**
  - 10%: `ErrorBudgetBurnRateHigh` fire < 6 phút (promtool test)
  - 10%: Multi-window phân biệt fast burn vs slow bleed
  - 5%: Dashboard SLI cập nhật ≤ 15s (interval recording rule)

- **Code quality (30%):**
  - 10%: Rules YAML sạch, có comment giải thích, successful = 2xx+3xx
  - 10%: Mọi alert có runbook_url + severity + team label
  - 10%: Report 1 trang có quyết định + unfreeze criteria, không vague ("be careful")

---

### Lab 57.2 — "Fire Drill: P1 Incident + Blameless Postmortem" (60–90 phút, nhóm 3–4 người)

**Mục tiêu:** Mô phỏng incident end-to-end với vai IC/Scribe/Comms/SME, viết postmortem.

**Gợi ý đáp án:**

**Bước 1 — Setup:**
- Service demo (Node/Python + Prometheus metrics) hoặc docker-compose
- Seed: `python3 seed_pool_exhaustion.py` — giữ 500 connection slots → checkout fail 200-OK-style (nối lesson 56 thundering herd)

**Bước 2 — Roles (nhóm 3–4):**
- **IC:** quyết định, prioritize, communicate — **KHÔNG code**
- **Scribe:** timeline realtime UTC, mỗi mốc: role/ai, gì, vì sao
- **SME:** debug, propose fix
- **Comms:** status page draft 2 lần (15m + resolve)
- (1 người kiêm 2 role OK, nhưng IC không vừa code vừa chỉ huy)

**Bước 3 — Chạy drill:**
- Start timer; IC triage → **P1** (checkout degraded, workaround partially)
- SME debug (pool 500/500 → hypothesis memory leak cache)
- Scribe ghi timeline; Comms gửi status update #1 trong 15 phút

**Bước 4 — Mitigate:**
- Scale pool 500 → 1000 + kill bad deploy (hoặc feature flag)
- Ghi rõ **thời gian mitigation vs total time**

**Bước 5 — Resolve:**
- Verify checkout success ratio về ~99.7% → declare resolved → dừng timer
- Tính: **MTTD** (alert → declare), **MTTT** (declare → triage xong), **MTTM** (declare → mitigate), **MTTR** (hết incident)

**Bước 6 — Postmortem (template PART 3.3):**
1. Summary (severity, duration, impact, detected by)
2. Impact (user, revenue — số liệu)
3. **Timeline ≥ 8 mốc UTC, chỉ nêu role không nêu tên cá nhân**
4. Root cause system-level (KHÔNG "dev quên test")
5. Contributing factors (runbook thiếu, alert sai, test gap)
6. What went well
7. **≥ 3 action items SMART** (owner + due + measurable)

**Ví dụ timeline đạt yêu cầu:**
```
| 14:23:00 | Alert ErrorBudgetBurnRateHigh fires | prometheus |
| 14:23:15 | Acked, declare P1 | primary on-call → IC |
| 14:25:00 | War room mở | IC + SME + Scribe + Comms |
| 14:31:00 | Status page update #1 | Comms |
| 14:52:00 | Root cause hypothesis: DB conns 500/500 | SME |
| 15:10:00 | Mitigate: pool 500→1000 + kill bad deploy | SME |
| 15:25:00 | Verify: checkout success 99.7% | IC |
| 15:45:00 | Declare resolved | IC |
| 16:37:00 | Postmortem draft xong | Scribe + IC |
```

**Ví dụ root cause system-level:**
> Memory leak trong `OrderRepository.findByUserId()` — query cache không evict, trigger bởi traffic 2x → pool connections cạn kiệt. **System-level factors:** không có alert `db_pool_active_connections > 80%`; không có integration test pool-exhaustion; SLI chỉ đo availability 2xx, thiếu correctness.

**Ví dụ action items SMART:**
- [ ] owner: backend-team, due: 2024-12-18: add alert `db_pool_active_connections > 80%` max
- [ ] owner: backend-team, due: 2024-12-20: fix cache eviction + integration test pool-exhaustion
- [ ] owner: sre, due: 2024-12-22: thêm SLI correctness vào dashboard

**Bước 7 — Debrief 15 phút:** điều gì hoạt động, vai nào unclear, alert nào missing.

**Acceptance criteria:**
- ✅ Timeline ≥ 8 dòng, timestamp UTC, không nêu tên cá nhân (chỉ role)
- ✅ Root cause level hệ thống, không "human error"
- ✅ ≥ 3 action items: owner + due date + measurable outcome
- ✅ MTTD < 10 phút, mitigation ghi rõ; drill fail → action item "fix SLI/alert"
- ✅ Runbook incident type này tồn tại, desk-check được (1 người follow không hỏi)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 45% | Drill chạy đúng vai, timeline đủ, postmortem đạt template |
| **Performance** | 25% | MTTD < 10p, status update ≤ 15p, roles rõ ràng |
| **Code quality** | 30% | Action items SMART, root cause system-level, runbook usable |

**Điểm chi tiết:**
- **Functional (45%):**
  - 15%: Timeline ≥ 8 mốc UTC, chỉ role (không tên)
  - 15%: Root cause system-level + contributing factors
  - 15%: ≥ 3 SMART action items (owner, due, measurable)

- **Performance (25%):**
  - 10%: MTTD < 10 phút; MTTM ghi rõ
  - 10%: Status page update #1 trong 15 phút đầu + update lúc resolve
  - 5%: Escalation policy chạy được (ack 5m → secondary 15m → manager 30m)

- **Code quality (30%):**
  - 10%: Postmortem 7 phần đầy đủ, 1 item "what went well"
  - 10%: Runbook desk-check được (không cần hỏi khi follow)
  - 10%: Debrief ghi rõ vai unclear + alert missing → thành action item

---

### Lab 57.3 (tùy chọn, stretch) — "Quarterly Reliability Report" (30 phút)

**Mục tiêu:** Viết báo cáo reliability cho stakeholder (product, eng manager).

**Gợi ý đáp án:**
- Tổng hợp 90 ngày: availability actual vs SLO, error budget burn chart, incident count by severity, top 3 action item status
- Recommendation: raise/lower SLO, freeze feature, invest in X
- **1 trang, non-engineer đọc hiểu được quyết định**
- Chart burn rate 90 ngày (Grafana screenshot hoặc Mermaid xychart)
- Nêu 1 trade-off đã chọn (vd: giữ 99.9% thay vì 99.99%, vì cost — Bảng 1 PART 9)

**Acceptance:**
- ✅ 1 trang, non-engineer hiểu quyết định
- ✅ Có chart burn rate 90 ngày
- ✅ Nêu rõ 1 trade-off + lý do

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Số liệu đúng, chart có, recommendation có basis |
| **Performance** | 20% | 1 trang, đọc < 3 phút, non-engineer hiểu |
| **Code quality** | 30% | Trade-off nêu rõ, giả định ghi rõ, không vague |

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian:** 135–195 phút

**Phân bổ:**
- **PART 1-2 (Learning Objectives + Problem First):** 10 phút
- **PART 3 (Runnable Code First):** 25 phút
- **PART 4-5 (First Principles + Deep Technical):** 30 phút
- **PART 6-9 (Visual + Real-World + Failure + Trade-offs):** 25 phút
- **PART 10 (Labs):** 105–150 phút (làm 2/3 labs)
- **PART 11-12 (Staff + Assessment):** 25 phút
- **PART 13-14 (Flashcards + Summary):** 10 phút

**Labs:**
- Lab 57.1: 45–60 phút
- Lab 57.2: 60–90 phút (nhóm 3–4)
- Lab 57.3 (stretch): 30 phút

**Recommendation:** Làm Lab 57.1 + 57.2 (105–150 phút), bỏ Lab 57.3 nếu không có thời gian. Lab 57.2 bắt buộc nhóm — nếu học đơn lẻ, thay bằng tabletop walkthrough timeline.

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm tra riêng** — PART 12 (11 câu assessment) + Completion Criteria (PART 14) đã cover toàn bộ kiến thức.

**Flashcards (PART 13):** 10 flashcards — dùng để ôn tập nhanh sau khi học xong (SLI/SLO/SLA, 43.2 phút, burn 14.4, multi-window, P0/P1, IC role, blameless, SMART, freeze policy, MTTD/MTTM/MTTR).

**Completion Criteria (PART 14):**
- ✅ Giải thích SLI/SLO/SLA bằng ví dụ payment service, không cần tài liệu
- ✅ Tính đúng error budget 43.2 phút cho 99.9%/30d; giải thích burn rate 14.4
- ✅ Viết PromQL recording rules cho availability + burn rate; alert fire đúng trong drill
- ✅ Phân loại 4 incident scenario vào P0–P3 impact-based (chạy được SeverityClassifier.java)
- ✅ Viết postmortem ≥ 8 timeline events, system-level root cause, ≥ 3 SMART action items (Lab 57.2)
- ✅ Trả lời được câu 6–8 (escalation, blame rewrite, budget decision) không cần tài liệu
- ✅ Nêu 3 failure mode SLI sai và biện pháp (câu 9)
- ✅ Trả lời đúng ≥ 8/11 câu assessment
- ✅ Nhớ ≥ 8/10 flashcards

---

**Kết thúc Answer Key – Lesson 57**
