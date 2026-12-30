# Lesson 48 — RFC Culture, Design Docs và Quyết Định Kỹ Thuật Đa Đội: Xây Dựng Quy Trình Ra Quyết Định Tại Scale

> **Stage 7 (Principal Engineer) · Module Innovation · Estimated time: 90–120 phút**
> Bài trước: [Lesson 47 — Build vs Buy vs Partner Decisions](lesson_47.md) · Bài sau: [Lesson 49 — Technical Debt Management and Refactoring](lesson_49.md)

---

## PART 1 — Learning Objectives

**Tên bài**: RFC Culture, Design Docs và Quyết Định Kỹ Thuật Đa Đội — Xây Dựng Quy Trình Ra Quyết Định Tại Scale

**Module**: Innovation (Stage 7 — Principal Engineer)

**Objectives** — sau bài này học viên có thể:

1. Phân biệt **RFC** (Request for Comments), **Design Doc**, **ADR** (Architecture Decision Record) và khi nào dùng loại nào.
2. Thiết kế quy trình RFC end-to-end: draft → review → comment window → decision → implementation → retro, với SLA rõ ràng.
3. Vận hành "decision making ở đa đội": RACI/DAI matrix, lazy vs consensus vs informed-decision, tránh quyết định theo "loudest voice".
4. Viết Design Doc đạt chuẩn Google/Meta-style: Context → Goals/Non-Goals → Alternatives → Decision → Risks.
5. Đo lường sức khỏe RFC culture: review latency, decision cycle time, % RFC bị revert sau merge.
6. Nhận diện và chống các failure mode: bike-shedding, design-by-committee, RFC fatigue, "hidden veto" của senior.

**Prerequisites**: Lesson 47 (Build vs Buy vs Partner), kinh nghiệm code review, kiến thức về distributed systems cơ bản.

**Liên hệ bài trước**: Lesson 47 trả lời câu hỏi "Build, Buy hay Partner?" — bài này trả lời câu hỏi *tiếp theo*: sau khi có phương án, làm sao **ra quyết định tập thể có record** để mọi đội tuân theo, thay vì quyết định trong Slack rồi biến mất. Quyết định mua/partner từ bài 47 chính là một RFC 1-way door — kỹ năng này áp dụng trực tiếp.

**Liên hệ bài sau**: Lesson 49 (Technical Debt Management and Refactoring) dùng đúng RFC framework để **chốt quyết định** xử lý technical debt: cái nào trả ngay, cái nào ghi nhận vào debt register, cái nào supersede bằng ADR mới.

---

## PART 2 — Problem First

### Mở đầu bằng một câu chuyện (composite case study)

> Một công ty fintech ~120 engineers, 8 squad. Q3: 3 team cùng xây "notification service" riêng — Team A dùng Kafka, Team B dùng SQS, Team C dùng cron + Postgres polling. Tổng chi phí: 3 codebase trùng lặp (~18.000 LOC), 3 on-call rotation.
>
> Incident 11/11/2024: payment webhook bị drop **47 phút** vì Team B đổi message format mà không ai biết — không có RFC, chỉ có Slack message 3 ngày trước lúc merge.

**Câu hỏi mở đầu:**

1. Vì sao "ai cũng thông báo trên Slack" vẫn không đủ?
2. Chuyện gì xảy ra khi quyết định kỹ thuật sống trong đầu 1 người và biến mất sau khi người đó đổi team?
3. Chi phí thực sự của việc không có quyết định được ghi lại là bao nhiêu? (hint: 47 phút downtime × conversion rate, 3× maintenance load, hàng tuần đào Slack history)

**Vì sao problem này khó:** không phải thiếu tool — mà thiếu *quy trình xã hội* để biến ý kiến chuyên gia thành quyết định có chủ, có record, có thể bị thách thức. GitHub có sẵn PR review, nhưng không có quy tắc "ai được comment, khi nào chốt, ai decide, khi nào supersede" thì review vẫn là tiệc buffet ý kiến.

> **Lưu ý minh họa:** case study trên là **composite** (tổng hợp từ nhiều tình huống tương tự), dùng để minh họa — không phải benchmark công bố của công ty cụ thể nào.

---

## PART 3 — Runnable Code First

### Code 3.1 — ADR registry (TypeScript/Node.js, chạy được ngay)

**File**: `adr.ts` — mã nguồn đầy đủ:

```typescript
// adr.ts — mini ADR registry
// Cách chạy: npx tsx adr.ts  (hoặc copy vào ts-node / playground)

type Status = "proposed" | "accepted" | "deprecated" | "superseded";

interface ADR {
  id: string;              // ADR-0007
  title: string;
  status: Status;
  context: string;
  decision: string;
  consequences: string[];
  supersedes?: string;     // ADR-0003
  decidedAt?: string;      // ISO date
  deciders: string[];      // @alice @bob (DAI: Decided, Accountable, Informed)
}

class AdrRegistry {
  private adrs = new Map<string, ADR>();

  create(id: string, title: string, context: string, decision: string): ADR {
    if (this.adrs.has(id)) throw new Error(`${id} đã tồn tại — RFC/ADR phải bất biến`);
    const adr: ADR = { id, title, status: "proposed", context, decision, consequences: [], deciders: [] };
    this.adrs.set(id, adr);
    return adr;
  }

  accept(id: string, deciders: string[], date = new Date().toISOString().slice(0, 10)): ADR {
    const adr = this.mustGet(id);
    if (adr.status !== "proposed") throw new Error(`${id} đang ${adr.status}, không thể accept`);
    adr.status = "accepted";
    adr.deciders = deciders;
    adr.decidedAt = date;
    return adr;
  }

  supersede(oldId: string, newId: string): void {
    const oldAdr = this.mustGet(oldId);
    const newAdr = this.mustGet(newId);
    if (newAdr.status !== "accepted") throw new Error("ADR mới phải accepted trước khi supersede");
    oldAdr.status = "superseded";
    newAdr.supersedes = oldId;
  }

  decisionLog(): string[] {
    return [...this.adrs.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(a => `${a.id} [${a.status.toUpperCase()}] ${a.title}` +
        (a.supersedes ? ` (thay thế ${a.supersedes})` : ""));
  }

  mustGet(id: string): ADR {
    const adr = this.adrs.get(id);
    if (!adr) throw new Error(`Không tìm thấy ${id}`);
    return adr;
  }
}

const reg = new AdrRegistry();
reg.create("ADR-0001", "Dùng Postgres làm queue duy nhất", "3 team build 3 notification queue khác nhau");
reg.accept("ADR-0001", ["@alice(t.Decided)", "@bob(t.Accountable)", "@all-squads(t.Informed)"]);
reg.create("ADR-0007", "Chuyển sang Kafka khi throughput > 10k msg/s", "Postgres polling chạm ngưỡng 8k msg/s");
reg.accept("ADR-0007", ["@alice", "@bob"]);
reg.supersede("ADR-0001", "ADR-0007");
console.log(reg.decisionLog().join("\n"));
```

