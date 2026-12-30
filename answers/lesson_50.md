# Answer Key — Lesson 50: Engineering Mentorship and Team Growth

> Nguồn: `lessons/stage-07/lesson_50.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Phân biệt explicit / procedural / tacit knowledge. Tại sao mentorship tập trung vào tacit? Cho ví dụ tacit knowledge trong payment domain.**

**Đáp án: (b)** — Tacit = judgment/instinct, không truyền được bằng tài liệu → cần tương tác trực tiếp.

**Giải thích:**
- **Explicit**: docs, ADR, code comments — truyền bằng đọc.
- **Procedural**: playbook, review rubric, quy trình deploy — truyền bằng pairing + checklist.
- **Tacit**: judgment khi incident ("service này hay nổ ở đây"), "smell" của code xấu, cách trade-off dưới áp lực — **chỉ truyền qua observation + feedback + practice**.

**Ví dụ tacit trong payment domain:**
- Khi nào nên reject transaction vs retry (kinh nghiệm từ incident history).
- Nhận biết "smell" của PCI scope leak trước khi audit phát hiện.
- Judgment khi chọn idempotency key strategy (hash vs UUID vs business key) dựa trên pattern traffic thực tế.
- "Cái này có smell" khi nhìn PR sửa ledger — mentor phải nói thành tiếng suy nghĩ của mình (modeling).

Tài liệu truyền lớp 1; quy trình truyền lớp 2; **lớp 3 chỉ truyền qua tương tác trực tiếp** — đó là lý do mentorship không thể thay bằng wiki hay course.

---

**Câu 2 — Giải thích bus factor và cách mentorship thay đổi nó. Trong skills matrix PART 3, tại sao bus factor trước = 1 dù team có 2 người level ≥ 3 ở ledger?**

**Đáp án: (b)** — Bus factor = số người phải nghỉ việc để project đình trệ; bottleneck là skill có ít owner nhất (idempotency chỉ 1 người ≥3).

**Giải thích:**
- Bus factor = **min** số owner qua mọi critical skill, không phải average.
- Trong PART 3: `ledger` có An (4) + Binh (3) = 2 owner; `settlement` có 2; `pci` có 2; nhưng `idempotency` chỉ An ≥3 (Binh mới level 2), `observability` cũng chỉ An ≥3 → **min = 1**.
- Mentorship thay đổi bus factor bằng cách nâng level của nhiều người qua các skill bottleneck → sau 90 ngày, bus factor tăng từ 1 → 3 (như output PART 3).

**Bài học:** team nhìn "khá xanh" ở phần lớn cột vẫn có thể đang đứng trên một cột bottleneck duy nhất — đo bus factor theo min, không theo average.

---

**Câu 3 — Mô tả vòng GROW trong 1:1 và tại sao nó khác status update.**

**Đáp án: (b)** — GROW = Goal, Reality, Options, Will — tập trung development của mentee (goal, reflection, commitment); status update tập trung task progress.

**Giải thích chi tiết 4 bước:**
1. **Goal** (G): "Tuần này em muốn đạt gì?" — mentee tự đặt mục tiêu phát triển.
2. **Reality** (R): "Hiện tại đang ở đâu? Đã thử gì?" — mentee tự đánh giá + đưa evidence.
3. **Options** (O): "Còn cách nào khác không?" — mentor buộc mentee liệt kê ≥2 cách, không đưa lời khuyên ngay.
4. **Will** (W): "Em cam kết làm gì trước lần sau?" — 1–2 commitment cụ thể, có deadline.

**Khác status update:**
- Status update hỏi "task xong chưa?" (task-centric); GROW hỏi "em phát triển gì?" (mentee-centric).
- Pre-work: mentee gửi agenda + 1 win + 1 blocker → ownership thuộc về mentee.
- Anti-pattern phổ biến: mentor chuẩn bị hết agenda → mentee thụ động → GROW biến thành status update trá hình.

---

**Câu 4 — Nêu 4 anti-pattern mentorship và triệu chứng nhận diện từng cái.**

**Đáp án: (b)** — Mỗi anti-pattern kèm ≥1 tín hiệu quan sát được.

**4 anti-pattern + triệu chứng:**

| Anti-pattern | Triệu chứng quan sát được |
|---|---|
| **Mentor làm hộ** ("just give me the answer") | Mentee hỏi tăng, tự chủ giảm; PR mang dấu phong cách của mentor; mentee không thể giải thích quyết định của mình. |
| **1:1 = status update** | Agenda toàn task/roadmap, 0 câu về growth; mentee không gửi pre-work; meeting kết thúc không có commitment. |
| **Growth plan chết** | Plan cuối cùng update từ tháng 1; KR không ai review; không có checkpoint 30/60/90. |
| **Mentor burnout** | 1:1 bị cancel liên tục; mentor nhận 6+ mentee; completion rate < 80%. |
| **Learned helplessness** | Mentee hỏi mọi thứ trước khi thử; không có "đã thử gì rồi?" trước khi nhận câu trả lời. |
| **Favoritism** | Chỉ 1–2 người được stretch assignment; skills matrix không công khai. |

**Cách phát hiện sớm:** 1:1 completion rate, pulse survey ("Tôi có người giúp tôi phát triển không?"), attrition của high-potentials, knowledge concentration (bus factor tính bằng code).

---

**Câu 5 — Giải thích 70-20-10 và implications cho design program mentorship.**

**Đáp án: (b)** — 70% on-the-job, 20% social (người khác), 10% formal → budget 100% cho course chỉ chạm 10% nguồn học; phải maximize stretch + pairing.

**Giải thích:**
- **70% on-the-job**: học từ stretch assignment, incident handling, on-call, code review có teaching intent.
- **20% social**: học từ người khác qua pairing, mentoring, tech talk, guild.
- **10% formal**: course, book, certification.

**Implications cho design program:**
- Budget 100% cho external course = chỉ chạm 10% nguồn học → **lãng phí**.
- Program phải **maximize 70%** (stretch assignment, delegation ladder) và **20%** (pairing, review rubric, teach-back).
- Formal training chỉ dùng cho **gap cụ thể** (kỹ năng mới, certification) — không phải default.
- Đo hiệu quả: không hỏi "đã học bao nhiêu course" mà hỏi "bao nhiêu stretch assignment đã hoàn thành, bao nhiêu PR có teaching comment".

---

### Phần B — 3 câu phân tích tình huống

**Câu 6 — Mentee plateau 2 quý liên tiếp — phân tích nguyên nhân và đề xuất plan can thiệp cụ thể với milestone đo được.**

**Phân tích nguyên nhân (4 khả năng):**

1. **Task không đủ thách thức**: mentee đã master current scope, cần stretch assignment mới.
2. **Feedback không cụ thể**: mentor chỉ nói "cần cải thiện" không chỉ ra hành vi cụ thể + evidence.
3. **Psychological safety thấp**: mentee sợ nói "tôi không biết" → không nhận được help đúng lúc.
4. **Personality mismatch**: mentor và mentee không hợp style (ví dụ: mentor quá directive, mentee cần autonomy).

**Plan can thiệp (90 ngày, milestone đo được):**

| Tuần | Hành động | Milestone đo được |
|---|---|---|
| 1–2 | **Diagnostic 1:1**: hỏi sâu "em thấy challenge nhất là gì?", "feedback nào em thấy không rõ?", "em có muốn đổi mentor không?" | Mentee viết self-assessment 1 trang; mentor ghi nhận 3 điểm mù. |
| 3–4 | **Đổi task type**: giao stretch assignment mới (ví dụ: design 1 RFC, lead 1 incident post-mortem) | Mentee submit 1 RFC được review; mentor không viết hộ. |
| 5–8 | **Feedback cụ thể theo hành vi**: mỗi review 1 câu "tại sao" + evidence ("PR này thiếu test cho nhánh X vì Y"); mentor xin feedback về mình mỗi 2 tuần | Mentee có thể giải thích quyết định của mình trong design review; mentor nhận ≥2 feedback từ mentee. |
| 9–12 | **Teach-back**: mentee trình bày lại cho team về chủ đề mới học; mentor quan sát, không tham gia | Mentee lead 1 tech talk 30 phút; Q&A từ team ≥3 câu. |
| 13 | **Reassessment**: so skills matrix trước/sau, quyết định graduate hay plan tiếp | Bus factor cá nhân tăng ≥1 level ở ≥2 skill; mentee tự đánh giá confidence ≥7/10. |

**Nếu vẫn plateau sau 90 ngày**: đổi mentor (mismatch là data, không phải lỗi cá nhân); hoặc điều chỉnh kỳ vọng (có thể mentee đã đạt ceiling hiện tại, cần promotion trước khi tiếp tục growth).

---

**Câu 7 — Mentor burnout sau khi nhận 8 mentee — đề xuất redesign dựa trên bandwidth model và các metrics cần theo dõi.**

**Phân tích:**
- Bandwidth model: mỗi mentee cần **2–4 giờ/tháng** attention thật (1:1 30–60 phút/1–2 tuần + pairing + review có teaching intent).
- 8 mentee × 3h = **24h/tháng** → vượt bandwidth tối ưu (cap 3–5 mentee).
- Hệ quả: 1:1 completion rate giảm, quality giảm âm thầm trước khi burnout lộ.

**Redesign (dựa trên bandwidth model):**

1. **Cap 3–5 mentee ngay lập tức**: giảm từ 8 → 5 (ưu tiên high-potential + mentee cần nhất).
2. **Rotation**: 3 mentee cũ được chuyển sang mentor khác (senior khác trong team); mentor cũ giữ 5 mentee nhưng giảm frequency (1:1 mỗi 3 tuần thay vì 2 tuần).
3. **Leverage O(1)**: thay vì 1:1 cho mọi thứ, dùng **guild/tech talk** cho kiến thức phổ biến (ví dụ: payment domain overview → 1 tech talk cho 10 người thay vì 10 lần 1:1).
4. **Documented playbooks**: procedural knowledge thành checklist → mentor không phải nói lại (ví dụ: onboarding checklist, review rubric).
5. **Training the trainers**: Staff train senior cách mentor → multiplier; senior chạy cho team mình, mentor cũ chỉ mentor các senior.

**Metrics theo dõi để phát hiện sớm:**

| Metric | Target | Detection signal |
|---|---|---|
| **1:1 completion rate** | ≥90% | <80% → burnout risk |
| **Mentee engagement** (số câu hỏi chủ động/tuần) | Tăng dần | Giảm → mentee thụ động, mentor không tạo safety |
| **Mentor context switching** (số 1:1/ngày) | ≤3 | >3 → calendar fragmentation, quality giảm |
| **Pulse survey** ("Tôi có người giúp tôi phát triển không?") | ≥80% yes | <70% → program failure |
| **Attrition của high-potentials** | <5%/năm | >10% → lagging indicator nặng nhất |

**Nguyên tắc:** mentoring là **capacity cố định** trong planning (10–20%, như tech debt budget), không phải "nếu còn giờ". Delivery pressure kill mentoring → phải bảo vệ slot.

---

**Câu 8 — Team có skills matrix đẹp nhưng bus factor vẫn = 1 — phân tích tại sao và cách validate bằng dữ liệu khách quan.**

**Phân tích nguyên nhân (3 khả năng):**

1. **Skills matrix sai (self-assessment bias)**: engineer tự đánh giá level cao hơn thực tế → matrix nhìn "xanh" nhưng không phản ánh reality.
2. **Knowledge không thực sự transfer**: mentee học được procedural knowledge (checklist, playbook) nhưng không có tacit knowledge (judgment khi incident) → vẫn cần mentor khi có sự cố.
3. **Ownership concentration**: nhiều người có level ≥3 nhưng chỉ 1 người **thực sự on-call độc lập** cho service critical → bus factor = 1 vì chỉ 1 người có thể handle incident mà không escalate.

**Cách validate bằng dữ liệu khách quan:**

| Dữ liệu khách quan | Cách đo | Ý nghĩa |
|---|---|---|
| **Incident participation** | Đếm số lần mỗi engineer tham gia incident post-mortem, đưa ra quyết định | Người thực sự hiểu service = người tham gia incident, không phải người tự đánh giá level cao |
| **On-call independence** | Số ca on-call mỗi người handle mà không cần escalate | Nếu chỉ 1 người handle độc lập → bus factor = 1 dù matrix nói 3 người level ≥3 |
| **Review quality** | Tỷ lệ PR đúng (theo rubric) khi engineer đó review | Review đúng = hiểu sâu; review sai = chỉ biết bề mặt |
| **Rotation history** | Số lần engineer được pair/rotate qua service critical | Nếu chỉ 1 người được pair nhiều → knowledge concentration |
| **Teach-back** | Mentee trình bày lại cho team về service → Q&A từ team | Nếu mentee không trả lời được → knowledge không transfer |

**Ví dụ cụ thể:**
- Skills matrix nói: An (4), Binh (3), Chi (3) đều level ≥3 ở `ledger` → bus factor = 3.
- Thực tế: chỉ An on-call độc lập cho `ledger`; Binh và Chi chỉ pair với An, chưa tự handle incident → **bus factor thực = 1**.
- Validate: đếm số incident `ledger` mỗi người handle độc lập trong 6 tháng → An: 12, Binh: 0, Chi: 1 (nhưng escalate ngay).

**Fix:**
- Bắt buộc **on-call rotation**: mỗi người level ≥3 phải on-call độc lập ≥2 ca sạch (không escalate).
- **Teach-back** sau mỗi pairing: mentee trình bày lại cho team → nếu không trả lời được Q&A → chưa transfer.
- **Reassess skills matrix** mỗi quý bằng dữ liệu khách quan (incident, on-call, review), không phải self-assessment.

---

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế mentorship program cho team 20 người với 3 service critical, budget 10% time.**

**Context:**
- Team 20 engineers: 4 senior, 8 mid, 8 junior.
- 3 service critical: payment ledger, settlement, PCI key management.
- Budget: 10% time = 2 người full-time equivalent (FTE) cho mentoring.

**Design:**

**1. Architecture (3 lớp — Part 5):**
- **Lớp Org**: career ladder rõ ràng (level 0–4), calibration promotion công bằng, metrics dashboard (bus factor, 1:1 completion, promotion rate).
- **Lớp Team**: 1:1 cadence 2 tuần/lần, pairing rotation 6 tuần/lần, code review rubric có teaching intent, tech talk hàng tháng.
- **Lớp Individual**: growth plan 90 ngày SMART cho mỗi mentee, stretch assignment, feedback loop kín.

**2. Mentee:mentor ratio (bandwidth model):**
- 4 senior × cap 3–5 mentee = 12–20 slots.
- 20 engineers − 4 senior = 16 mentee → 4 senior × 4 mentee = 16 slots (vừa đủ).
- Mỗi senior: 4 mentee × 3h/tháng = 12h/tháng = **3h/tuần** (vừa trong budget 10% time = 4h/tuần).

**3. Cadence:**
- **1:1**: 30 phút, 2 tuần/lần (4 senior × 4 mentee × 2 lần/tháng = 32 sessions/tháng = 16h).
- **Pairing rotation**: 6 tuần/lần, mỗi senior pair với 1 mentee khác nhau (tránh bias).
- **Tech talk**: hàng tháng, 1 senior trình bày về service critical (leverage O(1)).
- **Design review**: mỗi RFC có 1 junior trình bày lại (teach-back).

**4. Metrics:**

| Metric | Target | Data source | Tần suất |
|---|---|---|---|
| Bus factor top 3 service | ≥3 | skills matrix code (Part 3) | quarterly |
| 1:1 completion rate | ≥90% | calendar/event log | monthly |
| Promotion rate (junior → mid, mid → senior) | ≥20%/năm | HR data | yearly |
| On-call independence (junior handle độc lập) | ≥50% sau 6 tháng | on-call log | quarterly |
| Pulse survey ("có người giúp phát triển") | ≥80% yes | survey | quarterly |

**5. Risk playbook:**

| Failure | Detection signal | Fix |
|---|---|---|
| Mentor burnout | 1:1 completion < 80% | Cap 3–5, rotation, giảm mentee |
| Mentee plateau | 2 quý không đổi level | Đổi task type, đổi mentor, teach-back |
| Knowledge concentration | Bus factor = 1 dù matrix đẹp | Validate bằng on-call/incident data |
| Favoritism | Stretch chỉ cho 1–2 người | Rotation có chủ đích, matrix công khai |

**6. Budget 10% time allocation:**
- 1:1: 16h/tháng = 4h/tuần (4 senior × 1h/tuần).
- Pairing: 8h/tháng = 2h/tuần (4 senior × 30 phút/tuần).
- Tech talk + design review: 4h/tháng = 1h/tuần.
- **Tổng**: 7h/tuần = **17.5%** (vượt 10% → điều chỉnh: giảm pairing xuống 1h/tuần, tech talk 2 tuần/lần → 10% vừa đủ).

---

**Câu 10 — Thiết kế hệ thống đo lường mentorship effectiveness cho 100 engineers, tránh vanity metrics.**

**Context:**
- 100 engineers: 10 staff, 30 senior, 60 mid/junior.
- Cần đo hiệu quả mentorship program, tránh vanity metrics (số course hoàn thành, số 1:1 tổ chức).

**Data model:**

```typescript
interface MentorshipRecord {
  menteeId: string;
  mentorId: string;
  startDate: Date;
  endDate?: Date;
  growthPlan: {
    objective: string;
    keyResults: KeyResult[]; // SMART: target + unit + baseline
  };
  activities: Activity[]; // 1:1, pairing, stretch, on-call
  skillsMatrix: SkillCell[]; // trước/sau
  feedback: Feedback[]; // 2 chiều, cụ thể theo hành vi
}