**Cách chạy:** `npx tsx adr.ts` (hoặc `npx ts-node adr.ts`).

**Expected output:**

```
ADR-0001 [SUPERSEDED] Dùng Postgres làm queue duy nhất
ADR-0007 [ACCEPTED] Chuyển sang Kafka khi throughput > 10k msg/s (thay thế ADR-0001)
```

*(Chuỗi "thay thế …" in đúng theo mã: `(thay thế ${a.supersedes})` — chỉ ADR-0007 (ADR mới) mang suffix, trỏ ngược về ADR-0001.)*

**Giải thích:** minh họa 3 tính chất của quyết định tốt — **bất biến** (không delete, chỉ supersede), **truy vết được** (decision log query được), **supersede rõ ràng** (ADR mới link ngược ADR cũ). Ném exception khi create trùng id, accept khi sai status, supersede khi ADR mới chưa accepted — đó là "guard rail" của quy trình, không phải võ mồm.

### Code 3.2 — RFC review SLA tracker (bash + jq)

**File**: `rfc-health.sh` — đo sức khỏe RFC culture từ GitHub PRs gắn label `rfc`:

```bash
#!/usr/bin/env bash
# rfc-health.sh — đo sức khỏe RFC culture từ GitHub PRs gắn label 'rfc'
# Cách chạy: ./rfc-health.sh <repo-owner/repo> <gh-token>
set -euo pipefail
REPO="$1"; TOKEN="$2"
gh api -H "Authorization: token $TOKEN" \
  "repos/$REPO/issues?labels=rfc&state=all&per_page=100" \
  --jq '[.[] | {number, created: .created_at, merged: (.pull_request.merged_at // null), title}]' > /tmp/rfcs.json
jq -r '
  [.[] | select(.merged != null)
   | (.merged | fromdateiso8601) - (.created | fromdateiso8601)
   | . / 86400] as $days
  | if ($days|length) == 0 then "Chưa có RFC merged"
    else "Số RFC đã merge: \($days|length)
Thời gian review trung vị: \($days|sort|.[($days|length)/2|floor]|round) ngày
RFC > 14 ngày (cảnh báo): \([.[] | select((.merged != null) and (((.merged|fromdateiso8601)-(.created|fromdateiso8601))/86400 > 14))]|length)"
      end' /tmp/rfcs.json
```

**Expected output (ví dụ):**

```
Số RFC đã merge: 23
Thời gian review trung vị: 5 ngày
RFC > 14 ngày (cảnh báo): 3
```

**Cách đọc:** median > 14 ngày = culture đang chết (RFC thành graveyard); < 5 ngày = healthy. Nếu không có token, Lab 2 chạy trên JSON mẫu (xem Part 10).

---

## PART 4 — First Principles

1. **Quyết định là hàng hóa có chi phí lưu trữ.** Mọi quyết định kỹ thuật không ghi lại sẽ bị "lossy compression" qua từng lần truyền miệng. Nguyên lý: *decision record cost << re-litigation cost* — một incident kiểu 47 phút webhook tốn gấp nhiều lần 1 giờ viết RFC.
2. **Asymmetric reversibility (1-way vs 2-way doors):** quyết định 1-way door (protocol format, data migration, API contract) bắt buộc RFC; 2-way door (library choice nội bộ, naming) chỉ cần commit message. Phân loại sai = either analysis paralysis hoặc cowboy coding.
3. **Communication bandwidth vs latency:** Slack = high bandwidth, zero persistence; RFC = low bandwidth nhưng persistent + async. Multi-team cần *low-latency persistence* — ghi lại nhanh, đọc lại được bất cứ lúc nào, bất cứ timezone nào.
4. **Informed consent thay vì consensus:** consensus 100% = veto ngầm của mọi người. Nguyên tắc: 1 decider (Accountable) + N consulted + tất cả informed. "Disagree and commit" chỉ hợp lệ khi record cho thấy alternatives đã được cân nhắc.
5. **Review là network, không phải queue:** 2 reviewers giỏi song song > 1 reviewer "chủ tịch" tuần tự. Điều kiện dừng phải được định nghĩa trước (time-box + explicit approval threshold), nếu không RFC treo vô hạn.

---

## PART 5 — Deep Technical Exploration

### 5.1 Ba loại artifact — cùng gốc, khác mục đích

| Artifact | Mục đích | Tuổi thọ | Khi nào viết |
|---|---|---|---|
| **ADR** | Ghi *một* quyết định + lý do + alternatives đã cân nhắc | Vĩnh viễn, immutable (chỉ supersede) | Quyết định đã/đang được đưa ra, cần audit trail |
| **Design Doc** | Thảo luận *trước* quyết định, nhiều phương án, trade-off | Sống trong 1–4 tuần review, rồi chuyển thành ADR | Thay đổi > 1 service, > 1 đội, > 1 sprint |
| **RFC** | Quy trình *xã hội*: ai được comment, khi nào chốt, ai decide | Process artifact; kết quả là ADR | Multi-team impact, cần async review across timezone |

**Mối quan hệ:** `Design Doc (bản thảo) --RFC process--> Decision --viết lại--> ADR (bất biến)`.

- Google: design doc culture ("the doc is the source of truth").
- Amazon: 6-pager + narratively structured, meeting mở đầu bằng đọc trong im lặng.
- Cộng đồng Ruby (Michael Nygard): ADR — Architecture Decision Records.

Không phải "chọn 1" — **stack lại**: RFC = process, Design Doc = nội dung, ADR = kết quả.

### 5.2 Cấu trúc Design Doc chuẩn (chi tiết từng section)

1. **TL;DR (5 dòng):** vấn đề, đề xuất, trade-off lớn nhất, gì đang blocked.
2. **Context & Problem:** số liệu (latency p99, error budget, số team affected) — *không có số = opinion*.
3. **Goals / Non-Goals:** Non-Goals quan trọng hơn Goals — đó là ranh giới chống scope creep trong review đa đội.
4. **Alternatives (≥3):** including "do nothing" — mọi alternatives phải có cost + risk + reversibility.
5. **Decision:** phương án chọn + *lý do đánh bại alternatives* (không phải mô tả lại phương án).
6. **Risks & Mitigations:** kèm rollback plan.
7. **Open questions:** câu hỏi chưa chốt, kèm owner + deadline.

**SLA khuyến nghị:** ≤ 2 trang (trừ major redesign), review window 5–10 ngày làm việc, cần ≥ 1 reviewer ngoài team + 1 reviewer từ team bị ảnh hưởng trực tiếp.

### 5.3 Decision frameworks cho đa đội

- **RACI vs DAI:** RACI (Responsible/Accountable/Consulted/Informed) hay bị nhầm — trong kỹ thuật, **DAI** rõ hơn:
  - **D**ecided — 1 người duy nhất chốt;
  - **A**ccountable — chịu trách nhiệm hậu quả (thường = Decided);
  - **I**nformed — được notify qua RFC merge, không cần approve.
- **Lazy consensus (Apache way):** ai phản đối phải đưa alternatives + effort ước lượng trong comment window; im lặng = đồng ý. Đảo ngược gánh nặng chứng minh.
- **Decision log = source of truth:** mỗi quyết định có `deciders`, `date`, `supersedes` — query được: "Quyết định nào đang điều khiển service này?"

### 5.4 Tooling pipeline (không cần mua tool đắt)

```
GitHub/GitLab repo docs/adr/ + docs/rfc/
  ├─ PR template: ## Context / ## Alternatives / ## Decision / ## Rollback
  ├─ label: rfc → CODEOWNERS auto-request reviewer từ các team liên quan
  ├─ bot: comment reminder khi RFC quá 10 ngày (RFC staleness)
  └─ CI check: link check + word count (chặn RFC 1 dòng hoặc 50 trang)
```

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 Lifecycle của một RFC (state machine)

```mermaid
stateDiagram-v2
    [*] --> Draft: author mở PR
    Draft --> InReview: author mark "Ready for Review"
    InReview --> InReview: comments / revisions
    InReview --> DecisionMeeting: deadlock > 10 ngày
    InReview --> Accepted: ≥1 Decided approve + comment window đóng
    InReview --> Rejected: alternative thắng (ghi rõ lý do)
    DecisionMeeting --> Accepted
    DecisionMeeting --> Rejected
    DecisionMeeting --> InReview: cần thêm data
    Accepted --> Implemented: code merge
    Implemented --> Superseded: ADR mới thay thế
    Rejected --> [*]
    Superseded --> [*]
```

### 6.2 Quyết định đa đội — luồng thông tin

```mermaid
flowchart TD
    A[Trigger: thay đổi > 1 service] --> B{Tier decision?}
    B -->|1-way door| C[Viết Design Doc]
    B -->|2-way door| D[Commit message / ADR nhanh]
    C --> E[RFC review window 5-10 ngày<br/>CODEOWNERS: mọi team affected]
    E --> F{Có phản đối có luận điểm?}
    F -->|Có| G[Decision meeting time-boxed<br/>1 Decided + alternatives]
    F -->|Không / lazy consensus| H[Accepted]
    G --> H
    H --> I[Viết ADR bất biến<br/>+ inform mọi squad qua #announcements]
    I --> J[Implement theo rollback plan]
    J --> K[Retro: RFC cycle time, decision quality]
    K --> L{Cần thay đổi?}
    L -->|Có| M[ADR mới supersede ADR cũ]
    L -->|Không| N[Đóng]
```

### 6.3 Ma trận ai decide cái gì (DAI mini)

```mermaid
flowchart LR
    subgraph Squad Payment
        P[Payment team]
    end
    subgraph Squad Notification
        N[Notification team]
    end
    subgraph Platform
        PL[Platform team]
    end
    P -- "D: message schema v2" --> N
    N -- "C: consulted về consumer" --> P
    PL -- "I: informed qua RFC merge" --> P
    PL -- "D: shared infra quota" --> PL
```

Đọc sơ đồ: Payment **Decided** schema v2 (chịu hậu quả khi consumer vỡ), Notification được **Consulted** (consumer chính), Platform chỉ **Informed** — không phải mọi quyết định chạm mọi người với cùng mức độ tham gia.

---

## PART 7 — Real-World Engineering

1. **Amazon 6-pager:** mọi meeting bắt đầu bằng 30 phút đọc trong im lặng — loại bỏ "presentation bias"; quyết định ghi ngay trong meeting notes. Bài học: *async đọc > sync slide*.
2. **Google design review:** doc gửi trước ≥ 2 ngày, reviewers tập trung vào Goals/Non-Goals, "the doc is the source of truth, not the meeting". Bài học: review trên text = comment có địa chỉ, follow-up được.
3. **RFC của Rust (Rust RFC process):** numbered RFC, FCP (Final Comment Period) 10 ngày, team leads là approvers — minh họa *public* decision making cho open-source multi-team.
4. **ADR trong service repos:** mỗi service repo chứa `docs/adr/` — on-call engineer tra "vì sao hệ thống này thế này" trong 30 giây khi incident, thay vì đào Slack history.
5. **Chi phí đo được (composite case study):** trước RFC culture: median decision cycle 19 ngày, 3 incident/năm do "không ai biết quyết định của team khác"; sau 6 tháng: cycle 6 ngày, 0 incident tương tự; RFC review time-boxed giảm meeting 40%. *(Ví dụ minh họa từ case study nội bộ tổng hợp — không phải benchmark công bố.)*

---

## PART 8 — Failure Scenarios