interface Activity {
  type: "1:1" | "pairing" | "stretch_assignment" | "on_call" | "tech_talk";
  date: Date;
  duration: number; // giờ
  outcome?: string; // ví dụ: "mentee lead design review"
}

interface KeyResult {
  statement: string;
  target: number;
  unit: string;
  baseline: number;
  current: number;
}
```

**Collection method:**
- **Event log** (như Part 3 Code 2): mọi activity ghi vào append-only log (idempotent theo sessionId).
- **Skills matrix update**: mỗi quý, reassess bằng dữ liệu khách quan (incident, on-call, review quality), không phải self-assessment.
- **Feedback**: 1:1 notes + growth plan notes (artifact, không phải verbal).
- **Pulse survey**: quarterly, 3 câu (Gallup Q12 style).

**Dashboards (3 level):**

| Level | Dashboard | Metrics | Owner |
|---|---|---|---|
| **Individual** | Growth plan progress | KR completion rate, skills matrix trước/sau, 1:1 completion | Mentee + mentor |
| **Team** | Team health | Bus factor, knowledge distribution, promotion readiness, anti-pattern warnings | Staff/Manager |
| **Org** | Program effectiveness | Attrition của high-potentials, time-to-onboard, promotion rate, pulse survey | Principal/HR |

**Metrics (tránh vanity):**

| Metric | Tại sao không phải vanity | Cách đo |
|---|---|---|
| **Bus factor** (min owners qua critical skills) | Đo risk reduction, không phải activity | Code Part 3, quarterly |
| **Knowledge distribution** (1 − variance chuẩn hóa) | Đo knowledge spread, không phải số 1:1 | Code Part 3, quarterly |
| **Promotion readiness** (≥2 skill level ≥3 + stretch assignment) | Đo growth thực tế, không phải số course | Code Part 3, quarterly |
| **On-call independence** (số ca handle không escalate) | Đo capability, không phải số on-call | On-call log, quarterly |
| **1:1 completion rate** | Đo consistency, không phải số 1:1 tổ chức | Calendar/event log, monthly |
| **Attrition của high-potentials** | Đo retention, không phải satisfaction | HR data, yearly |
| **Pulse survey** ("có người giúp phát triển") | Đo perception, không phải activity count | Survey, quarterly |

**Vanity metrics (tránh):**
- Số course hoàn thành (không đo transfer).
- Số 1:1 tổ chức (không đo quality).
- Số tech talk (không đo individual growth).
- Số mentor/mentee match (không đo outcome).

**Tại sao mỗi metric không phải vanity:**
- **Bus factor**: đo risk reduction (nếu 1 người nghỉ, team còn chạy được không?).
- **Knowledge distribution**: đo knowledge spread (có tập trung vào 1 người không?).
- **Promotion readiness**: đo growth thực tế (có ≥2 skill level ≥3 + stretch assignment không?).
- **On-call independence**: đo capability (có thể handle incident không escalate không?).
- **1:1 completion rate**: đo consistency (có duy trì cadence không?).
- **Attrition của high-potentials**: đo retention (có giữ được người giỏi không?).
- **Pulse survey**: đo perception (có cảm thấy được hỗ trợ không?).

---

### Phần D — 1 bài tổng hợp

**Câu 11 — Proposal 1 trang cho leadership: triển khai mentorship program 6 tháng cho payment org — business case, design, budget, metrics, risks.**

**Template design doc 1 trang (Part 11):**

```markdown
# Mentorship Program 6 tháng — Payment Org (3 team, 21 engineers)