| # | Failure | Triệu chứng | Root cause | Fix |
|---|---|---|---|---|
| F1 | **Bike-shedding** | 47 comment về naming, 0 comment về migration risk | Mọi thứ bình đẳng trong mắt reviewer | Review template bắt buộc comment theo section; time-box 10 ngày; "comment must cite risk or alternative" |
| F2 | **Design-by-committee** | Doc vay mượn mọi ý tưởng, phương án chọn = trung bình cộng | Không có 1 Decided duy nhất | Ghi rõ DAI trong header doc; 1 người chốt, chịu trách nhiệm |
| F3 | **RFC graveyard** | 15 RFC open, oldest 4 tháng, không ai dám close | Không có staleness SLA | Bot comment day 10, day 14 escalate; auto-close day 21 với "re-open if needed" |
| F4 | **Hidden veto / loudest voice** | Senior im lặng = bị hiểu là approve, rồi block lúc implement | Consensus mơ hồ | Lazy consensus: silence after window = agree; mọi veto phải kèm alternative bằng text |
| F5 | **RFC theater** | RFC được viết *sau* khi code xong để "hợp thức hóa" | Quy trình bị coi là gánh nặng | Đổi incentive: RFC bắt buộc trước ticket > 3 ngày effort; đo "% quyết định có ADR" |
| F6 | **Single point of decision maker** | Mọi RFC chờ 1 principal review, queue 3 tuần | Không phân cấp decision tier | Tiering: 2-door = teammate approve; 1-door = principal; delegation ghi trong ADR |

**Dấu hiệu phát hiện sớm (metric) cho từng failure:**

- F1 → tỷ lệ comment theo section (template bắt buộc section → đếm được comment ngoài section).
- F2 → số deciders trong header > 1 bất thường; doc không có dòng "Decided by".
- F3 → count RFC open > 14 ngày (metric từ `rfc-health.sh`).
- F4 → số "late veto" (comment block sau comment window) > 0/tháng.
- F5 → % RFC có `created_at` < commit date đầu tiên của feature branch.
- F6 → queue time chờ 1 reviewer > 7 ngày; bus factor của reviewer = 1.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

| Tiêu chí | RFC heavyweight (process đầy đủ) | RFC lightweight (template + 2 reviewer) | Slack/thread không RFC | ADR-only (viết sau) |
|---|---|---|---|---|
| **Review latency** | Cao (10–21 ngày) | Trung bình (3–7 ngày) | Thấp nhưng lossy | Không áp dụng (sau decision) |
| **Audit trail** | Xuất sắc | Tốt | Kém (search không ra) | Rất tốt cho "đã chốt" |
| **Phù hợp khi** | Multi-team, 1-way door, protocol/data format | Đa số thay đổi kỹ thuật trong 1–2 squad | Triage nhanh, 2-door | Bổ sung cho mọi quyết định |
| **Rủi ro** | Paralysis, theater | Quá nhẹ cho change lớn | Cowboy coding, incident kiểu 47 phút | Không ai viết / viết muộn |
| **Chi phí vận hành** | High (meeting + editing) | Medium | Thấp ngay, cao về sau | Low |
| **Scalability theo team** | ≥ 5 team vẫn chạy | ≤ 3 team | Bất kỳ | Bất kỳ |

**Recommendation mặc định:** Lightweight RFC (template 4 section, 2 reviewers, time-box 7 ngày) + ADR cho mọi accepted decision; heavyweight RFC chỉ cho 1-way door chạm ≥ 3 squad.

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 1 — Viết Design Doc + ADR cho tình huống đa đội (45–60 phút)

**Tình huống:** Đội Payment muốn đổi webhook retry từ exponential backoff sang dead-letter queue + manual replay; 2 squad khác consume cùng webhook.

**Bài làm:**

1. Viết Design Doc theo template (TL;DR, Context với số liệu, ≥3 alternatives gồm "do nothing", Goals/Non-Goals, Risks+Rollback).
2. Mở "RFC" (PR mô phỏng) với comment window 3 ngày — mời 2 teammate đóng vai reviewer, nhận ≥ 4 comments có luận điểm.
3. Sau khi chốt, viết ADR-00xx bất biến, supersede quyết định cũ nếu có.

**Acceptance criteria:**

- [ ] Design Doc ≤ 2 trang, có ≥ 3 alternatives, mỗi alternative có cost + reversibility.
- [ ] Non-Goals có ≥ 2 mục, chặn được scope creep (test: 1 reviewer cố ý mở rộng scope → doc trỏ vào Non-Goals để từ chối).
- [ ] ADR có đủ fields: status, context, decision, consequences, deciders, decidedAt.
- [ ] Rollback plan nêu được bước cụ thể + thời gian ước lượng (< 15 phút).

### Lab 2 — Đo và cải thiện RFC health metric (30–45 phút)

**Bài làm:**

1. Chạy `rfc-health.sh` (hoặc mô phỏng bằng JSON mẫu gồm 5 RFC với created/merged timestamps) → lấy median review time, số RFC > 14 ngày.
2. Phân tích: với median = 19 ngày, xác định 2 bottleneck (vd: thiếu reviewer ngoài team, không time-box).
3. Đề xuất thay đổi quy trình (template + bot reminder + tiering) và *dự đoán* metric sau 30 ngày — viết baseline vs target.

**Starter code — JSON mẫu + jq (chạy offline, không cần GitHub):**

```bash
# tao rfc-mau.json rồi chạy jq như Code 3.2
cat > /tmp/rfc-mau.json <<'EOF'
[
  {"number": 1,  "created": "2026-10-01T02:00:00Z", "merged": "2026-10-24T02:00:00Z"},
  {"number": 2,  "created": "2026-10-03T02:00:00Z", "merged": "2026-10-11T02:00:00Z"},
  {"number": 3,  "created": "2026-10-05T02:00:00Z", "merged": "2026-10-19T02:00:00Z"},
  {"number": 4,  "created": "2026-10-08T02:00:00Z", "merged": "2026-10-20T02:00:00Z"},
  {"number": 5,  "created": "2026-10-10T02:00:00Z", "merged": "2026-10-16T02:00:00Z"}
]
EOF
jq -r '
  [.[] | select(.merged != null)
   | (.merged | fromdateiso8601) - (.created | fromdateiso8601)
   | . / 86400] as $days
  | "Số RFC đã merge: \($days|length)
Thời gian review trung vị: \($days|sort|.[($days|length)/2|floor]|round) ngày
RFC > 14 ngày (cảnh báo): \([.[] | select((.merged != null) and (((.merged|fromdateiso8601)-(.created|fromdateiso8601))/86400 > 14))]|length)"' /tmp/rfc-mau.json
```

**Expected output (trên mẫu trên):**

```
Số RFC đã merge: 5
Thời gian review trung vị: 12 ngày
RFC > 14 ngày (cảnh báo): 1
```

**Acceptance criteria:**

- [ ] Script/jq chạy được trên JSON mẫu, output đúng 3 số liệu.
- [ ] Có ít nhất 2 bottleneck truy ngược được về 1 failure scenario trong Part 8.
- [ ] Baseline → target ghi cụ thể (vd: median 19 → ≤ 7 ngày; RFC stale > 14 ngày: 5 → ≤ 1).
- [ ] Kèm 1 "gauge metric" leading indicator (vd: % RFC có ≥ 1 reviewer ngoài team) thay vì chỉ lagging metric.

### Lab 3 (tùy chọn, mở rộng) — Decision tiering workshop (20 phút)

Chấm 8 tình huống quyết định (chọn library nội bộ, đổi API contract, đổi DB, đổi format log…) vào 2-door/1-door + ai là Decided.

**Acceptance criteria:** ≥ 7/8 đúng theo rubric; mọi 1-way door đều có plan viết RFC.

---

## PART 11 — Staff Engineer Perspective

- **Principal không viết mọi RFC — họ thiết kế *quy trình* RFC.** Leverage = template, tiering, SLA, và huấn luyện deciders; review chính các RFC 1-way door.
- **Quyết định tốt = quyết định có thể bị đảo ngược bởi evidence mới** (supersede là feature, không phải failure). Văn hóa "chốt rồi không được bàn lại" sai — văn hóa đúng là "bàn lại phải mang evidence, và record thay thế record cũ".
- **Đo bằng hành vi, không bằng số lượng doc:** metric quan trọng = time-to-decision, % incidents truy ngược được tới decision record, số RFC superseded (quá 0 = đang học; quá nhiều = chốt vội).
- **Political skill:** RFC là nơi quyền lực kỹ thuật thể hiện. Staff Engineer đảm bảo *người đúng* tham gia consult — junior bị bỏ qua = quyết định sai ẩn; senior có hidden veto = process chết. Incentive design: công nhận người viết RFC tốt ngang người ship feature.
- **Đối chiếu với bài 47 (Build vs Buy):** quyết định mua/partner *chính là* một RFC 1-way door — mọi kỹ năng này áp dụng trực tiếp.

### Case study đa-team: 3 notification stack — khi nào chốt "1 platform" và bằng chứng nào thuyết phục? (Helios Pay)

**Scenario** (composite — tổng hợp từ nhiều tình huống tương tự, số liệu minh họa): Helios Pay — fintech ~120 kỹ sư, 8 squad (Payment, Notification, Risk, Web, Mobile, Data, Platform, CS-Ops). Trong 2 quý, 3 squad tự xây notification riêng: **Squad A** dùng Kafka (backend lõi, 12 eng), **Squad B** dùng SQS (growth, 7 eng), **Squad C** dùng cron + Postgres polling (CS-Ops, 5 eng). Tổng cộng **3 codebase trùng lặp ~18.000 LOC**, **3 on-call rotation**, 3 dashboard cảnh báo riêng. Q3: incident **47 phút** — payment webhook bị drop vì Squad B đổi message format mà không ai biết (chỉ có Slack message 3 ngày trước lúc merge, không RFC). Đây là quyết định Principal-level: chạm ≥ 3 squad, đảo ngược được nhưng đắt, và sai thì mất tiền thật.

**4 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|---|---|---|
| **Notification** | 6 eng | Mở rộng SMS + email gateway Q4; muốn **1 pipeline chung** để khỏi maintain 3 format |
| **Payment** | 14 eng | Webhook phải delivery > 99.99% — sau incident 47 phút, Product đòi SLA contract với merchant |
| **Growth (Squad B)** | 7 eng | Mùa campaign Q4, ship 5 campaign mới trên SQS — **không muốn migrate giữa mùa** |
| **Platform** | 9 eng | Chi phí ops 3 stack = **1.2 FTE on-call**; muốn 1 stack để thuê lại 1 SRE |