## 1. Problem (≤ 80 từ)
Bus factor fraud = 1; senior #2 nghỉ 12/3; 2 release blocked. Bus factor ledger = 2 nhưng chỉ 1 người on-call độc lập. Attrition high-potential 12%/năm (industry benchmark 7%). MTTR incident payment tăng từ 15 phút → 2 giờ sau khi senior key person nghỉ.

## 2. Goals / Non-goals (3 dòng)
- Goal 1: Bus factor top 3 service (fraud, ledger, settlement) ≥ 3 trong 6 tháng.
- Goal 2: Attrition high-potential < 7%/năm (giảm 5% điểm).
- Goal 3: Promotion rate mid → senior ≥ 20%/năm (hiện tại 10%).
- Non-goal: Không xây tool mentorship (spreadsheet đủ cho 21 engineers).
- Non-goal: Không mandate 1:1 hàng tuần (2 tuần/lần đủ, quality > frequency).

## 3. Design (≤ 15 dòng)
Cơ chế: 3 lớp (org/team/individual).
- Org: career ladder rõ ràng (level 0–4), calibration promotion công bằng, metrics dashboard.
- Team: 1:1 GROW 2 tuần/lần, pairing rotation 6 tuần/lần, code review rubric có teaching intent, tech talk hàng tháng.
- Individual: growth plan 90 ngày SMART cho mỗi mentee, stretch assignment, feedback loop kín.
Mentee:mentor ratio = 4:1 (4 senior × 4 mentee = 16 slots, vừa đủ 16 mid/junior).
Anti-pattern prevention: cap 3–5 mentee/mentor, delivery capacity bảo vệ 10% time.

## 4. Success metrics (≤ 3)
- Bus factor fraud 1 → 3 trong 90 ngày (đo bằng code Part 3, quarterly).
- 1:1 completion rate ≥ 90% (calendar/event log, monthly).
- Promotion rate mid → senior 10% → 20%/năm (HR data, yearly).

## 5. Cost & capacity (1 bảng)
| Hạng mục | Tiền | Person-hours | Ghi chú |
|---|---|---|---|
| 1:1 (4 senior × 4 mentee × 2 lần/tháng × 30 phút) | $0 | 144h/6 tháng | Capacity từ roadmap Q4 (Lesson 46) |
| Pairing rotation (6 tuần/lần) | $0 | 96h/6 tháng | 4 senior × 4 mentee × 6 lần × 2h |
| Tech talk + design review | $0 | 48h/6 tháng | 1 tech talk/tháng + RFC teach-back |
| Rubric + skills matrix | $0 | 12h/6 tháng | 1 lần đầu, update quarterly |
| **Tổng** | **$0** | **300h/6 tháng** | **≈ $25.5K (loaded cost $85/h)** |

## 6. Risks (≤ 3)
| Risk | Mitigation | Owner |
|---|---|---|
| Mentor burnout (8 mentee/mentor) | Cap 3–5 mentee, rotation, capacity bảo vệ 10% | Staff |
| Mentee plateau (2 quý không đổi level) | Đổi task type, đổi mentor, teach-back | Manager |
| Delivery pressure kill mentoring | Mentoring là capacity cố định trong planning, không phải "nếu còn giờ" | Principal |

## 7. Decision needed + deadline
Approve 300h capacity Q4 + Q1 trước 15/4? (1 approver: VP Engineering)
```

**Rubric chấm (dựa trên Part 9 trade-off + Part 11):**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Format** | Đúng template 1 trang, 7 mục, giới hạn từ | Thiếu mục, vượt giới hạn |
| **Business case** | Có TCO/ROI sensitivity (Part 11), break-even analysis | Chỉ nêu "team cần mentorship" chung chung |
| **Design** | 3 lớp (org/team/individual), mentee:mentor ratio justified bằng bandwidth model | Chỉ nêu "1:1 hàng tuần" không giải thích ratio |
| **Metrics** | SMART, đo được bằng code (Part 3), có baseline → target | Vanity metrics (số course, số 1:1) |
| **Budget** | Person-hours + tiền, capacity lấy từ roadmap (Lesson 46) | Không nêu capacity, chỉ nêu tiền |
| **Risks** | ≤3 risks, mỗi risk có mitigation + owner | Liệt kê risks không có mitigation |
| **Decision** | 1 câu leadership phải trả lời + ngày | Không có decision ask |

**TCO/ROI sensitivity (Part 11):**
- Lean (spreadsheet + ritual): $25.5K/6 tháng.
- Full (platform + coach): $49K/6 tháng.
- ROI lean: break-even Δp ≥ 13.8% (xác suất attrition tránh được).
- ROI full: break-even Δp ≥ 23.3%.
- Không làm gì (Option D): EV mất = 0.4 × $210K ≈ $84K → đắt hơn mọi option.

---

## 2. Đáp án chi tiết PART 10 — Hands-on Labs

### Lab 1 — Mentorship Framework cho team thanh toán (TypeScript, ~60')

**Mục tiêu:** Xây `mentorship-framework.ts` như Part 3 với data thật của team 8 engineers. 4 TODO, bus factor tăng, ≥1 mentee ready-for-promotion.

**Đáp án các TODO:**

**TODO(1) — `calculateBusFactor`:**
```typescript
function calculateBusFactor(matrix: SkillCell[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const skill of CRITICAL_SKILLS) {
    const owners = new Set<string>();
    for (const cell of matrix) {
      if (cell.skill === skill && cell.level >= 3) {
        owners.add(cell.engineerId);
      }
    }
    min = Math.min(min, owners.size);
  }
  return min === 0 ? 0 : min;
}
```
**Giải thích:** Bus factor = **min** số owner qua mọi critical skill, không phải average. Với data mẫu: `idempotency` chỉ An ≥3 → bus factor = 1.

**TODO(2) — `createGrowthPlan`:**
```typescript
class NonMeasurableKeyResultError extends Error {
  constructor(kr: string) {
    super(`KR không đo được (thiếu target/unit): "${kr}"`);
    this.name = "NonMeasurableKeyResultError";
  }
}