**Xung đột ưu tiên (3 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Timeline migrate | Payment: migrate trước 1/12 khi SLA merchant có hiệu lực | Growth: migrate sau mùa campaign (15/1) | Cùng pool capacity; chưa ai quantify **cost of delay cả hai hướng** |
| Stack nào làm chuẩn | Notification: Kafka — đã chạy ổn, ordering guarantee | Platform: managed (SQS/SNS) — đừng self-host thêm gì nữa | Chưa có TCO 24 tháng cho 2 phương án; mỗi bên chỉ thấy chi phí bên mình |
| Ai trả tiền migration | Payment: "đây là rủi ro do Squad B tự đổi format" | Growth: "migration là benefit chung, phải dùng capacity Platform" | Debt policy chưa có quy tắc allocate capacity cho cross-team migration |

**Cách resolve — 5 bước, Staff làm decider-facilitator, Principal chốt tier:**

1. **Classify trước khi họp** (Part 5.3): 1-way door (message format + 3 squad) → bắt buộc heavyweight RFC; việc lặt vặt (đổi tên topic, thêm header) = 2-way door, commit message là đủ. Phân loại sai = either paralysis hoặc cowboy coding.
2. **Chấm DAI matrix TRƯỚC khi họp**: Payment = **Decided** (chịu hậu quả SLA merchant), Notification = **Consulted** (consumer chính), Growth + Platform = **Informed** (được notify qua RFC merge, không approve). Không phải mọi quyết định chạm mọi người với cùng mức tham gia — phá "mọi người phải đồng ý" (Part 4, informed consent).
3. **Tách 3 quyết định có reversibility khác nhau** (bài học L44/L49):
   - (a) **Chuẩn format cho service MỚI** — reversible, chốt trong 1 tuần: mọi notification mới đi qua unified schema v1;
   - (b) **Migration path cho 3 stack cũ** — cần TCO, schedule theo quarter: Payment migrate trước (1/12), Growth sau campaign (15/1), CS-Ops cron → unified pipeline cuối;
   - (c) **Quy tắc chống "tự đổi format"** — lightweight RFC + CODEOWNERS, hiệu lực ngay: schema change chạm ≥ 2 squad = bắt buộc RFC.

   Gộp 3 quyết định có reversibility khác nhau thành 1 = deadlock. Tách ra: Payment thắng ở (b-early), Growth có lịch rõ (b-late), Platform có luật (c).
4. **Chấm điểm bằng tiêu chí agree TRƯỚC** (chống reverse-engineer kết quả): TCO 24 tháng 30% · Reliability/ordering 25% · Ops burden 20% · Migration cost/velocity 15% · Exit cost 10% — rồi chạy weighted scoring + TCO (mục dưới).
5. **RFC 1 trang, comment window 7 ngày, 1 approver duy nhất** (Staff Platform), silence = consent; ghi rõ **revisit date** (sau 6 tháng) và **kill criteria** (chi phí > $12K/tháng HOẶC SLA < 99.99% → tự động xem lại ADR). Đo trước/sau 90 ngày: on-call load, incident, % RFC có record.

**Kết quả (mô phỏng, 90 ngày):**

- 0 incident tương tự "tự đổi format" (quý trước: 1 × 47 phút; ước tính mất ~$12K conversion theo composite case).
- 3 stack → **2 stack có chủ đích** (unified pipeline + SQS giữ cho campaign — có ADR ghi lý do "không migrate, đây là quyết định").
- Ops burden: **1.2 FTE → 0.5 FTE on-call (−58%)**; Platform dùng phần tiết kiệm để cover 1 SRE thay vì hiring thêm.
- Median decision cycle cho thay đổi đa-team: **19 ngày → 6 ngày (−68%)**; % incident truy ngược được decision record: **0% → 90%**.
- ROI của 24h RFC effort: tiết kiệm ~$9.5K/tháng ops + tránh ~$12K incident → **ROI ≈ 4.0 trong 3 tháng**.
- **Anti-pattern đã tránh**: "đóng băng mọi thứ rồi migrate big-bang" — phương án B trong bảng TCO dưới *đắt hơn cả status quo* vì cost of delay mùa campaign nuốt hết tiết kiệm ops.

### Phân tích định lượng: TCO 24 tháng, ROI, org metrics, sensitivity

Principal không bàn "stack nào hay hơn" — bàn *tổng chi phí 24 tháng, lợi tức bao nhiêu, quyết định có robust trước sai lệch không*. Số liệu case study Helios Pay (mô phỏng; loaded cost **$85/h**; eng-month $15K; 1 SRE fully-loaded $165K/năm):

**1. TCO 24 tháng — 3 phương án (cùng scope chức năng):**

| Hạng mục (24 tháng) | A: Giữ 3 stack (status quo) | B: Đóng băng, migrate big-bang 1 stack trong 6 tuần | C: Unified pipeline theo schedule — **đã chọn** |
|---|---|---|---|
| Migration principal (giờ × $85) | — | 1200h = $102K | 720h = $61.2K |
| Ops burden (on-call) | 1.2 FTE × 24 tháng = 24 FTE-month × $13.75K = **$330K** | 0.5 FTE = **$105K** | 0.5 FTE = **$105K** |
| Incident (đổi format không báo) | 4/tháng × 4h × 24 = 384h = $32.6K + business loss $12K × 4 = **$80.6K** | 0 trong 6 tuần freeze; sau đó ~$20K | 0 sau khi RFC hiệu lực = **$0** |
| Cost of delay | $0 | **$25K** penalty SLA merchant (trễ 1 tháng) + **$180K** lost campaign (Growth bị chặn 6 tuần × $30K/tuần) | $0 (Growth migrate sau campaign theo lịch) |
| **TCO 24 tháng** | **≈ $410.6K** | **≈ $427K** | **≈ $166.2K** ✓ |

**Đọc bảng**: phương án B (big-bang "cho đúng") *đắt hơn cả status quo* — $205K cost of delay nuốt hết $210K tiết kiệm interest. Đây là lý do "theo schedule" không phải "đóng băng": slice theo reversibility (Payment trước, Growth sau campaign) lấy cả tiết kiệm ops lẫn $0 CoD. **Break-even phương án C**: $61.2K principal ÷ tiết kiệm ~$11.7K/tháng so với A ≈ **5.2 tháng** — nằm trong 24 tháng, và dưới revisit date 6 tháng.

**2. ROI và payback (công thức áp dụng cho mọi RFC-initiative):**

```
Net saving/tháng = Δops ($11.25K) + Δincident ($6.7K) − RFC maintenance (~$0.5K) ≈ $17.5K/tháng
ROI 24 tháng = (17.5 × 24 − 61.2) / 61.2 ≈ 5.8  → mỗi $1 đầu tư RFC trả về ~$5.8
Payback = 61.2 ÷ 17.5 ≈ 3.5 tháng (dưới cả revisit date 6 tháng)

"Decision cost %" = RFC effort / capacity = 24h / (8 eng × 80h) ≈ 3.8% capacity — đó là mức phí process
  hợp lý; >15% nghĩa là heavyweight RFC đang giết velocity (xem Part 9, F1/F5)
```

**3. Org metrics — dashboard sức khỏe RFC culture (5 chỉ số, lấy từ decision log + rfc-health.sh):**

| Metric | Công thức / nguồn | Baseline (trước) | Target 90 ngày | Cảnh báo nếu |
|---|---|---|---|---|
| **Decision cycle time** | median(created → accepted) từ RFC log | 19 ngày | ≤ 7 ngày | > 14 ngày = RFC graveyard (F3) |
| **Decision coverage** | % thay đổi đa-team có ADR trước khi merge | ~20% | ≥ 90% | < 50% = RFC theater (F5) |
| **Incident traceability** | % incident truy ngược được decision record | 0% | ≥ 85% | < 60% = record không sống trong thực tế |
| **Stale RFC ratio** | RFC open > 14 ngày / tổng RFC | 35% | ≤ 10% | > 20% = graveyard (F3) |
| **Late veto rate** | số comment block sau comment window / tháng | 3/tháng | 0 | > 0 = hidden veto (F4) |

**Guardrail anti-gaming**: 3 chỉ số dưới chỉ có nghĩa khi đi cùng 2 chỉ số trên — số RFC merge cao nhưng decision coverage thấp = theater; cycle time nhanh nhưng late veto cao = consensus giả. Đây là lý do dashboard phải xem *bộ*, không xem từng ô.

**4. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|---|---|---|---|
| Ops burden ±30% | 0.84–1.56 FTE | A: $276K–$545K; C: $135K–$197K | **Không** — C vẫn thắng mọi mức; đừng dùng "chưa chắc ops thật" làm cái cớ trì hoãn |
| CoD campaign Growth = $0 | Đàm phán được dời campaign | B rơi xuống ≈ $222K | B vẫn thua C ($166K) — big-bang không thắng kể cả khi CoD = 0 |
| Migration effort +50% | 720h → 1080h | C ≈ $197K | C vẫn thắng; nhưng **payback nhảy lên ~4.7 tháng** → revisit date vẫn OK |
| Chỉ big-bang được | Schema coupling cứng hơn ước tính, không tách theo schedule | C không tồn tại; phải chọn A hoặc B | **Đổi** — khi đó B cần RFC + đàm phán CoD với Growth *trước* khi commit; đây mới là lúc họp đa-team |
| Loaded cost $85 ± 30% | $60–$110/h | Thứ tự A/B/C giữ nguyên | Không — chi phí lao động scale đồng đều mọi phương án |

> **Quy tắc sensitivity cho Principal:** nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu (đo on-call thật, verify contract SLA, estimate migration spike 1 ngày) rồi chốt. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date vào decision record. Trường hợp C ở trên thắng trên mọi trục hợp lý = chắc chắn; ngoại lệ "chỉ big-bang được" chính là lý do phải estimate coupling bằng spike, không phải ngồi bàn vô hạn.

### Template: RFC 1 trang + decision tiering + governance checklist

RFC tốt không dài — RFC tốt buộc người viết *định lượng* thay vì mô tả. Template dưới đây điền được cho mọi initiative đa-team (dán vào PR template / issue tracker). Đây là template cụ thể thay vì "viết design doc đi" chung chung: mỗi mục có sẵn chỗ điền, reviewer biết chính xác đang thiếu gì.

```markdown
# RFC: [Tên initiative]
**Author**: [Tên] · **Status**: Draft / In-review / Approved / Superseded-by-[X]
**Date**: YYYY-MM-DD · **Review deadline**: YYYY-MM-DD (7 ngày kể từ gửi)
**Affected teams**: [Team A, Team B, ...] · **Blast radius**: [1–5]
**Door type**: [1-way / 2-way] · **Tier**: [T1 lightweight / T2 heavyweight — xem bảng tiering]

## 1. Problem (3–4 dòng, CÓ SỐ)
[Kể chuyện. Ví dụ: "3 stack trùng lặp 18.000 LOC, 1.2 FTE on-call,
incident 47 phút do tự đổi format, median decision cycle 19 ngày."]

## 2. Alternatives (≥3, gồm "do nothing")
| Alternative | Cost 24 tháng | Reversibility | Lý do loại |
|---|---|---|---|
| A: status quo | $410.6K | — | incident + ops tiếp tục |
| B: big-bang 6 tuần | $427K | thấp | CoD $205K nuốt tiết kiệm |
| C: schedule theo reversibility | $166.2K | cao | **đã chọn** |

## 3. Decision + DAI
Decided: [@tên] · Consulted: [tên consumer chính] · Informed: [mọi squad qua RFC merge]
Lý do đánh bại alternatives (1–2 dòng, trỏ vào bảng trên).

## 4. Cost & timeline
- Principal: [X giờ] × [$85/h] = [$Z]
- Break-even: [N tháng] · Ship date: [YYYY-MM-DD]

## 5. Risks & pre-mortem (≥3 nguyên nhân nếu FAIL)
1. [coupling cứng hơn ước tính]
2. [team bị pull vào feature khác, không capacity review]
3. [format mới miss edge case, regression production]

## 6. Rollback conditions (định lượng)
Bị HỦY nếu sau [N ngày]: [metric A] không đạt [ngưỡng] HOẶC [metric B] vượt [ngưỡng].
Rollback plan: [revert flag / giữ dual-run / ghi ACCEPTED_RISK] — dưới 15 phút.

## 7. Decision log (điền SAU review)
Quyết định: [approve/reject/defer] · Lý do: [1–2 dòng] · Ngày: YYYY-MM-DD
Revisit date: [tối đa 90 ngày] · Kill criteria: [ngưỡng tự động xem lại ADR]
Link ADR-xxxx / PR:
```

**Decision tiering — quyết định nào cần heavyweight RFC** (dùng trước khi viết; tránh RFC theater cho việc nhỏ và cowboy coding cho việc lớn):

| Tier | Điều kiện (đủ 1 = tier đó) | Quy trình | SLA |
|---|---|---|---|
| **T0 — 2-door** | Đảo ngược được < 1 ngày, không chạm team khác (đổi tên, thêm header, library nội bộ) | Commit message + ADR nửa trang nếu cần | Same-day |
| **T1 — Lightweight RFC** | Đụng 1–2 squad, reversible trong 1 sprint, không đổi contract ngoài | Template 4 section, 2 reviewer, 1 approver | 3–7 ngày |
| **T2 — Heavyweight RFC** | 1-way door (protocol, migration, data format) *hoặc* chạm ≥ 3 squad *hoặc* có $ impact | Template đầy đủ 7 section, comment window 7–10 ngày, decision meeting time-box nếu deadlock > 10 ngày, Principal review | 7–14 ngày, có bot staleness day 10 |

**Governance checklist — mỗi tháng, Staff/Principal chạy trên dashboard:**

- [ ] 5 org metrics (bảng trên) nằm trong target; nếu ≥ 2 chỉ số đỏ → mở retro quy trình, không đổ lỗi team.
- [ ] Mọi ADR accepted có `deciders`, `decidedAt`, `revisit date` — thiếu = record chết.
- [ ] Số RFC superseded: quá 0 = đang học (tốt); quá nhiều = chốt vội (tệ) — điều tra nguyên nhân.
- [ ] ≥ 1 RFC mỗi tháng bị reject có lý do bằng văn bản — 0 reject = review không thật.
- [ ] % RFC có ≥ 1 reviewer ngoài team viết ≥ 60% — thấp = groupthink.
- [ ] Incident gần nhất truy ngược được decision record trong < 30 phút — không được = đào Slack history vẫn xảy ra.

> **Bài học Principal từ case:** Principal không thắng bằng quyền lực ("tôi quyết") mà bằng *artifact*: DAI matrix buộc tham gia đúng người, TCO buộc trade-off thành số, tiering buộc đúng quy trình cho đúng mức độ, decision log + revisit date buộc quyết định có cửa thoát. Khi 4 team cãi nhau, câu "hãy nhìn TCO và bảng tiering" chấm dứt tranh luận nhanh hơn mọi cuộc họp alignment — đúng tinh thần Part 11: *quyết định tốt = quyết định có thể bị đảo ngược bởi evidence mới*.

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1, KHÔNG đáp án)