function createGrowthPlan(
  menteeId: string,
  objective: string,
  rawKRs: Array<{ statement: string; target?: number; unit?: string; baseline: number }>
): GrowthPlan {
  const keyResults = rawKRs.map((kr, i) => {
    if (kr.target === undefined || kr.unit === undefined || !/\d/.test(kr.statement)) {
      throw new NonMeasurableKeyResultError(kr.statement);
    }
    return {
      id: `KR-${i + 1}`,
      statement: kr.statement,
      target: kr.target,
      unit: kr.unit,
      baseline: kr.baseline
    };
  });
  return { menteeId, objective, keyResults, startDay: 0, endDay: 90 };
}
```
**Giải thích:** Throw nếu KR thiếu target/unit hoặc statement không chứa số → chặn "cải thiện kỹ năng design" (không đo được) ngay lúc viết.

**TODO(3) — `simulateQuarter`:**
```typescript
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulateQuarter(
  matrix: SkillCell[],
  mentees: string[],
  seed = 42
): { matrix: SkillCell[]; eventLog: MenteeActivity[] } {
  const rand = mulberry32(seed);
  const next = matrix.map(c => ({ ...c }));
  const eventLog: MenteeActivity[] = [];

  for (let week = 1; week <= 13; week++) {
    for (const menteeId of mentees) {
      const acts: MenteeActivity["activities"] = [];
      if (week <= 8) acts.push("code_review", "pairing");
      if (week >= 5 && week <= 10) acts.push("design_discussion");
      if (week >= 9) acts.push("stretch_assignment", "on_call");
      eventLog.push({ menteeId, week, activities: acts });

      // ~50% xác suất tăng 1 level cho 1 skill ngẫu nhiên
      if (rand() < 0.5) {
        const cells = next.filter(c => c.engineerId === menteeId && c.level < 4);
        if (cells.length > 0) {
          const pick = cells[Math.floor(rand() * cells.length)];
          pick.level = (pick.level + 1) as Level;
        }
      }
    }
  }
  return { matrix: next, eventLog };
}
```
**Giải thích:** Seeded RNG (deterministic), mỗi tuần mentee nhận activity mix (code review + pairing → design discussion → stretch + on-call), ~50% xác suất tăng level.

**TODO(4) — `report`:**
```typescript
function report(before: SkillCell[], after: SkillCell[]): void {
  const busBefore = calculateBusFactor(before);
  const busAfter = calculateBusFactor(after);
  const distBefore = knowledgeDistribution(before);
  const distAfter = knowledgeDistribution(after);

  console.log(`Bus factor: ${busBefore} → ${busAfter} (${busAfter >= busBefore ? "OK" : "FAIL"})`);
  console.log(`Knowledge distribution: ${distBefore} → ${distAfter} (${distAfter >= distBefore ? "OK" : "FAIL"})`);

  // Promotion readiness: ≥2 skill level ≥3 + stretch assignment
  const stretchSet = new Set(
    eventLog.filter(a => a.activities.includes("stretch_assignment")).map(a => a.menteeId)
  );
  const promotionReady = mentees.filter(id => {
    const owned = CRITICAL_SKILLS.filter(s => ownersOf(after, s).has(id)).length;
    return owned >= 2 && stretchSet.has(id);
  });
  console.log(`Ready for promotion: ${promotionReady.length ? promotionReady.join(", ") : "(chưa có)"}`);
}
```

**Test cases & expected:**
- **A** Bus factor 1 owner → `1` ✓
- **B** KR thiếu target → throw `NonMeasurableKeyResultError` ✓
- **C** Deterministic: run 2 lần seed=42 → output giống hệt ✓
- **D** No stretch → có warning anti-pattern ✓
- **E** Bus factor sau ≥ trước ✓

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 5/5 test PASS; bus factor tăng; ≥1 mentee ready-for-promotion | <5 test PASS |
| **Performance** | Seeded RNG deterministic; O(n) qua mọi skill; không hardcode kết quả | Random không seeded; hardcode bus factor = 1 |
| **Code quality** | Throw exception khi KR không đo được; tách `calculateBusFactor` / `createGrowthPlan` / `simulateQuarter` / `report` | Gộp mọi thứ vào `main`; không validate KR |

**Extension (bonus):** tích hợp async check-in (Slack-style: 3 câu win/blocker/cần gì) thành event log; export growth plan ra JSON cho HR.

---

### Lab 2 — Mentorship Review Service (Java 17, ~50')

**Mục tiêu:** State machine cho lifecycle mentorship relationship. Transition validation tập trung, AT_RISK không được đi thẳng sang GRADUATED.

**Đáp án các TODO:**

**TODO(1) — `handle`:**
```java
public State handle(MentorshipEvent event) {
    State next = nextState(state, event);   // validate trước, mutate sau
    append(event);                          // append-only event log (idempotent)
    state = next;
    return state;
}
```

**TODO(2) — `nextState`:**
```java
private State nextState(State current, MentorshipEvent event) {
    if (event instanceof MentorshipEvent.SessionCompleted) {
        return switch (current) {
            case PLANNING -> State.ACTIVE;
            case ACTIVE, CHECKPOINT, AT_RISK, GRADUATED -> current;
        };
    }
    if (event instanceof MentorshipEvent.SkillAssessed) {
        return current; // assessment không đổi lifecycle
    }
    if (event instanceof MentorshipEvent.StretchAssigned) {
        if (current == State.ACTIVE || current == State.CHECKPOINT) return current;
        throw new IllegalTransitionException(
            "StretchAssigned chỉ hợp lệ từ ACTIVE/CHECKPOINT, đang ở " + current);
    }
    if (event instanceof MentorshipEvent.CheckpointDue) {
        if (current == State.ACTIVE) return State.CHECKPOINT;
        throw new IllegalTransitionException(
            "CheckpointDue chỉ hợp lệ từ ACTIVE, đang ở " + current);
    }
    if (event instanceof MentorshipEvent.CheckpointPassed) {
        if (current == State.CHECKPOINT) return State.ACTIVE;
        if (current == State.AT_RISK) return State.CHECKPOINT; // AT_RISK bắt buộc về CHECKPOINT
        throw new IllegalTransitionException(
            "CheckpointPassed chỉ hợp lệ từ CHECKPOINT/AT_RISK, đang ở " + current);
    }
    if (event instanceof MentorshipEvent.Graduated) {
        if (current == State.ACTIVE || current == State.CHECKPOINT) return State.GRADUATED;
        if (current == State.AT_RISK) throw new IllegalTransitionException(
            "AT_RISK → GRADUATED bị chặn: bắt buộc qua CHECKPOINT trước");
        if (current == State.PLANNING) throw new IllegalTransitionException(
            "PLANNING → GRADUATED bị chặn: chưa từng ACTIVE");
        return State.GRADUATED; // idempotent
    }
    if (event instanceof MentorshipEvent.AtRiskFlagged) {
        if (current == State.PLANNING) throw new IllegalTransitionException(
            "AT_RISK không có ý nghĩa trước khi ACTIVE");
        if (current == State.ACTIVE || current == State.CHECKPOINT) return State.AT_RISK;
        return current;
    }
    if (event instanceof MentorshipEvent.Escalated) {
        return current; // escalation không đổi state
    }
    throw new IllegalStateException("Unknown event: " + event.getClass());
}
```

**TODO(3) — `project`:**
```java
record Projection(int sessionsCompleted, boolean graduated, int eventsLogged) {}

Projection project() {
    int sessions = (int) log.stream()
        .filter(e -> e instanceof MentorshipEvent.SessionCompleted)
        .count();
    boolean graduated = state == State.GRADUATED;
    return new Projection(sessions, graduated, log.size());
}
```

**TODO(4) — Unit tests:**
```java
// Happy path: PLANNING → ACTIVE → CHECKPOINT → GRADUATED
MentorshipReviewService ok = new MentorshipReviewService("e8-huy");
ok.handle(new MentorshipEvent.SessionCompleted("s1"));
ok.handle(new MentorshipEvent.SkillAssessed("idempotency", 2));
ok.handle(new MentorshipEvent.StretchAssigned("STR-01"));
ok.handle(new MentorshipEvent.CheckpointDue());
ok.handle(new MentorshipEvent.CheckpointPassed());
ok.handle(new MentorshipEvent.SessionCompleted("s2"));
ok.handle(new MentorshipEvent.Graduated());
assert ok.state() == State.GRADUATED;
assert ok.eventLog().size() == 7;

// Illegal: AT_RISK → GRADUATED
MentorshipReviewService risky = new MentorshipReviewService("e5-em");
risky.handle(new MentorshipEvent.SessionCompleted("s1"));
risky.handle(new MentorshipEvent.AtRiskFlagged("missed 2 sessions"));
try {
    risky.handle(new MentorshipEvent.Graduated());
    assert false : "BUG: phải chặn AT_RISK → GRADUATED";
} catch (IllegalTransitionException ex) {
    assert risky.state() == State.AT_RISK;
}

// Recovery: AT_RISK → CHECKPOINT → ACTIVE → GRADUATED
risky.handle(new MentorshipEvent.CheckpointPassed());
risky.handle(new MentorshipEvent.Graduated());
assert risky.state() == State.GRADUATED;

// Duplicate session id → idempotent
MentorshipReviewService dup = new MentorshipReviewService("e8-huy");
dup.handle(new MentorshipEvent.SessionCompleted("s1"));
dup.handle(new MentorshipEvent.SessionCompleted("s1"));
assert dup.eventLog().size() == 1;
```

**Test cases & expected:**
- **A** Happy path → state = `GRADUATED`, events = 7 ✓
- **B** AT_RISK → GRADUATED → throw, state vẫn `AT_RISK` ✓
- **C** Recovery: AT_RISK → CHECKPOINT → GRADUATED → state = `GRADUATED` ✓
- **D** Duplicate session → log size = 1 (idempotent) ✓
- **E** Graduated từ PLANNING → throw ✓

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | 5/5 test PASS; AT_RISK không bao giờ vào GRADUATED mà không qua CHECKPOINT | <5 test PASS |
| **Performance** | Transition validation O(1); event log append-only; records immutable | Transition validation gọi I/O; event log mutable |
| **Code quality** | `nextState` tập trung; validate trước, mutate sau; `IllegalTransitionException` riêng | Transition logic rải rác khắp nơi; mutate trước, validate sau |

**Extension (bonus):** audit trail timestamped + export JSON cho HR review; projection thêm "time-to-graduation events".

---

### Lab 3 — Mentorship Program cho 30-person org (Design, ~30')

**Mục tiêu:** Thiết kế program toàn org: pairing policy, career ladder mapping, metrics dashboard, failure playbook. Deliverable: 1 trang design doc.

**Đáp án mẫu:**

```markdown
# Mentorship Program — 30-person org (1 trang)

## 1. Architecture (Mermaid)
flowchart LR
    INPUTS[Inputs: ladder, goals, gaps] --> LOOPS[Cadence / growth plan / feedback]
    LOOPS --> OUTPUTS[Bus factor, promotions, risk ↓]

    subgraph ORG[Lớp Org]
        LADDER[Career ladder level 0-4]
        CALIBRATION[Calibration promotion]
        DASHBOARD[People metrics]
    end

    subgraph TEAM[Lớp Team]
        ONE1[1:1 GROW 2 tuần/lần]
        PAIR[Pairing rotation 6 tuần]
        RUBRIC[Code review rubric]
        TALK[Tech talk hàng tháng]
    end

    subgraph IND[Lớp Individual]
        PLAN[Growth plan 90 ngày SMART]
        STRETCH[Stretch assignment]
        FEEDBACK[Feedback loop kín]
    end

    ORG --> TEAM
    TEAM --> IND
    IND --> DASHBOARD