### Câu hỏi ngắn (5)

1. Phân biệt ADR, Design Doc và RFC: mỗi loại trả lời câu hỏi gì, tuổi thọ ra sao, kết quả của RFC là gì?
2. "Lazy consensus" hoạt động như thế nào? Vì sao nó đảo ngược gánh nặng chứng minh so với "ai cũng phải approve"?
3. Khi nào cần heavyweight RFC thay vì lightweight RFC? Cho 2 ví dụ 1-way door trong hệ thống payment.
4. Một RFC open 16 ngày, 2 reviewer im lặng, 1 senior comment vặt về naming. Quy trình đúng theo Part 5 và Part 8 nên xử lý ra sao (các bước cụ thể)?
5. Viết 4 section tối thiểu của Design Doc và giải thích vì sao Non-Goals thường quan trọng hơn Goals trong review đa đội.

### Câu hỏi trắc nghiệm (3)

6. Dịch vụ có 3 squad cùng consume message schema. Theo DAI matrix, điều nào đúng nhất khi schema đổi?
   - A. Mọi squad phải approve trước khi merge
   - B. 1 squad Decided + squad khác Informed qua RFC, consult từ consumer chính
   - C. Senior nhất trong 3 squad approve thay mặt
   - D. Không cần RFC vì chỉ đổi schema
7. Metric nào cho thấy RFC culture đang "theater" (Part 8, F5)?
   - A. Số RFC merge mỗi quý tăng
   - B. Median review time < 3 ngày nhưng % quyết định có ADR ≈ 0 và incident vẫn truy không ra record
   - C. Số comment mỗi RFC tăng
   - D. Có bot reminder
8. ADR-0001 bị ADR-0007 thay thế. Trạng thái đúng của ADR-0001 và truy vết như thế nào?
   - A. deleted
   - B. superseded, ADR-0007.supersedes = ADR-0001
   - C. deprecated nhưng không link
   - D. accepted song song

### Câu hỏi phân tích (2)

9. Công ty 120 engineers, hiện 0 RFC, incident do đổi format không báo. Lập lộ trình 30–60–90 ngày để dựng RFC culture, nêu metric cho từng giai đoạn và 1 rủi ro văn hóa + cách giảm thiểu.
10. Một principal phản đối mọi lightweight RFC ("phải heavyweight mới chắc chắn"). Phân tích trade-off bằng bảng Part 9 và đề xuất thỏa hiệp test được — tiêu chí nào chứng minh lightweight đủ an toàn cho team này?

### Câu hỏi mở (1)

11. Thiết kế "decision review retro" hàng tháng: 5 câu hỏi, dùng data gì (từ git/PR/metric nào), và bạn sẽ đổi gì trong quy trình nếu 3 quyết định gần nhất đều phải revert trong 60 ngày?

---

## PART 13 — Flashcards (≥5)

1. **Q:** RFC vs ADR khác nhau cơ bản ở đâu? **A:** RFC = quy trình review/đồng thuận trước quyết định; ADR = bản ghi bất biến của quyết định đã chốt (kết quả của RFC).
2. **Q:** One-door vs two-door decision? **A:** 1-way door = khó đảo ngược (protocol, migration) → bắt buộc RFC; 2-way door = đảo ngược được → commit message/ADR nhanh.
3. **Q:** DAI gồm những gì? **A:** Decided (1 người chốt), Accountable (chịu hậu quả), Informed (được notify, không approve).
4. **Q:** Lazy consensus là gì? **A:** Im lặng sau comment window = đồng ý; phản đối phải kèm alternative + effort estimate.
5. **Q:** 3 failure mode kinh điển của RFC culture? **A:** Bike-shedding, design-by-committee (không có Decided), RFC graveyard (không staleness SLA).
6. **Q:** SLA review RFC khuyến nghị? **A:** 5–10 ngày làm việc, time-box, ≥ 1 reviewer ngoài team; stale warning day 10.
7. **Q:** Khi nào supersede một ADR? **A:** Khi evidence mới hoặc điều kiện thay đổi — ADR cũ chuyển status superseded, ADR mới link ngược, không bao giờ xóa.
8. **Q:** Dấu hiệu "RFC theater"? **A:** RFC viết sau code xong; % quyết định có record thấp dù số RFC cao.

---

## PART 14 — Summary & Completion Criteria

**Tóm tắt 5 ý chính:**

1. Quyết định kỹ thuật là hàng hóa có chi phí lưu trữ — không ghi lại = incident lặp lại (case 47 phút webhook).
2. Stack artifact: RFC (process) → Design Doc (content, ≥3 alternatives) → ADR (immutable record, supersede được).
3. DAI + lazy consensus thay cho consensus mơ hồ: 1 Decided, mọi phản đối phải bằng văn bản có luận điểm.
4. Đo culture bằng time-to-decision, stale RFC count, % incident truy ngược được decision record — không bằng số doc.
5. Chống failure bằng template + time-box + tiering + staleness bot; heavyweight RFC chỉ cho 1-way door đa đội.

**Completion criteria (checklist học viên):**

- [ ] Viết được 1 Design Doc ≤ 2 trang đạt mọi section của Part 5.2
- [ ] Tạo được ADR với đủ fields, demonstrate supersede trên registry (Lab 1)
- [ ] Chạy được rfc-health.sh / jq và đọc đúng 3 metric (Lab 2)
- [ ] Phân loại đúng 8/10 tình huống vào 1-door/2-door + DAI (Lab 3)
- [ ] Trả lời được Assessment 5+3+2+1 mà không cần đáp án mẫu
- [ ] Áp dụng được cho bài sau: dùng RFC framework để chốt quyết định technical debt trong Lesson 49

**Đường dẫn kỹ thuật HTML (khi chuyển sang lesson_48.html):** file self-contained, `<link href="../../assets/css/style.css">` + inline fallback vars, Prism.js CDN + nút copy từng block, TOC cố định (14 PART), dark mode toggle, Mermaid CDN (`mermaid.initialize({startOnLoad:true})`), progress checkbox lưu `localStorage['lesson48-progress']`, không absolute path, không nguồn bịa (các case study là composite minh họa, nêu rõ trong bài).