```

**Giải thích:** 30 người = 6 senior mentors × 4 mentee = 24 slots trực tiếp; 6 còn lại nhận guild + rubric (leverage O(1)).

## 2. Trade-off table

| Option | Ưu điểm | Nhược điểm | Khi nào dùng |
|---|---|---|---|
| **1:1 thuần** | Depth cao, personalized | Tốn bandwidth, khó scale (6 senior × 4 mentee = 24 slots, 6 người còn lại không có mentor) | High-potential, senior transitions |
| **Guild thuần** | Scale lớn, cost thấp | Passive learning, khó đo individual growth | Spread best practices, cross-team |
| **Hybrid** (1:1 + guild + rubric) | Balance depth + scale | Phức tạp hơn, cần coordination | **30-person org** (chọn option này) |

**Justify tỷ lệ mentee:mentor:**
- Bandwidth model: 2–4h/mentee/tháng.
- 6 senior × 4 mentee × 3h = 72h/tháng = 18h/tuần = **4.5h/tuần/senior** (vừa trong 10% capacity = 4h/tuần).
- 6 người còn lại: guild + rubric (cost O(1), không tốn 1:1 bandwidth).

## 3. Metrics plan

| Metric | Target | Data source | Tần suất | Owner |
|---|---|---|---|---|
| Bus factor top 5 service | ≥3 | skills matrix code (Part 3) | quarterly | Staff |
| 1:1 completion rate | ≥90% | calendar/event log | monthly | Manager |
| Promotion rate (junior → mid, mid → senior) | ≥20%/năm | HR data | yearly | Principal |
| On-call independence (junior handle độc lập) | ≥50% sau 6 tháng | on-call log | quarterly | Staff |
| Pulse survey ("có người giúp phát triển") | ≥80% yes | survey | quarterly | HR |

## 4. Failure playbook

| Failure | Detection signal | Fix |
|---|---|---|
| **Burnout** | 1:1 completion < 80% | Cap 3–5, rotation, giảm mentee |
| **Plateau** | 2 quý không đổi level | Đổi task type, đổi mentor, teach-back |
| **Attrition** | High-potential nghỉ | Retention 1:1 + stretch assignment |
| **Favoritism** | Stretch chỉ cho 1–2 người | Rotation có chủ đích, matrix công khai |
| **Remote invisible** | Mentee không xuất hiện trong discussions | Async check-in, recorded walkthroughs, office hours |
```

**Acceptance criteria:**
- Bus factor target cụ thể theo service (≥3 cho top 5).
- Mentee:mentor ratio được justify bằng bandwidth model (2–4h/mentee/tháng).
- Measurement plan cụ thể: data source, tần suất, owner.
- Trade-off table nêu rõ khi nào chọn hybrid thay vì 1:1 thuần.

**Rubric chấm điểm:**

| Tiêu chí | Đạt (100%) | Không đạt (0%) |
|---|---|---|
| **Functional** | Đủ 4 mục (architecture, trade-off, metrics, playbook); bus factor target cụ thể | Thiếu mục; bus factor target chung chung |
| **Performance** | Mentee:mentor ratio justified bằng bandwidth model; metrics có data source + tần suất | Ratio không giải thích; metrics không có data source |
| **Code quality** | Mermaid diagram rõ ràng; trade-off table so sánh ≥3 options; playbook có detection signal + fix | Mermaid thiếu subgraph; trade-off chỉ so sánh 2 options; playbook chỉ liệt kê failure |

---

## 3. Ước lượng thời gian làm từng lab

| Lab | Estimated time | Breakdown |
|---|---|---|
| **Lab 1** (TypeScript) | 60 phút | Đọc starter (10') + Implement 4 TODO (35') + Chạy test (10') + Debug (5') |
| **Lab 2** (Java 17) | 50 phút | Đọc starter (10') + Implement 4 TODO (30') + Unit tests (10') |
| **Lab 3** (Design) | 30 phút | Đọc yêu cầu (5') + Viết design doc 1 trang (20') + Self-review (5') |
| **Tổng** | 140 phút (~2.3 giờ) | Không tính extension |

**Note:** Thời gian ước tính cho học viên đã đọc kỹ lý thuyết (Part 1–9). Nếu chưa đọc, cộng thêm 30–40 phút đọc. Tổng bài (đọc 40' + lab 140' + assessment 30') ~210' (3.5 giờ) — vượt mục tiêu 120–150', nhưng Lab 3 là design ngắn, có thể bỏ qua nếu time-constrained.

---

## 4. Đáp án nhanh cho các câu tự kiểm trong bài

### Part 2 — Socratic questions

**Q1 — Đội bạn mạnh yếu, đo bằng gì?**
- Đo bằng **bus factor**: nếu 1 người nghỉ việc ngày mai, team còn chạy được không?
- Bus factor = số người phải "biến mất" để 1 skill critical mất chủ sở hữu.
- Bus factor = 1 → team yếu (single point of failure); bus factor ≥ 3 → team mạnh.

**Q2 — Kiến thức nằm ở đâu?**
- 3 lớp: explicit (docs), procedural (playbook), **tacit** (judgment).
- Tacit chiếm phần lớn quyết định đúng trong incident → nằm trong đầu senior, không trong docs.
- Mentorship truyền tacit qua observation + feedback + practice.

**Q3 — Tại sao không ai "copy" kiến thức từ A?**
- A không có incentive (không được thưởng khi mentor).
- A không có framework (không biết mentor thế nào).
- A không có thời gian (delivery pressure nuốt 100% capacity).
- Đây là **system failure**, không phải lỗi cá nhân → cần thiết kế system (Part 5 architecture 3 lớp).

**Q4 — Mentorship là soft skill hay kỹ năng kỹ thuật?**
- Cả hai: có thể đo (bus factor, knowledge distribution), thiết kế (growth plan SMART), debug (anti-pattern detection).
- Part 3 chứng minh bằng code: mentorship framework chạy được, output deterministic.

**Q5 — Ai chịu trách nhiệm?**
- **Senior**: thực hành (1:1, pairing, review có teaching intent).
- **Staff**: thiết kế hệ thống (cadence, rubric, ladder mapping).
- **Principal**: đầu tư chiến lược (risk management, pipeline leadership 3–5 năm).

---

### Part 3 — Expected output

**Code 1 (TypeScript — mentorship-framework.ts):**
```
=== SKILLS MATRIX (trước 90 ngày) ===
engineer       ledger         settlement     pci            idempotency    observability
An (staff)     4              4              4              3              3
Binh (senior)  3              3              3              2              2
Chi (senior)   2              2              1              2              2
Dung (mid)     2              1              0              2              1
Em (mid)       1              2              0              1              2
Phuc (mid)     2              1              0              1              1
Giang (mid)    1              1              0              2              1
Huy (junior)   0              0              0              1              0

Bus factor (trước): 1
Knowledge distribution (trước): 0.461

Growth plan cho e8: Đạt level >= 3 trong idempotency + observability
  KR-1: idempotency level từ 1 lên 3 trong 90 ngày (baseline 1 → target 3 level)
  KR-2: on-call rotation độc lập 2 ca (không cần escalate) (baseline 0 → target 2 ca)
  KR-3: review 10 PR payment với rubric, đúng >= 8 (baseline 0 → target 8 PR đạt)

Validation OK → NonMeasurableKeyResultError: KR không đo được (thiếu target/unit): "cải thiện kỹ năng design"

=== SKILLS MATRIX (sau 90 ngày) ===
engineer       ledger         settlement     pci            idempotency    observability
An (staff)     4              4              4              3              3
Binh (senior)  3              3              3              2              2
Chi (senior)   2              2              1              2              2
Dung (mid)     4              1              2              3              1
Em (mid)       2              4              1              2              3
Phuc (mid)     3              2              2              3              2
Giang (mid)    2              2              4              2              3
Huy (junior)   2              0              0              4              2

Bus factor (sau): 3
Knowledge distribution (sau): 0.515
Ready for promotion: e4, e5, e6, e7

Anti-pattern warnings (3):
  - ANTI-PATTERN [e5]: chỉ được review code, không có design discussion → mentee không học judgment.
  - ANTI-PATTERN [e5]: không có stretch assignment trong kỳ → growth plan thiếu "practice" (70-20-10).
  - ANTI-PATTERN [e5]: không pairing, không on-call → tacit knowledge không được truyền.

=== ASSERTIONS ===
bus factor tăng: 1 → 3 OK
knowledge distribution tăng: 0.461 → 0.515 OK
có mentee ready-for-promotion: OK
```

**Giải thích:**
- Bus factor trước = 1 vì `idempotency` chỉ An ≥3 (bottleneck).
- Sau 90 ngày: bus factor = 3 vì `idempotency` có An + Dung + Phuc ≥3.
- Knowledge distribution tăng từ 0.461 → 0.515 (knowledge spread đều hơn).
- 4 mentee ready-for-promotion (≥2 skill level ≥3 + stretch assignment).
- 3 anti-pattern warnings cho e5 (chỉ được review code, không có stretch, không pairing/on-call).

**Code 2 (Java 17 — MentorshipReviewService.java):**
```
happy path state = GRADUATED | events = 7 | projection = Projection[sessionsCompleted=2, graduated=true, eventsLogged=7]
duplicate session events = 1 (mong đợi 1)
rejected: AT_RISK → GRADUATED bị chặn: bắt buộc qua CHECKPOINT trước
state sau khi reject = AT_RISK
recovery state = GRADUATED | events = 4 | projection = Projection[sessionsCompleted=1, graduated=true, eventsLogged=4]
```

**Giải thích:**
- Happy path: PLANNING → ACTIVE → CHECKPOINT → GRADUATED (7 events).
- Duplicate session id → idempotent (log size = 1).
- AT_RISK → GRADUATED bị chặn (throw exception, state vẫn AT_RISK).
- Recovery: AT_RISK → CHECKPOINT → GRADUATED (4 events).

---

### Part 4 — Assumptions (vi phạm = hỏng)

| Giả định | Khi vi phạm | Hệ quả |
|---|---|---|
| Người trưởng thành học best qua practice + reflection | Mentor chỉ lecture, không cho mentee thực hành | Mentee không develop judgment, chỉ nhớ lý thuyết |
| Psychological safety là precondition | Mentee sợ nói "tôi không biết" | Feedback loop đứt, mentee không nhận được help đúng lúc |
| Growth không tuyến tính | Mentor kỳ vọng mentee progress đều đặn mỗi tuần | Mentor frustrate, mentee feel failed; plateau là bình thường |
| Org có career ladder | "Ready for promotion" không có nghĩa gì | Metrics vô nghĩa, mentee không biết đích đến |
| Delivery pressure không nuốt 100% capacity | Mentoring là "nếu còn giờ" | 1:1/pairing bị cut đầu tiên khi deadline → program chết |

---

### Part 8 — Failure modes (tóm tắt)

| # | Failure | Detection | Mitigation chính |
|---|---|---|---|
| 1 | Mentor làm hộ | Mentee hỏi tăng, PR mang style mentor | Socratic questions + teach-back |
| 2 | 1:1 = status update | Agenda toàn task, 0 development | Template GROW, mentee sở hữu agenda |
| 3 | Growth plan chết | Plan không update > 30 ngày | Cadence contract 30/60/90, checkpoint bắt buộc |
| 4 | Feedback một chiều | Mentee không bao giờ phản biện | Ritual feedback 2 chiều, psychological safety |
| 5 | Mentor burnout | 1:1 bị cancel liên tục, 6+ mentee | Cap 3–5, rotation, load được nhìn thấy trong planning |
| 6 | Mentee bị "shelved" sau promote | Mentee promote xong mất liên hệ mentor | Alumni channel; reverse mentoring cho mentor cũ |
| 7 | Favoritism | Chỉ 1–2 người được stretch assignment | Stretch rotation có chủ đích; skills matrix công khai |
| 8 | Remote mentee invisible | Mentee không xuất hiện trong discussions | Async check-in, recorded walkthroughs, office hours deliberate |

---

### Part 9 — Khi nào dùng / KHÔNG dùng mentorship model

**Dùng 1:1 structured (GROW) khi:**
- High-potential, senior transitions.
- Cần depth cao, personalized feedback.
- Bandwidth đủ (2–4h/mentee/tháng).

**Dùng pairing/buddy khi:**
- Onboarding, junior, service handover.
- Cần knowledge transfer trực tiếp, real-time.

**Dùng tech talk/guild khi:**
- Spread best practices, cross-team.
- Scale lớn, cost thấp.
- Passive learning chấp nhận được.

**Dùng stretch assignment khi:**
- Mentee đã foundation vững.
- Cần growth nhanh nhất, tăng autonomy.
- Chấp nhận rủi ro production (có mentor standby).

**KHÔNG dùng mentorship khi:**
- Delivery pressure nuốt 100% capacity ( mentoring là capacity cố định, không phải "nếu còn giờ").
- Org không có career ladder (metrics vô nghĩa).
- Psychological safety thấp (feedback loop đứt).

---

## 5. Liên hệ bài trước/sau

- **Lesson 49 (Technical Debt Management):** nợ code được trả bằng kỹ năng đội; mentorship là cơ chế hạ **skill debt** (nợ con người). Bài 49 dạy trả nợ code; bài 50 dạy trả nợ con người.
- **Lesson 46–48 (Stage 7 trước):** capacity planning (Lesson 46), build-vs-buy (Lesson 47), technology adoption (Lesson 48) → bài 50 áp dụng vào people systems: mentorship là capacity cố định, tool mentorship là commodity (spreadsheet đủ cho <50 eng), adoption sai tạo mentorship debt mới.
- **Stage 8 (nếu có):** Applied Capstone — áp dụng toàn bộ Stage 7 (leadership + debt + mentorship) vào dự án thật 30 ngày.

---

**End of Answer Key — Lesson 50**