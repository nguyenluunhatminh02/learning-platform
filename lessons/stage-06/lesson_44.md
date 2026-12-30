# Lesson 44: Ra Quyết Định Kỹ Thuật và Architecture Decision Records (ADR)

> **Stage 6 – Leadership | Module: Technical Decision Making**
> Nghệ thuật lãnh đạo qua mỗi lựa chọn kiến trúc

---

## PART 1 – Learning Objectives

### Thông tin bài học

| Trường | Giá trị |
|---|---|
| **Tên bài** | Ra Quyết Định Kỹ Thuật và Architecture Decision Records (ADR) |
| **Module** | Stage 6 – Leadership |
| **Thời lượng ước tính** | 90–120 phút |
| **Ngôn ngữ** | Tiếng Việt (lý thuyết) · TypeScript (code) |

### Mục tiêu học tập

Sau khi hoàn thành bài này, bạn sẽ có thể:

1. Hiểu bản chất của **technical decision making** ở cấp Senior / Staff / Principal.
2. Nắm vững framework ra quyết định kỹ thuật: khi nào cần quyết định, ai tham gia, mức độ reversibility.
3. Thành thạo **Architecture Decision Records (ADR)**: cấu trúc, mục đích, cách viết hiệu quả.
4. Phân biệt được **reversible vs irreversible** decisions và áp dụng one-way door / two-way door framework.
5. Xây dựng được ADR process cho team: từ proposal → approval → retirement.
6. Áp dụng decision records vào thực tế: tracking architectural choices, onboarding mới, audit kiến trúc.
7. Hiểu mối liên hệ giữa **decision quality** và **organizational learning**.

### Prerequisites

- Đã hoàn thành **Lesson 43: System Design – Real-time Chat System**.
- Có kinh nghiệm thiết kế system ở mức medium-scale.
- Hiểu cơ bản về distributed systems, microservices patterns.
- Đã từng tham gia technical discussions trong team.

### Liên hệ bài trước / bài sau

- **Bài trước (Lesson 43):** Bạn đã design một real-time chat system từ scratch — chọn WebSocket, chọn message broker, chọn storage. Bài này dạy cách **document và communicate** những quyết định đó sao cho team hiểu, follow và learn từ chúng. Thiết kế mà không document = kiến trúc chỉ sống trong đầu một người.
- **Bài sau (Lesson 45):** Mở rộng sang **cross-team collaboration** — cách influence decisions ở phạm vi lớn hơn, negotiate với stakeholders, và build consensus across organizations. ADR là nền tảng: không có artifact chung thì không có influence dựa trên bằng chứng.

---

## PART 2 – Problem First

### Tình huống mở đầu

Bạn join một công ty fintech 3 năm tuổi. System đang chạy production với 500K users. Bạn cần thêm feature mới: **multi-currency support**. Bạn hỏi Tech Lead:

> "Tại sao mình dùng PostgreSQL thay vì MongoDB cho transaction data?"

Tech Lead: *"Anh không biết, hỏi anh Architect cũ đi."*

Bạn hỏi Architect cũ (đã nghỉ 1 năm trước): không ai biết. Bạn dành **2 tuần research**, cuối cùng phát hiện quyết định đó ĐÚNG — PostgreSQL phù hợp hơn — nhưng team đã waste 2 weeks và risk production stability chỉ vì không ai capture lý do.

### Vấn đề kỹ thuật thực sự

| # | Vấn đề | Hậu quả |
|---|---|---|
| 1 | Không có documentation về **WHY** chúng ta chọn technology X thay vì Y | Rediscover lại mỗi lần cần context |
| 2 | Mỗi người mới join phải rediscover decisions từ đầu | Onboarding 3–6 tháng thay vì 1 tháng |
| 3 | Không biết decision nào còn valid, decision nào outdated | Implement theo pattern đã lỗi thời |
| 4 | Repeat same mistakes: team A reject Kafka, team B chọn Kafka mà không biết team A đã evaluate | Duplicate effort, kiến trúc mâu thuẫn |
| 5 | Technical debt vô hình: không track được tại sao code structure như vậy | "Tại sao code ở đây kỳ vậy?" — không ai trả lời được |
| 6 | Decision-making paralysis: không biết ai có quyền quyết định | Meetings kéo dài, không có kết luận |
| 7 | Knowledge bus-factor = 1 | Người duy nhất biết lý do nghỉ việc = mất kiến trúc |

### Câu hỏi kích thích tư duy

1. Nếu bạn là Principal Engineer, bạn sẽ giải quyết vấn đề này như thế nào?
2. Làm sao để **capture institutional knowledge** mà không phụ thuộc vào individual memory?
3. Decision nào nên document, decision nào không cần? (Câu trả lời: không phải mọi decision — đó là failure mode "ADR fatigue", xem Part 8.)

**Gợi ý mở đầu:** Vấn đề không phải là team không có kỹ năng ra quyết định — họ ra quyết định mỗi ngày. Vấn đề là quyết định không được **lưu trữ đúng format, đúng chỗ, đúng thời điểm**, nên organizational learning không xảy ra.

---

## PART 3 – Runnable Code First

ADR không phải là code, nhưng để hiểu workflow và data model, chúng ta build một **ADR Management System** bằng TypeScript.

### Code Example 1: ADR Data Model và Lifecycle

```typescript
// adr-manager.ts
// ADR lifecycle states và data structure
interface ADR {
  id: string;                    // ADR-0001, ADR-0002
  title: string;                 // 'Use PostgreSQL for transaction data'
  status: ADRStatus;             // proposed | accepted | deprecated | superseded
  date: string;                  // ISO date
  deciders: string[];            // ['Tech Lead', 'Staff Engineer', 'Principal']
  context: string;               // Vấn đề cần giải quyết
  decision: string;              // Quyết định cụ thể
  consequences: string[];        // Hệ quả (tích cực & tiêu cực)
  supersededBy?: string;         // Link đến ADR mới nếu bị replace
  tags: string[];                // ['database', 'transaction', 'postgresql']
}

type ADRStatus = 'proposed' | 'accepted' | 'deprecated' | 'superseded';

class ADRManager {
  private adrs: Map<string, ADR> = new Map();

  // Create new ADR
  createADR(adr: Omit<ADR, 'id' | 'status' | 'date'>): ADR {
    const newADR: ADR = {
      ...adr,
      id: this.generateNextId(),
      status: 'proposed',
      date: new Date().toISOString()
    };
    this.adrs.set(newADR.id, newADR);
    return newADR;
  }

  // Transition ADR through lifecycle
  acceptADR(id: string, approvedBy: string[]): void {
    const adr = this.adrs.get(id);
    if (!adr) throw new Error('ADR not found');
    if (adr.status !== 'proposed') {
      throw new Error('Only proposed ADRs can be accepted');
    }
    adr.status = 'accepted';
    adr.deciders = approvedBy;
  }

  // Supersede old ADR with new one
  supersedeADR(oldId: string, newId: string): void {
    const oldADR = this.adrs.get(oldId);
    const newADR = this.adrs.get(newId);
    if (!oldADR || !newADR) throw new Error('ADR not found');

    oldADR.status = 'superseded';
    oldADR.supersededBy = newId;
  }

  // Query ADRs by tag
  findByTag(tag: string): ADR[] {
    return Array.from(this.adrs.values())
      .filter(adr => adr.tags.includes(tag));
  }

  private generateNextId(): string {
    const num = this.adrs.size + 1;
    return `ADR-${String(num).padStart(4, '0')}`;
  }
}

// Usage example
const manager = new ADRManager();

// Create ADR
const adr1 = manager.createADR({
  title: 'Use PostgreSQL for transaction data',
  context: 'We need ACID compliance for financial transactions',
  decision: 'PostgreSQL over MongoDB because of strong consistency requirements',
  consequences: [
    'Pros: ACID compliance, mature ecosystem, strong consistency',
    'Cons: Less flexible schema, harder to scale horizontally'
  ],
  deciders: ['Tech Lead', 'Staff Engineer'],
  tags: ['database', 'transaction', 'postgresql']
});

manager.acceptADR(adr1.id, ['Tech Lead', 'Staff Engineer', 'Principal']);
console.log('ADR accepted:', adr1.status); // 'accepted'

// Later, create new ADR that supersedes
const adr2 = manager.createADR({
  title: 'Migrate to CockroachDB for global distribution',
  context: 'Need multi-region deployment with low latency',
  decision: 'CockroachDB (PostgreSQL-compatible) for global scale',
  consequences: [
    'Pros: Distributed, PostgreSQL-compatible, global consistency',
    'Cons: More complex operations, higher cost'
  ],
  deciders: ['Principal Engineer', 'VP Engineering'],
  tags: ['database', 'distributed', 'cockroachdb']
});

manager.supersedeADR(adr1.id, adr2.id);
console.log('Old ADR status:', manager['adrs'].get(adr1.id)?.status); // 'superseded'
```

**Cách chạy:**

```bash
# Lưu file adr-manager.ts rồi chạy:
npx ts-node adr-manager.ts
# Hoặc với Node 22+ (native type stripping):
node --experimental-strip-types adr-manager.ts
```

**Expected output:**

```
ADR accepted: accepted
Old ADR status: superseded
```

**Giải thích từng bước:**

1. `ADR` interface định nghĩa **toàn bộ schema** — mỗi field bắt buộc trả lời một câu hỏi: *cái gì* (id, title), *khi nào* (date), *ai* (deciders), *tại sao* (context), *quyết định gì* (decision), *hệ quả gì* (consequences).
2. `ADRStatus` là finite state machine: `proposed → accepted → (deprecated | superseded)`. TypeScript union type chặn status invalid tại compile time.
3. `createADR` tự sinh ID tuần tự và luôn start ở `proposed` — không cho phép tạo ADR đã accepted (tránh "political ADR", xem Part 8).
4. `acceptADR` enforce transition hợp lệ: chỉ `proposed` mới accept được. Throwing error khi sai state = guardrail chống thao túng lịch sử quyết định.
5. `supersedeADR` **không xóa** ADR cũ — chỉ đổi status và link sang ADR mới. Đây là nguyên tắc bất biến: *ADRs are never deleted*.
6. `findByTag` minh họa retrieval: trong thực tế bạn cần find "những quyết định nào liên quan đến database?" trước khi quyết định thứ 101.

**Cách kiểm tra:** Thử gọi `acceptADR` với ADR đã accepted → phải throw `'Only proposed ADRs can be accepted'`. Thử `supersedeADR` với id không tồn tại → throw `'ADR not found'`.

---

### Code Example 2: Decision Framework — phân loại quyết định

```typescript
// decision-framework.ts
interface Decision {
  reversibility: 'reversible' | 'irreversible';
  impact: 'low' | 'medium' | 'high' | 'critical';
  cost: 'low' | 'medium' | 'high';
  timeSensitivity: 'urgent' | 'normal' | 'can-wait';
}

class DecisionFramework {
  // One-way door: irreversible, high impact
  // Two-way door: reversible, can undo
  classifyDecision(decision: Decision): {
    type: 'one-way-door' | 'two-way-door';
    process: 'full-review' | 'lightweight' | 'delegate';
    documentation: 'full-adr' | 'lightweight-adr' | 'no-adr';
  } {
    const isOneWay = decision.reversibility === 'irreversible' ||
                     decision.impact === 'critical';

    if (isOneWay) {
      return {
        type: 'one-way-door',
        process: 'full-review',
        documentation: 'full-adr'
      };
    }

    if (decision.cost === 'high' || decision.impact === 'high') {
      return {
        type: 'two-way-door',
        process: 'lightweight',
        documentation: 'lightweight-adr'
      };
    }

    return {
      type: 'two-way-door',
      process: 'delegate',
      documentation: 'no-adr'
    };
  }

  evaluateExamples(): void {
    const examples = [
      {
        name: 'Choose database technology',
        decision: {
          reversibility: 'irreversible' as const,
          impact: 'critical' as const,
          cost: 'high' as const,
          timeSensitivity: 'normal' as const
        }
      },
      {
        name: 'Choose logging library',
        decision: {
          reversibility: 'reversible' as const,
          impact: 'low' as const,
          cost: 'low' as const,
          timeSensitivity: 'can-wait' as const
        }
      },
      {
        name: 'Choose API framework',
        decision: {
          reversibility: 'reversible' as const,
          impact: 'medium' as const,
          cost: 'medium' as const,
          timeSensitivity: 'normal' as const
        }
      }
    ];

    examples.forEach(ex => {
      const result = this.classifyDecision(ex.decision);
      console.log(`${ex.name}:`);
      console.log(`  Type: ${result.type}`);
      console.log(`  Process: ${result.process}`);
      console.log(`  Documentation: ${result.documentation}\n`);
    });
  }
}

const framework = new DecisionFramework();
framework.evaluateExamples();
```

**Cách chạy:** `npx ts-node decision-framework.ts`

**Expected output:**

```
Choose database technology:
  Type: one-way-door
  Process: full-review
  Documentation: full-adr

Choose logging library:
  Type: two-way-door
  Process: delegate
  Documentation: no-adr

Choose API framework:
  Type: two-way-door
  Process: lightweight
  Documentation: lightweight-adr
```

**Giải thích từng bước:**

1. `Decision` interface buộc người ra quyết định **tự trả lời 4 câu** trước khi bàn: reversibility, impact, cost, time-sensitivity. Không trả lời được = chưa đủ thông tin để decide.
2. Luật phân loại: `irreversible OR critical → one-way door`. Điều này lấy từ framework của Jeff Bezos (two-way door / one-way door) — quyết định đằng sau cửa một chiều cần full review vì không quay lại được.
3. Branch thứ hai (`cost high OR impact high`) = two-way door nhưng **đáng để lightweight review** — reversible nhưng sai sẽ tốn tiền.
4. Branch cuối = delegate: reversible + cheap + low impact → đừng dành meeting 2 tiếng cho nó. Đây là thuốc giải cho **decision paralysis**.
5. `documentation` trả lời thẳng câu hỏi "có cần ADR không": `full-adr` / `lightweight-adr` / `no-adr`. Over-documentation là failure mode phổ biến nhất (Part 8, failure 1).

**Cách kiểm tra:** Thêm example "Chọn cloud provider: irreversible, critical" → phải ra `one-way-door / full-review / full-adr`. Example "Đổi màu log level: reversible, low, low" → `two-way-door / delegate / no-adr`.

---

## PART 4 – First Principles Explanation

### 4.1 Bản chất (What & Why)

**Định nghĩa:** *Technical Decision Making* là process xác định, evaluate và chọn giữa các alternatives kỹ thuật dựa trên constraints, trade-offs và business context. **ADR (Architecture Decision Record)** là artifact capture quyết định đó cho future reference — bao gồm cả *lý do*, không chỉ *kết quả*.

**Tại sao quan trọng:**

- **Institutional memory:** capture knowledge beyond individual heads. Người đến rồi đi, quyết định phải ở lại.
- **Alignment:** everyone understands **WHY** we made this choice — không phải chỉ *cái gì* đã chọn.
- **Accountability:** clear ownership và decision rationale. Ai quyết định, người đó chịu trách nhiệm.
- **Learning:** future teams learn from past decisions — kể cả khi decision đã sai.
- **Auditability:** compliance và regulatory requirements (fintech, healthcare bắt buộc chứng minh *tại sao* kiến trúc là như vậy).

### 4.2 Core Principles (5 nguyên tắc bất biến)

1. **Decisions should be documented at the time they are made, not retroactively.** Viết sau = memory đã méo mó, bias đã xâm nhập (xem failure "Political ADRs").
2. **Context is as important as the decision itself.** Trong 5 năm nữa, ai đó cần biết *bối cảnh* để quyết định có còn đúng không — không chỉ biết "chúng ta đã chọn Kafka".
3. **Consequences (both positive and negative) must be explicit.** ADR chỉ list điểm tích cực = propaganda, không phải engineering.
4. **ADRs are living documents — they can be superseded but never deleted.** Lịch sử quyết định là data quý giá: *"Chúng ta đã từng thử X và từ bỏ vì Y"* ngăn team lặp lại sai lầm.
5. **Not every decision needs an ADR — match documentation to impact.** ADR cho mọi thứ nhỏ = ADR fatigue = người ta ngừng đọc ADR (xem Part 8).

### 4.3 Internals: ADR Lifecycle

```
1. Proposed   — Decision under consideration, open for discussion
2. Accepted   — Decision approved, implementation begins
3. Deprecated — Decision no longer valid nhưng chưa có replacement
4. Superseded — New decision replaces this one (có link đến successor)
```

**Anatomy của một ADR:**

| Section | Trả lời câu hỏi | Ghi chú |
|---|---|---|
| Header | Cái gì, khi nào, ai? | ID, title, date, status, deciders |
| Context | Vấn đề là gì? | Problem statement, constraints, requirements |
| Decision | Chọn gì, tại sao? | Specific choice + rationale |
| Consequences | Được gì, mất gì, rủi ro gì? | Positive, negative, risks — phải balanced |
| Compliance | Đáp ứng requirement gì? | Regulatory/business requirements |
| Notes | Còn gì nữa? | Meeting notes, references, links |

**Decision Quality Criteria:**

- **Informed** — dựa trên data, không chỉ opinion.
- **Timely** — quyết định khi cần, không quá sớm (speculative) hay quá muộn (blocked).
- **Reversible** — biết được decision có undo được không (đây chính là one-way/two-way door).
- **Aligned** — nhất quán với business goals và architecture principles.
- **Communicated** — mọi stakeholder aware và understand.

### 4.4 Data Flow

**Decision-making flow:**

```
Problem identified → Alternatives generated → Evaluation criteria defined
→ Trade-offs analyzed → Decision made → ADR written → ADR reviewed
→ ADR accepted → Implementation → Monitoring → (ADR superseded if needed)
```

**Knowledge flow:**

```
ADR created → Stored in repository → Indexed by tags → Discoverable by team
→ Referenced in code reviews → Used in onboarding → Informs future decisions
```

Lưu ý vòng lặp: ADR **informs future decisions** — đó là organizational learning. Không có vòng lặp này, mỗi quyết định là island.

### 4.5 Memory & Performance (Storage, Retrieval, Maintenance)

- **Storage:** ADRs là Markdown files trong version control (Git), organized theo date hoặc topic. Lý do: diff được, review được như code, search được, không cần database.
- **Retrieval:** searchable by ID, title, tags, status; render as HTML để browse (ví dụ: Log4brains, adr-tools).
- **Maintenance:** periodic review (quarterly) để identify deprecated ADRs, ensure alignment với current architecture hiện tại.

### 4.6 Giả định (Assumptions)

- Team có version control (Git) và code review process.
- Team values documentation và knowledge sharing.
- Decision makers có authority và accountability.
- Organization hỗ trợ lightweight documentation practices.

Nếu một trong các giả định sai (ví dụ: không ai review code), ADR process sẽ chết trong 1 tháng — đó không phải failure của ADR mà là failure của môi trường tổ chức.

---

## PART 5 – Deep Technical Exploration

### 5.1 Architecture: ADR Repository Structure

```
docs/adr/
  ├── 0001-use-postgresql-for-transactions.md
  ├── 0002-choose-kafka-for-event-streaming.md
  ├── 0003-adopt-microservices-architecture.md
  ├── template.md
  └── README.md          (index of all ADRs with status)
```

**Best practices:**

- **Number ADRs sequentially, never reuse numbers.** ID = identity, không được thay đổi.
- **Keep ADRs in version control với code mà chúng mô tả.** ADR về service X phải nằm trong repo của service X (hoặc repo ADR chung có link).
- **Consistent template** cho mọi ADR — thiếu template = mỗi người viết một kiểu, không ai đọc được của người khác.
- **Include status trong filename hoặc frontmatter** — để grep được.
- **Link ADRs to code via comments:** `// See ADR-0001` — đây là điểm quan trọng nhất: ADR phải **tại point of use**, không phải chôn trong wiki.

**Tooling:**

| Tool | Loại | Phù hợp |
|---|---|---|
| `adr-tools` | Bash scripts | Team nhỏ, muốn minimal |
| `markdown-adr` | CLI | Create/list/link ADRs |
| Log4brains | Static site generator | Team muốn browse/search đẹp |
| Custom scripts / CLI (Lab 2) | TypeScript CLI | Team muốn fit workflow riêng |

### 5.2 Algorithms & Frameworks đánh giá quyết định

**Decision evaluation frameworks:**

- **Weighted scoring:** Rate alternatives trên nhiều criteria với weights — quantitative, dễ defend, nhưng weight có thể bị thao túng bởi người set.
- **Decision matrix:** Compare alternatives across dimensions — đơn giản, visualize được.
- **Pros/cons list:** Đơn giản, hiệu quả cho small decisions.
- **Cost-benefit analysis:** Quantify trade-offs bằng tiền — mạnh với leadership, nhưng nhiều thứ khó monetize.
- **Risk assessment:** Evaluate probability và impact của failure — essential cho one-way door decisions.

**Voting mechanisms:**

| Mechanism | Speed | Quality | Khi nào dùng |
|---|---|---|---|
| Consensus (mọi người agree) | Chậm | Cao (nếu đạt được) | Quyết định tối quan trọng, team nhỏ |
| Majority (>50%) | Nhanh | Trung bình | Có thể alienate minority |
| Consultative (leader decide sau khi gather input) | Vừa | Cao | Cân bằng — **phổ biến nhất ở Staff level** |
| Authority (một người decide) | Nhanh nhất | Phụ thuộc người đó | Low-impact, khẩn cấp |
| Consent (không ai phản đối) | Vừa | Đủ tốt | Sociocracy — "good enough, safe to try" |

**quan trọng cho Staff/Principal:** Không có mechanism nào tốt nhất — chọn theo impact. Authority cho logging library, consensus cho database choice.

### 5.3 Data Structures: ADR Metadata

- **Frontmatter (YAML):** machine-readable metadata — `id, title, date, status, tags` — cho phép tooling index, search, validate.
- **Tags hierarchical:** `database/postgresql`, `architecture/microservices` — cho phép find related decisions.
- **Links bi-directional:** ADR mới supersede ADR cũ → cả hai đều trỏ sang nhau. Không có link = orphan.
- **Timeline:** track created, updated, superseded — cho phép audit "quyết định này đã bao nhiêu lần bị challenged?"

### 5.4 Concurrency: Parallel Decisions

- **Parallel decisions:** Hai team cùng ra quyết định liên quan cùng lúc — process cần: draft ADR sớm (status `proposed`), announce trong channel chung, để mọi người thấy trước khi finalize.
- **Conflict resolution:** Khi 2 ADR conflict (team A chọn Kafka, team B chọn RabbitMQ cho cùng use case) → escalation lên architectural forum; không phải "team nào push mạnh hơn thắng".
- **Version control:** Merge conflicts trong ADR repo cũng giống code conflicts — một người resolve, review cẩn thận vì đây là conflict về *ý chí kiến trúc*, không chỉ text.

### 5.5 Failure Handling

**Common failures:**

| Failure | Mô tả | Mức độ nghiêm trọng |
|---|---|---|
| Over-documentation | ADR cho mọi tiny decision → fatigue | Cao — giết cả practice |
| Under-documentation | Không có ADR → knowledge loss | Cao — mất institutional memory |
| Stale ADRs | Không update khi reality thay đổi → misleading | Trung bình — nguy hiểm vì *trông* authoritative |
| Orphan ADRs | Không owner, không context → useless | Trung bình |
| Political ADRs | Decision đã make, ADR viết để justify → dishonest | Rất cao — phá hủy trust vào toàn bộ process |

**Mitigation:**

- Decision framework: chỉ document decisions quan trọng.
- Regular reviews: quarterly ADR audit.
- Clear ownership: mỗi ADR có responsible person.
- Honesty culture: ADRs capture real rationale, không phải justification.

### 5.6 Scalability của ADR Practice

| Quy mô | Process |
|---|---|
| Small team (5–10) | Informal, Tech Lead approve mọi ADR |
| Medium team (10–50) | ADR committee, domain-specific reviewers |
| Large org (50+) | ADR governance board, automated tooling, ADR champions per team |

**Cross-team coordination:** shared vs team-specific repository, ADR discovery mechanism (làm sao team B tìm ADR của team A), conflict resolution escalation path.

---

## PART 6 – Visual Explanation

### Sơ đồ 1: ADR Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> Proposed : Decision needed
    Proposed --> Proposed : Discussion & revision
    Proposed --> Accepted : Approved by deciders
    Accepted --> Deprecated : No longer valid
    Accepted --> Superseded : Replaced by new ADR
    Deprecated --> Superseded : New ADR created
    Superseded --> [*]

    note right of Proposed
      Open for discussion
      Collecting feedback
    end note

    note right of Accepted
      Decision is active
      Implementation in progress
    end note

    note right of Superseded
      Historical reference
      Link to successor ADR
    end note
```

**Giải thích:** Sơ đồ cho thấy lifecycle của một ADR từ khi được đề xuất đến khi bị replace. Mỗi transition có trigger cụ thể (discussion, approval, invalidation, replacement). Quan trọng: **ADR không bao giờ bị delete** — `Superseded` là terminal state nhưng record vẫn tồn tại. Self-loop `Proposed → Proposed` thể hiện ADR có thể revise nhiều lần trước khi accept.

### Sơ đồ 2: Decision Classification Matrix

```mermaid
quadrantChart
    title Decision Classification
    x-axis Low Impact --> High Impact
    y-axis Reversible --> Irreversible
    quadrant-1 One-Way Door
    quadrant-2 Critical Decision
    quadrant-3 Minor Decision
    quadrant-4 Two-Way Door
    Database Choice: [0.8, 0.9]
    API Framework: [0.5, 0.3]
    Logging Library: [0.2, 0.1]
    Cloud Provider: [0.9, 0.8]
```

**Giải thích:** Matrix giúp classify decisions theo impact và reversibility.

- **Quadrant 2 (top-right): Critical / One-way door** — Database choice, Cloud provider: full review + full ADR, involve Staff/Principal.
- **Quadrant 1 (top-right-ish): One-way door** — irreversible nhưng impact vừa: vẫn cần ADR.
- **Quadrant 4 (bottom-right): Two-way door, high impact** — reversible nhưng đắt: lightweight ADR.
- **Quadrant 3 (bottom-left): Minor** — Logging library: delegate, không ADR.

Công tắc tóm tắt: **càng lên trên và càng sang phải → càng chậm và càng document kỹ.**

### Sơ đồ 3: ADR Creation and Review Workflow

```mermaid
sequenceDiagram
    participant E as Engineer
    participant TL as Tech Lead
    participant SE as Staff Engineer
    participant PR as Principal
    participant Repo as ADR Repository

    E->>E: Identify decision needed
    E->>Repo: Create ADR (status: proposed)
    E->>TL: Request review
    TL->>Repo: Review & comment
    TL->>SE: Escalate if high-impact
    SE->>Repo: Add architectural perspective
    SE->>PR: Consult if critical
    PR->>Repo: Final approval
    Repo->>Repo: Update status to accepted
    Repo-->>E: Notify acceptance
    E->>E: Begin implementation

    Note over E,PR: Lightweight process for low-impact decisions
    Note over E,PR: Full review for one-way door decisions
```

**Giải thích:** Workflow cho thấy **ai tham gia tùy theo impact**. Low-impact: Engineer → Tech Lead → xong. High-impact: đi qua Staff, Principal. Điểm mấu chốt: escalation path phải **được define trước** (khi nào cần escalate), nếu không mỗi lần lại thương lượng lại ai approve — đó là decision paralysis.

### Sơ đồ 4: ADR Repository Structure and Discovery

```mermaid
graph TD
    A[ADR Repository] --> B[docs/adr/]
    B --> C[0001-use-postgresql.md]
    B --> D[0002-choose-kafka.md]
    B --> E[0003-microservices.md]
    B --> F[template.md]
    B --> G[README.md]

    G --> H[Index by status]
    G --> I[Index by tag]
    G --> J[Index by date]

    C --> K[Tags: database, postgresql]
    D --> L[Tags: messaging, kafka]
    E --> M[Tags: architecture, microservices]

    H --> N[Accepted ADRs]
    H --> O[Deprecated ADRs]
    H --> P[Superseded ADRs]

    I --> Q[Search by domain]
    I --> R[Find related decisions]
```

**Giải thích:** README.md đóng vai trò **index** — đây là entry point duy nhất. Tags tạo truy vấn hai chiều: *tìm theo domain* (database?) và *tìm related decisions* (quyết định nào liên quan đến cái này?). Nếu README không được maintain, cả repository trở thành bãi rác — index là phần dễ bị bỏ nhất nhưng quan trọng nhất.

---

## PART 7 – Real-World Engineering

### Scenario 1: E-commerce — Self-hosted Kubernetes vs Managed (EKS/GKE)

**Context:** Platform scale từ 10K → 1M users. Team cần quyết định: self-hosted K8s hay managed K8s.

**Decision process:**

1. **Context:** Team có 3 DevOps engineers, không có Kubernetes expertise sâu.
2. **Alternatives:** Self-hosted K8s, EKS, GKE, ECS.
3. **Evaluation criteria:** Cost, operational burden, time-to-market, scalability.
4. **Trade-offs:** Self-hosted rẻ hơn nhưng cần ~2 FTE để operate; EKS/GKE đắt hơn nhưng managed.
5. **Decision:** **EKS** — team nhỏ, cần focus on product not infrastructure.
6. **ADR written:** Capture rationale, cost analysis (bao gồm hidden cost 2 FTE), risk assessment.
7. **Review:** Staff Engineer + Principal approve (one-way door: migration sau này rất tốn).
8. **Outcome:** Team ship features 3x faster, ops burden minimal.

**Lessons:** Decision quality > decision speed. Capture cost analysis trong ADR để reference sau. **Revisit khi team grows** — có thể switch sang self-hosted ở 10M users; ADR mới sẽ supersede ADR cũ với lý do rõ ràng.

### Scenario 2: Payment System — Sync vs Async Processing

**Context:** Payment system cần chọn synchronous vs asynchronous. Business muốn instant confirmation, nhưng async reliable hơn.

**Decision process:**

1. **Context:** Payment processing, 99.99% uptime required, regulatory compliance.
2. **Alternatives:** Synchronous (instant nhưng fragile), Asynchronous (reliable nhưng delayed).
3. **Evaluation:** Customer experience vs reliability vs compliance.
4. **Trade-offs:** Sync = better UX nhưng higher failure rate; Async = worse UX nhưng 99.99% success.
5. **Decision:** **Hybrid** — synchronous cho small amounts (<$100), async cho large amounts.
6. **ADR written:** Capture threshold rationale, monitoring plan, fallback strategy.
7. **Review:** Principal + Compliance Officer + VP Engineering (regulatory = non-negotiable).
8. **Outcome:** 99.95% success rate, customer complaints minimal.

**Lessons:** Business requirements drive technical decisions. Compliance constraints là non-negotiable. **Hybrid solutions thường best** cho complex trade-offs — đừng rơi vào binary thinking. Monitor và adjust thresholds based on data; ADR phải ghi *ngưỡng* và *khi nào revisit*.

### Scenario 3: Startup MVP — Custom Auth vs Auth0/Okta

**Context:** Pre-product-market fit, runway 12 months, team 5 engineers, need to ship fast.

**Decision process:**

1. **Context:** Pre-PMF, 12-month runway, ship speed là survival factor.
2. **Alternatives:** Custom auth, Auth0, Okta, Firebase Auth.
3. **Evaluation:** Time-to-market, cost, flexibility, security.
4. **Trade-offs:** Custom = full control nhưng 2–3 tháng dev; Auth0 = $23/month nhưng 2 days setup.
5. **Decision:** **Auth0** — speed > control ở giai đoạn này.
6. **ADR written:** Capture assumption (*revisit at 100K users*), cost projection, exit strategy.
7. **Review:** CTO approves (lightweight process — one-way door nhưng reversible với migration plan).
8. **Outcome:** Shipped MVP trong 4 weeks, auth cost $23/month, không complaint.

**Lessons:** Stage-appropriate decisions: MVP ≠ enterprise. **Document assumptions** trong ADR (*revisit at 100K users*) — assumption là phần dễ bị quên nhất nhưng quyết định thời điểm revisit. Exit strategy: làm sao migrate away nếu cần. Cost projection: $23/month vs $20K engineer salary — quantified comparison defend được trước CTO.

---

## PART 8 – Failure Scenarios

### Failure 1: ADR Fatigue — Tạo ADR cho mọi decision nhỏ

**Symptoms:**

- 50+ ADRs trong 3 tháng, phần lớn là low-impact.
- Engineers stop reading ADRs vì quá nhiều.
- Important ADRs bị buried trong noise.
- ADR creation becomes checkbox exercise.

**Root cause:** Không có decision classification framework, fear of missing out ("lỡ sau này cần thì sao?").

**Detection:** Audit ADRs quarterly, tính % high-impact vs low-impact. Nếu <30% là high-impact → đang over-document.

**Solution:**

- Áp dụng decision matrix (Code Example 2): chỉ write ADR cho one-way door decisions.
- Set threshold: `impact >= medium OR cost >= high` mới cần ADR.
- Lightweight documentation cho small decisions: Slack thread, PR comment — không phải mọi thứ cần formality.

### Failure 2: Stale ADRs — Không update khi reality thay đổi

**Symptoms:**

- ADR nói "use Redis for caching" nhưng system đã migrate sang Memcached.
- New hire đọc ADR cũ, implement outdated pattern.
- ADR status vẫn `accepted` nhưng không còn valid.
- Team mất trust vào ADRs vì information outdated.

**Root cause:** Không có process để review và update ADRs. ADR được viết xong rồi *chết*.

**Detection:** Quarterly ADR audit, check xem implementation có match ADR không. Đối chiếu `git log` của code với date của ADR.

**Solution:**

- Assign **ADR owner**: person responsible for keeping it current.
- **Quarterly review:** Architecture meeting review mọi active ADR.
- **Automated checks:** CI pipeline verify ADR claims (ví dụ: check "uses PostgreSQL" bằng grep dependency).
- **Deprecation process:** Mark ADR `deprecated` khi không còn valid nhưng chưa có replacement.

### Failure 3: Political ADRs — Decision đã make, ADR viết để justify

**Symptoms:**

- ADR viết **sau** khi implementation hoàn tất.
- Alternatives section chỉ list strawman options (đối thủ yếu rõ ràng).
- Consequences section chỉ list positive outcomes.
- Team cynical về ADR process ("chỉ là giấy tờ").

**Root cause:** Leadership đã decide trước, ADR chỉ là formality.

**Detection:** So sánh ADR date vs implementation date. Review quality của alternatives — có thực sự được evaluate không?

**Solution:**

- ADR phải viết **TRƯỚC** implementation, không phải sau.
- Alternatives phải được evaluate **seriously**, không phải strawmen.
- Consequences phải include negative outcomes và risks.
- **Culture:** ADRs là để *capture* decision, không phải để *justify* nó. Sai lầm trong quá khứ phải được ghi nhận, không được whitewash.

### Failure 4: Orphan ADRs — Không owner, không context

**Symptoms:**

- ADR written by person đã nghỉ việc.
- Không ai hiểu context hoặc rationale.
- ADR referenced trong code nhưng không ai biết tại sao.
- Team afraid to change vì không hiểu decision.

**Root cause:** Không assign owner khi create ADR, không có handover process.

**Detection:** Check ADR có owner rõ không, owner còn ở công ty không. grep code reference ADR → xem có ai maintain không.

**Solution:**

- Mọi ADR phải có **owner** (person hoặc team).
- **Owner handover:** khi person leave, reassign ADR (part of offboarding checklist).
- Context section phải đủ chi tiết để **người lạ** hiểu được.
- Regular audit: identify orphan ADRs, reassign hoặc archive.

### Failure 5: Decision Paralysis — Không thể decide vì sợ sai

**Symptoms:**

- Discussion kéo dài hàng tháng, không có decision.
- Team request thêm data, thêm analysis, thêm meetings.
- Opportunity cost: competitor ship feature trong khi team vẫn discuss.
- Frustration: engineers muốn move forward nhưng không thể.

**Root cause:** Fear of irreversible decisions, lack of decision framework.

**Detection:** Track decision cycle time, survey team frustration. Nếu cycle time > 2 tuần cho medium decisions → có vấn đề.

**Solution:**

- Classify decisions: one-way vs two-way door.
- Two-way door: **decide fast**, có thể đổi sau.
- One-way door: invest time, nhưng **set deadline** — quyết định với thông tin hiện có, không chờ "đủ thông tin 100%" (không bao giờ có).
- **Default to action:** nếu không có clear winner, pick one và monitor. Reversible → sai cũng học được gì đó.

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh các chiến lược ADR

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational Cost | When to Use |
|---|---|---|---|---|---|---|
| **Full ADR Process** (mọi quyết định đều document) | Complete institutional memory, easy onboarding, audit trail | ADR fatigue, slow decision-making, overhead | High | N/A | High (2–4 giờ/ADR) | Highly regulated industries (finance, healthcare), large teams (50+) |
| **Lightweight ADR** (chỉ high-impact decisions) | Focus on important decisions, less overhead, maintainable | Some knowledge loss, có thể miss medium-impact decisions | Medium | N/A | Medium (1–2 giờ/ADR) | **Most teams — balanced approach** |
| **No ADRs** (quyết định trong Slack/PR comments) | Zero overhead, fast decisions, informal | Knowledge loss, hard to discover, no audit trail | Low | N/A | Low (no extra work) | Very small teams (<5), early-stage startups, low-impact decisions |
| **Automated ADR Generation** (AI-assisted) | Fast ADR creation, consistent format, less manual work | May miss nuance, requires review, tooling investment | Medium | N/A | Medium (tooling + review time) | Teams with strong AI adoption, muốn scale ADR practice |
| **ADR + Code Comments** (link ADRs trong code) | Context at point of use, easy to find rationale, living documentation | Code clutter, need to keep comments in sync | Low | N/A | Low (5 min/code comment) | **All teams — complements ADR practice** |
| **Decision Logs** (đơn giản hơn ADR) | Lightweight, fast to write, easy to maintain | Less structured, harder to search, no lifecycle | Low | N/A | Low (15–30 min/entry) | Small teams, low-complexity systems, alternative to full ADRs |

### Centralized vs Decentralized ADR Repository

| Tiêu chí | Centralized | Decentralized |
|---|---|---|
| **Pros** | Single source of truth, easy to search, consistent format | Team ownership, scales well, faster iteration |
| **Cons** | Bottleneck, hard to scale, ownership unclear | Hard to discover, inconsistent formats, duplication |
| **When** | Small–medium orgs (<50 engineers) | Large orgs (50+ engineers), multiple product lines |

### Synchronous vs Asynchronous ADR Review

| Tiêu chí | Synchronous | Asynchronous |
|---|---|---|
| **Pros** | Fast feedback, rich discussion, quick decisions | Flexible timing, includes remote team, thoughtful feedback |
| **Cons** | Requires meeting time, hard to schedule, excludes remote | Slow feedback loops, miscommunication risk, delayed decisions |
| **When** | High-impact decisions, urgent situations | Normal decisions, distributed teams |

**Nhận xét Staff/Principal:** Không có solution "đúng nhất" — có solution *phù hợp với bối cảnh*. Công thức hay dùng: ** Lightweight ADR + code comments + quarterly audit** phù hợp với hầu hết teams 10–100 engineers. Thêm governance chỉ khi regulated hoặc đã burn bởi stale/political ADRs.

---

## PART 10 – Hands-on Labs

### Lab 1: Viết ADR Đầu Tiên — Chọn Database cho E-commerce Platform

**Problem statement:** Bạn là Staff Engineer ở một e-commerce startup. Team đang build shopping cart service và cần chọn database. Options: PostgreSQL, MongoDB, DynamoDB. Business requirements: 100K products, 1M users, need strong consistency cho inventory, fast reads cho product catalog.

**Requirements:**

- Viết ADR theo template chuẩn (dưới đây).
- Include: context, decision, consequences (positive & negative).
- Evaluate ít nhất 3 alternatives với trade-offs.
- Capture assumptions và constraints.
- Link đến business requirements.

**Starter code:**

```typescript
// adr-template.ts
type ADR = {
  id: string;
  title: string;
  date: string;
  status: 'proposed' | 'accepted' | 'deprecated' | 'superseded';
  deciders: string[];
  context: string;
  decision: string;
  alternatives: Array<{
    name: string;
    pros: string[];
    cons: string[];
    why_not_chosen?: string;
  }>;
  consequences: {
    positive: string[];
    negative: string[];
    risks: string[];
  };
  assumptions: string[];
  compliance: string[];
  notes: string[];
};

// Your task: Fill in this ADR
const databaseADR: ADR = {
  id: 'ADR-0001',
  title: '/* Your title here */',
  date: new Date().toISOString(),
  status: 'proposed',
  deciders: ['/* Your name */', 'Tech Lead', 'Staff Engineer'],
  context: '/* Describe the problem and requirements */',
  decision: '/* Your decision and rationale */',
  alternatives: [
    // Fill in at least 3 alternatives
  ],
  consequences: {
    positive: [],
    negative: [],
    risks: []
  },
  assumptions: [],
  compliance: [],
  notes: []
};

console.log(JSON.stringify(databaseADR, null, 2));
```

**Tasks:**

1. Research 3 database options: PostgreSQL, MongoDB, DynamoDB.
2. Evaluate each option against requirements: consistency, scalability, cost, ops burden.
3. Write context section: problem statement, constraints, requirements.
4. Write decision section: which database và tại sao.
5. Write alternatives section: pros/cons của mỗi option, tại sao không chọn.
6. Write consequences: positive outcomes, negative trade-offs, risks.
7. Write assumptions: what must be true for this decision to be valid.
8. Review ADR với partner (role-play: Tech Lead reviewing your ADR).

**Expected behavior:** ADR hoàn chỉnh, rõ ràng, capture được trade-offs, có thể defend decision trước questions.

**Test cases (self-check):**

| # | Kiểm tra | Pass nếu |
|---|---|---|
| 1 | Context rõ ràng | Ai đọc cũng hiểu problem, không cần hỏi lại |
| 2 | Decision có rationale | Không chỉ "chọn X" mà "chọn X vì Y" |
| 3 | Alternatives fair | Không strawman, đánh giá khách quan |
| 4 | Consequences balanced | Có cả positive và negative |
| 5 | Assumptions explicit | "Decision này valid nếu X" |

**Hints:**

- Start với requirements, không start với preference.
- Quantify trade-offs khi có thể (cost, latency, throughput).
- Think about 6 months in future: what might change?
- Ask: nếu tôi là new hire, tôi có hiểu được decision này không?

**Acceptance criteria:**

- [ ] ADR follows template, all sections filled.
- [ ] Decision is clear và defensible.
- [ ] At least 3 alternatives evaluated fairly.
- [ ] Consequences include both positive và negative.
- [ ] Assumptions are explicit.
- [ ] ADR is understandable by someone without context.

**Extension:** Giả sử 6 tháng sau business requirements thay đổi: cần multi-region deployment. Viết ADR mới **supersede** ADR cũ, explain tại sao decision thay đổi. Đây chính là cách organizational learning hoạt động — không phải "chúng ta đã sai" mà "bối cảnh đã đổi".

---

### Lab 2: Build ADR Management Tool — TypeScript CLI

**Problem statement:** Team cần tool để manage ADRs: create, list, search, update status. Build CLI tool bằng TypeScript để automate ADR workflow.

**Requirements:**

- CLI commands: `create`, `list`, `search`, `accept`, `deprecate`, `supersede`.
- Storage: Markdown files trong `docs/adr/` directory.
- Metadata: YAML frontmatter trong mỗi ADR file.
- Search: by title, tags, status.
- Output: formatted table hoặc JSON.

**Starter code:**

```typescript
// adr-cli.ts
interface ADRMetadata {
  id: string;
  title: string;
  date: string;
  status: 'proposed' | 'accepted' | 'deprecated' | 'superseded';
  deciders: string[];
  tags: string[];
}

class ADRTool {
  private docsDir = 'docs/adr';

  private ensureDir(): void {
    if (!require('fs').existsSync(this.docsDir)) {
      require('fs').mkdirSync(this.docsDir, { recursive: true });
    }
  }

  private listFiles(): string[] {
    this.ensureDir();
    return require('fs').readdirSync(this.docsDir)
      .filter((f: string) => f.endsWith('.md') && f !== 'README.md' && f !== 'template.md');
  }

  private nextId(): string {
    const nums = this.listFiles().map(f => {
      const m = f.match(/^(\d+)-/);
      return m ? parseInt(m[1], 10) : 0;
    });
    const next = (nums.length ? Math.max(...nums) : 0) + 1;
    return String(next).padStart(4, '0');
  }

  create(title: string, tags: string[] = []): ADRMetadata {
    this.ensureDir();
    const id = this.nextId();
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const meta: ADRMetadata = {
      id: `ADR-${id}`,
      title,
      date: new Date().toISOString().slice(0, 10),
      status: 'proposed',
      deciders: [],
      tags
    };
    const frontmatter = [
      '---',
      `id: ${meta.id}`,
      `title: "${meta.title}"`,
      `date: ${meta.date}`,
      `status: ${meta.status}`,
      `deciders: []`,
      `tags: [${tags.join(', ')}]`,
      '---',
      '',
      `# ${meta.id}: ${meta.title}`,
      '',
      '## Context',
      '',
      '/* Problem statement, constraints, requirements */',
      '',
      '## Decision',
      '',
      '/* Specific choice made, with rationale */',
      '',
      '## Consequences',
      '',
      '- Positive:',
      '- Negative:',
      '- Risks:',
      ''
    ].join('\n');
    const filename = `${id}-${slug}.md`;
    require('fs').writeFileSync(`${this.docsDir}/${filename}`, frontmatter);
    return meta;
  }

  list(): ADRMetadata[] {
    return this.listFiles().map(f => {
      const content = require('fs').readFileSync(`${this.docsDir}/${f}`, 'utf-8');
      const get = (key: string): string => {
        const m = content.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
        return m ? m[1].replace(/^"|"$/g, '') : '';
      };
      return {
        id: get('id'),
        title: get('title'),
        date: get('date'),
        status: get('status') as ADRMetadata['status'],
        deciders: [],
        tags: (content.match(/^tags:\s*\[(.*?)\]$/m)?.[1] || '').split(',').filter(Boolean)
      };
    });
  }

  search(query: string): ADRMetadata[] {
    const q = query.toLowerCase();
    return this.list().filter(a =>
      a.title.toLowerCase().includes(q) ||
      a.id.toLowerCase().includes(q) ||
      a.tags.some(t => t.toLowerCase().includes(q))
    );
  }

  setStatus(id: string, status: ADRMetadata['status']): void {
    const file = this.listFiles().find(f => {
      const content = require('fs').readFileSync(`${this.docsDir}/${f}`, 'utf-8');
      return content.includes(`id: ${id}`);
    });
    if (!file) throw new Error(`ADR ${id} not found`);
    const path = `${this.docsDir}/${file}`;
    const content = require('fs').readFileSync(path, 'utf-8');
    require('fs').writeFileSync(path, content.replace(/^status:.*$/m, `status: ${status}`));
  }
}

// --- CLI entry ---
const tool = new ADRTool();
const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case 'create': {
    const title = args[0];
    if (!title) { console.error('Usage: adr-cli create "Title" [tag1,tag2]'); process.exit(1); }
    const tags = (args[1] || '').split(',').filter(Boolean);
    const meta = tool.create(title, tags);
    console.log(`Created ${meta.id}: ${meta.title}`);
    break;
  }
  case 'list': {
    const rows = tool.list();
    if (!rows.length) { console.log('No ADRs yet.'); break; }
    rows.forEach(a => console.log(`${a.id}  [${a.status}]  ${a.title}`));
    break;
  }
  case 'search': {
    const q = args[0];
    if (!q) { console.error('Usage: adr-cli search <query>'); process.exit(1); }
    const hits = tool.search(q);
    hits.length
      ? hits.forEach(a => console.log(`${a.id}  [${a.status}]  ${a.title}`))
      : console.log('No matches.');
    break;
  }
  case 'accept': case 'deprecate': {
    const id = args[0];
    if (!id) { console.error(`Usage: adr-cli ${cmd} <ADR-ID>`); process.exit(1); }
    tool.setStatus(id, cmd === 'accept' ? 'accepted' : 'deprecated');
    console.log(`${id} → ${cmd === 'accept' ? 'accepted' : 'deprecated'}`);
    break;
  }
  case 'supersede': {
    const [oldId, newId] = args;
    if (!oldId || !newId) { console.error('Usage: adr-cli supersede <OLD-ID> <NEW-ID>'); process.exit(1); }
    tool.setStatus(oldId, 'superseded');
    console.log(`${oldId} superseded by ${newId}`);
    break;
  }
  default:
    console.log('Commands: create | list | search | accept | deprecate | supersede');
}
```

**Cách chạy:**

```bash
# Lưu adr-cli.ts, rồi:
npx ts-node adr-cli.ts create "Use PostgreSQL for transactions" database,transaction
npx ts-node adr-cli.ts list
npx ts-node adr-cli.ts search postgresql
npx ts-node adr-cli.ts accept ADR-0001
npx ts-node adr-cli.ts deprecate ADR-0001
```

**Expected output:**

```
Created ADR-0001: Use PostgreSQL for transactions
ADR-0001  [proposed]  Use PostgreSQL for transactions
ADR-0001  [accepted]  Use PostgreSQL for transactions
```

**Giải thích:** CLI tool automate ADR workflow, giảm friction khi tạo ADR mới — friction là kẻ thù số 1 của documentation practice. YAML frontmatter = machine-readable, dễ search/filter. Markdown body = human-readable. 6 commands cover full lifecycle. Slug trong filename (`0001-use-postgresql...`) giúp tìm file bằng mắt.

**Test cases:**

1. `create` → file mới tồn tại, frontmatter đúng format, status = `proposed`.
2. `list` → hiển thị mọi ADR kèm status.
3. `search "postgresql"` → match theo title hoặc tag.
4. `accept ADR-0001` → status đổi thành `accepted` trong file.
5. `accept ADR-0001` lần nữa → chấp nhận (hoặc reject tùy bạn enforce — nên reject để consistency với Code Example 1).
6. `supersede ADR-0001 ADR-0002` → ADR-0001 status = `superseded`.

**Acceptance criteria:**

- [ ] 6 commands hoạt động đúng.
- [ ] ADR files có YAML frontmatter hợp lệ.
- [ ] Search hoạt động theo title, id, và tags.
- [ ] Status transitions được persist vào file (không chỉ in-memory).
- [ ] Error messages rõ ràng khi ID không tồn tại.

**Extension:** Thêm command `index` sinh `README.md` bảng tổng hợp mọi ADR (ID, title, status, date, tags). Thêm `validate` check mọi ADR có đủ sections bắt buộc (Context, Decision, Consequences).

---

### Lab 3: Production-Ready ADR Review Process — Simulation

**Problem statement:** Bạn là Staff Engineer cần review một ADR quan trọng: *"Migrate từ monolith sang microservices"*. ADR này được proposed bởi Tech Lead của team khác. Bạn cần evaluate quality, identify gaps, và provide feedback.

**Starter code — ADR có sẵn với intentional flaws:**

```typescript
// adr-review.ts
const adrToReview = {
  id: 'ADR-0042',
  title: 'Migrate to Microservices Architecture',
  status: 'proposed',
  context: 'Monolith đang chậm và khó maintain. Cần chuyển sang microservices để scale tốt hơn.',
  decision: 'Chuyển toàn bộ system sang microservices sử dụng Kubernetes và Istio service mesh.',
  alternatives: [
    {
      name: 'Keep monolith',
      pros: ['Simple', 'No distributed systems complexity'],
      cons: ['Hard to scale', 'Slow deployments'],
      why_not_chosen: 'Not scalable'
    }
  ],
  consequences: {
    positive: ['Better scalability', 'Faster deployments', 'Independent team ownership'],
    negative: [],
    risks: []
  },
  assumptions: ['Team has Kubernetes expertise', 'Infrastructure cost will decrease'],
  notes: 'This is the future of software.'
};

// Your task: Review this ADR and provide feedback
interface ReviewFeedback {
  clarityScore: number;          // 1-10
  completenessScore: number;     // 1-10
  tradeoffAnalysisScore: number; // 1-10
  riskAssessmentScore: number;   // 1-10

  missingInformation: string[];
  weakArguments: string[];
  unrealisticAssumptions: string[];

  questions: string[];
  recommendations: string[];

  verdict: 'accept' | 'request-changes' | 'reject';
  justification: string;
}

// Viết hàm reviewADR(adr) trả về ReviewFeedback
function reviewADR(adr: typeof adrToReview): ReviewFeedback {
  // TODO: Implement — đây là phần bạn làm tay, không phải copy đáp án
  const feedback: ReviewFeedback = {
    clarityScore: 0,
    completenessScore: 0,
    tradeoffAnalysisScore: 0,
    riskAssessmentScore: 0,
    missingInformation: [],
    weakArguments: [],
    unrealisticAssumptions: [],
    questions: [],
    recommendations: [],
    verdict: 'request-changes',
    justification: ''
  };
  return feedback;
}

const result = reviewADR(adrToReview);
console.log(JSON.stringify(result, null, 2));
```

**Tasks:**

1. Read ADR carefully, identify all sections incomplete hoặc unclear.
2. Score each dimension: clarity, completeness, trade-off analysis, risk assessment.
3. List missing information: critical details nào đang vắng?
4. Identify weak arguments: claims nào unsupported hoặc exaggerated?
5. Challenge assumptions: assumptions nào unrealistic hoặc unverified?
6. Formulate questions: bạn sẽ hỏi author điều gì để clarify?
7. Provide recommendations: specific improvements cần làm gì.
8. Make verdict: `accept`, `request-changes`, hoặc `reject` với justification.

**Expected behavior:** Detailed review identify ít nhất 5 major issues, providing actionable feedback, demonstrating understanding of microservices trade-offs.

**Test cases (grading rubric):**

| # | Issue cần phát hiện | Mức điểm |
|---|---|---|
| 1 | `consequences.negative` trống (major red flag — consequences phải balanced) | 15% |
| 2 | Assumption "Team has Kubernetes expertise" — team có 0 K8s experience | 15% |
| 3 | Chỉ 1 alternative được xem xét, và đó là strawman comparison | 15% |
| 4 | Claim "Infrastructure cost will decrease" — thường *tăng* với microservices | 15% |
| 5 | Không có migration strategy: big bang vs incremental? | 10% |
| 6 | Không có timeline và resource estimates | 10% |
| 7 | Vague language: "This is the future of software" không phải technical rationale | 10% |
| 8 | Không có observability/monitoring consideration | 10% |

**Hints:**

- Good ADRs have balanced consequences: cả positive lẫn negative.
- Microservices introduce distributed systems complexity: network latency, data consistency, operational overhead, eventual consistency, distributed tracing.
- Team expertise matters: adopting new tech without skills là rủi ro lớn nhất.
- Migration strategy là critical: làm sao đi từ đây sang đó? Strangler pattern? Big bang?
- Cost analysis phải quantitative, không phải qualitative.

**Acceptance criteria:**

- [ ] At least 5 major issues identified.
- [ ] Scores reflect ADR quality (thấp: 3–5/10).
- [ ] Feedback specific và actionable, không vague.
- [ ] Questions target missing information.
- [ ] Verdict là `request-changes` hoặc `reject` (không phải `accept`).
- [ ] Justification references specific ADR sections.

**Extension:** Rewrite ADR để address mọi issue đã identify. Thêm realistic alternatives (modular monolith, strangler pattern), honest consequences (increased ops burden, need for observability, data consistency challenges), và phased migration plan với rollback strategy.

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer

**Focus:** Senior Engineers thực thi decisions và write ADRs cho features họ own.

**Responsibilities:**

- Write ADRs cho decisions trong scope của mình.
- Follow existing ADRs khi implement features.
- Flag outdated ADRs khi thấy implementation diverge.
- Participate trong ADR reviews: provide technical perspective.

**Skills needed:**

- **Technical writing:** communicate decisions clearly — kỹ năng bị underrate nhất.
- **Trade-off analysis:** evaluate alternatives objectively, không theo preference.
- **Stakeholder management:** gather input từ relevant parties trước khi decide.

### Staff Engineer

**Focus:** Staff Engineers oversee architectural coherence across multiple teams và ensure ADR practice scales.

**Deeper responsibilities:**

- Define ADR template và guidelines cho organization.
- Review high-impact ADRs: provide architectural perspective.
- Identify cross-team dependencies: ensure ADRs không conflict.
- Mentor Senior Engineers on decision-making frameworks.
- Maintain ADR repository health: archive stale ADRs, ensure discoverability.

**Strategic view:**

- ADR practice là **investment vào organizational learning** — không phải paperwork.
- Balance giữa documentation burden và knowledge retention.
- Ensure ADRs **inform architecture evolution**, không chỉ record history. Nếu ADR chỉ là lịch sử, chúng vô giá trị cho tương lai.

### Principal Engineer

**Focus:** Principal Engineers use ADRs để shape long-term architecture strategy và build decision-making culture.

**Strategic concerns:**

- **ADR governance:** who decides what, escalation paths, accountability.
- **Architecture principles:** derive từ ADR patterns, feed back vào ADR evaluation — vòng lặp này tạo ra "kiến trúc có triết lý".
- **Technical vision:** ADRs should align với 3–5 year technology roadmap.
- **Organizational learning:** use ADRs để capture institutional knowledge, prevent repeat mistakes.
- **Decision velocity:** optimize process để không slow down innovation — process quá nặng = team né process.

**Multi-team impact:**

- Cross-team ADRs: decisions affecting multiple teams need broader consultation.
- ADR discovery mechanism: how teams find relevant decisions made by others.
- Conflict resolution: khi ADRs conflict, Principal facilitates resolution.
- **ADR metrics:** track decision cycle time, ADR quality, adoption rate — không measure thì không improve.

**Organizational trade-offs:**

- **Standardization vs autonomy:** enforce ADR practice vs let teams decide.
- **Centralized vs decentralized:** single ADR repo vs team-specific repos.
- **Process weight:** lightweight enough to adopt, rigorous enough to be useful.

### Case Study: Quyết định đa-team — Standardize event infrastructure tại ShopFleet

**Scenario:** ShopFleet — e-commerce logistics Series B, 90 kỹ sư, 6 team. Mỗi team tự chọn messaging riêng trong 3 năm: Checkout chạy self-host Kafka, Search chạy RabbitMQ, Mobile dùng AWS SQS. Black Friday 11.11 đang tới (còn 8 tuần), Checkout báo **3 incident mất đơn hàng trong quý trước** vì event ordering không được guarantee. Câu hỏi đặt lên bàn: *"Chuẩn hóa event infrastructure như thế nào?"* — thuộc về Principal Engineer vì nó ràng buộc ít nhất 4 team với deadline, budget và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Checkout** | 12 eng | Ordering guarantee cho flash sale 11.11 | "Chỉ dùng Kafka — đã burn 3 lần rồi" |
| **Search & Discovery** | 8 eng | Index real-time, tolerate delay vài giây | "RabbitMQ đang chạy tốt, đổi làm gì" |
| **Platform / Infra** | 10 eng | Giảm ops burden — hiện 3 broker stack | "Đừng self-host thêm gì nữa" |
| **Data / ML** | 6 eng | Event replay cho feature store, retention 1 năm | "Cần log bất biến, cloud thì lock-in" |
| **Mobile BFF** | 7 eng | Push notification qua event | "SQS là đủ, đừng đụng service của tôi" |
| **Finance** | — | Kiểm soát chi phí, budget license ban đầu = $0 | "Không approve chi phí lặp lại mới" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Self-host vs managed | Platform: dùng managed, ít việc | Data: self-host, kiểm soát retention | Khác cost center — Platform trả opex, Data không trả |
| Timeline | Checkout: phải xong trước 11.11 | Platform: freeze sau 11.11 mới rảnh | Deadline business vs bandwidth vận hành |
| Scope migrate | Data: migrate hết 3 stack | Mobile: để yên SQS | Migrate = rủi ro cho team không được lợi gì |
| Budget | Engineering: Confluent Cloud $8K/tháng | Finance: license $0 | Chưa ai quantify **chi phí của status quo** |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"chọn broker nào"* thành *"chuẩn hóa event infrastructure"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Standard cho service MỚI** — reversible, chốt trong 1 tuần.
   - (b) **Migration path cho service CŨ** — one-way door, plan theo quarter.
   - (c) **Managed vs self-host** — quyết định tài chính, cần TCO.
   
   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Mobile bị đụng SQS) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Ops burden 25% · TCO 3 năm 25% · Reliability/ordering 25% · Team velocity 15% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Standard mới: **Kafka protocol trên Confluent Cloud** (managed) — Platform đạt mục tiêu, Checkout đạt ordering.
   - Migration: Checkout + Search migrate trong Q1 (sau freeze 11.11); Data lấy replay qua S3 export thay vì migrate broker; **Mobile giữ SQS — có ADR ghi rõ "không migrate, đây là quyết định"**.
   - Revisit date: sau 6 tháng. Kill criteria: chi phí > $12K/tháng HOẶC SLO < 99.9% → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | Kafka self-host | Confluent Cloud | Status quo |
|---|---|---|---|---|
| Ops burden | 25% | 2/5 | 5/5 | 2/5 |
| TCO 3 năm | 25% | 3/5 | 4/5 | 1/5 |
| Reliability / ordering | 25% | 4/5 | 5/5 | 3/5 |
| Team velocity | 15% | 3/5 | 4/5 | 2/5 |
| Exit cost | 10% | 4/5 | 3/5 | 5/5 |
| **Weighted total** | **100%** | **3.10** | **4.40** | **2.30** |

```mermaid
flowchart TD
    A["Phát hiện: 4 team cần<br/>event infrastructure"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Consultation:<br/>affected teams +<br/>team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR-019 Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- 3 messaging stack → **2** (Confluent Cloud + SQS — giữ có chủ đích, có ADR ghi lý do).
- Platform team chi cho messaging ops: **0.5 FTE → 0.18 FTE (−64%)**.
- Flash sale 11.11: **0 messaging incident** (quý trước: 3).
- Chi phí thực tế $8.4K/tháng — trong dự toán; **tránh hiring 1 SRE = tiết kiệm $165K/năm** fully-loaded.
- 2 quyết định trước đây "mở lại mỗi quý" (schema registry, retention policy) giờ tra được trong ADR — re-litigation giảm.

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra.
- Principal không quyết thay team; Principal **tạo quy trình để team tự resolve trên bằng chứng chung** (criteria + số liệu), không phải bằng quyền lực.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan", đó là cách giảm giá trị của sự hoàn hảo trong quyết định.

### Phân tích tài chính cho quyết định đa-team: TCO · ROI · Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case study ShopFleet làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (giả định: SRE fully-loaded $165K/năm, eng-month $15K, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Self-host Kafka | B: Confluent Cloud (chọn) | C: Status quo 3 stack |
|---|---|---|---|
| Infra / license | $115,200 ($3.2K/tháng) | $288,000 ($8K/tháng) | — |
| Nhân sự vận hành | $495,000 (1.0 FTE) | $99,000 (0.2 FTE) | $247,500 (0.5 FTE) |
| Migration / training | $25,000 (training) | $90,000 (6 eng-months) | — |
| Chi phí ẩn *(ước lượng, confidence thấp)* | — | $40,000 (exit provision) | $480,000 (tooling trùng lặp $180K + mất velocity $300K) |
| **TCO 3 năm** | **$635,200** | **$517,000** | **$727,500** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Self-host | B: Confluent | Winner |
|---|---|---|---|
| Base case | $635,200 | $517,000 | B (+$118,200) |
| License +40% ($11.2K/tháng) | $635,200 | $632,200 | B (gần hòa — cờ vàng) |
| Self-host cần 1.5 FTE thay vì 1.0 | $882,700 | $517,000 | B (+$365,700) |
| Migration overrun ×2 (12 eng-months) | $635,200 | $607,000 | B (+$28,200) |
| License +40% **VA** overrun ×2 | $635,200 | $722,200 | **A** — điểm break của quyết định |

**Break-even point:** B vẫn thắng A tới khi license vượt **≈ $11.3K/tháng** — tức cushion **+41%** so với $8K dự kiến. Kết luận đưa vào ADR: *"Phương án B robust với sai lệch đơn lẻ; chỉ thua khi CẢ hai biến số xấu cùng lúc — xác suất đó chấp nhận được, revisit date sẽ bắt."*

**Bước 3 — ROI của chính ADR practice** (Principal phải defend cả "tại sao lại tốn giờ viết ADR"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** viết + review ADR | −$8,000 | 40 quyết định × 2h × $100/giờ fully-loaded |
| **Tránh re-litigation:** không phải mở lại quyết định cross-team | +$20,000 | 10 lần/năm × 10 người × 2h × $100 |
| **Onboarding nhanh hơn:** context thay vì hỏi senpai | +$28,000 | 15 hire × 3 ngày × $620/ngày |
| **Incident RCA nhanh hơn:** biết "vì sao kiến trúc thế" | +$3,000 | 60 incident × 30 phút × $100 |
| **Net benefit / ROI** | **+$43,000/năm · ROI ≈ 5.4×** | Payback ≈ 2 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là bộ công cụ dùng cho **Lesson 46 (Build vs Buy)** và **Lesson 49 (Tech Debt ROI)** — cùng một khung: TCO 3 năm → sensitivity → break-even → kill criteria.

### Cost of delay · Org governance metrics: đo gì để defend quyết định

TCO trả lời *"chọn cái nào"* — còn **cost of delay (CoD)** trả lời *"quyết định này khẩn cấp bao nhiêu"*. Đây là con số khiến một RFC không rơi vào "để tuần sau cũng được".

**Bước 4 — Cost of delay của ShopFleet (mỗi tuần KHÔNG quyết định):**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Burn từ incident còn đang xảy ra | **$1,040** | 3 incident/quý × (120 đơn × $25 contribution = $3,000 + 15 eng-h × $100 = $1,500) = $13,500/quý ÷ 13 tuần |
| Thuế phân mảnh (status quo) | **$3,080** | $480,000 tooling trùng lặp + mất velocity (bảng TCO cột C) ÷ 156 tuần (3 năm) |
| **Tổng CoD** | **≈ $4,100/tuần** | Cộng lại; confidence: medium — hai thành phần đều là ước lượng đã publicize giả định |

**Điều CoD giải thích:**

- Còn **8 tuần** tới 11.11 → delay tối đa của việc *không quyết* ≈ **$33K**, cộng thêm rủi ro flash sale (GMV dự kiến 11.11 = $4.2M; với incident rate 2.5% như quý trước, ~$105K GMV at risk — **không tính vào CoD** vì đây là deadline cố định, không phải chi phí tích lũy theo tuần).
- **Quyết định chốt sớm 2 tuần = tiết kiệm ~$8.2K** — trong khi toàn bộ consultation (6 team × 1h × $100) chỉ tốn **$600**. Tức là chi phí tham vấn = 15% CoD của 2 tuần trì hoãn: *tham vấn là khoản đầu tư rẻ nhất trong cả quyết định này*.
- Ngược lại: nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$16.4K** = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do Template C có timebox ở bước DECIDE.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

ADR practice chỉ là paperwork nếu không measure. Baseline lấy từ 3 tháng trước khi standardized; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **Decision cycle time** (problem → ADR accepted), median | 47 ngày | ≤ 21 ngày | **19 ngày** | Timestamp trong decision log |
| **% quyết định cross-team có ADR** | 20% | 100% | **92%** | Quarterly audit repo ADR vs decision log |
| **Re-litigation rate** (ADR bị mở lại/supersede trong 6 tháng) | 35% | < 10% | **8%** | `ADR superseded` ÷ `ADR accepted` mỗi quý |
| **RFC review turnaround** | 14 ngày | 5 ngày (silence = dissent) | **5.2 ngày** | Ngày gửi → ngày chốt |
| **Thời gian tìm ADR liên quan** (điều tra) | 2,5 ngày | < 1 ngày | **40 phút** | Timebox test: 10 câu hỏi tra cứu mỗi quý |
| **Chi phí process/năm** | không track | ≤ $8,000 (bảng ROI) | **$7,400** | Giờ viết+review × rate, đối chiếu bảng ROI |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng* ADR (khuyến khích ADR rác) — thưởng theo cycle time ↓ và re-litigation ↓. Chất lượng đo bằng *ADR được cite khi onboarding/RCA*, không bằng độ dài.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### Templates cho Principal: Design doc 1 trang · RFC checklist · Decision ladder

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Design doc 1 trang** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```text
DESIGN DOC — 1 TRANG (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   cost of delay = $X/tuần hoặc Y% conversion.
2. GOALS           3–5 bullet, đo được.
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep.
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không PR hóa quyết định.
6. METRICS         2–3 số theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược quyết định).
7. REFERENCES      Link ADR, RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist** (multi-team, one-way door; tick hết mới gửi review):

```text
RFC CHECKLIST — trước khi gửi review
□ Problem statement có cost of delay định lượng
  (mỗi tuần trì hoãn = mất bao nhiêu)
□ ≥ 3 options THẬT sự khác nhau — không phải
  1 real option + 2 strawman
□ Mỗi option có: TCO 3 năm + reversibility + exit cost
□ Stakeholder map: affected / consulted / informed —
  đã identify đủ chưa?
□ Đã review với ít nhất 1 team sẽ MẤT lợi ích
  (anti-chamberlain: không chỉ hỏi fan club)
□ Compliance/security review nếu có PII / PCI / PHI
□ Migration plan + ROLLBACK plan (one-way door bắt buộc)
□ Success metrics + revisit date + kill criteria
□ Review window: 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Decision ladder 6 bước** (khung lặp lại cho mọi quyết định đa-team):

```text
DECISION LADDER — 6 bước cho quyết định đa-team
────────────────────────────────────────────────────────
1. CLASSIFY   One-way hay two-way? Phạm vi: 1 team /
              nhiều team / công ty? → xác định process.
2. FRAME      Problem + cost of delay + constraint
              (budget / deadline / compliance).
              Không có deadline = chưa cần quyết ngay.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT lợi ích.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi mới chấm điểm → TCO → sensitivity.
5. DECIDE     Decider theo escalation path chốt
              trong timebox; ADR trong 48 giờ.
6. REVISIT    Metrics + revisit date + kill criteria.
              Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Áp dụng: two-way + 1 team → nhảy từ bước 1 sang 5
         (ADR nửa trang, Tech Lead approve).
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

### Architectural Decisions: When to Invest

| Stage | Quy mô | ADR approach |
|---|---|---|
| Early | 5–10 engineers | Informal ADRs, focus on speed |
| Growth | 10–50 engineers | Formalize ADR process, assign owners |
| Scale | 50+ engineers | ADR governance, automated tooling, training |

**Tooling investment:**

- **Basic:** Markdown files + Git + README index — free, minimal setup. *Đủ cho 90% teams.*
- **Intermediate:** Log4brains hoặc custom static site generator — $0–500/year.
- **Advanced:** Custom ADR platform với AI assistance — $5K–20K development. Chỉ xứng đáng khi regulated industry hoặc org >500 engineers.

**Training needs:**

- Workshop: how to write effective ADRs (4 giờ).
- Mentoring: pair senior engineers với staff/principal on first ADRs.
- Examples: maintain library of high-quality ADRs as reference — *một ADR hay có giá trị hơn mười trang hướng dẫn*.

---

## PART 12 – Knowledge Assessment

> **Lưu ý:** Không hiện đáp án. Hãy tự trả lời rồi đối chiếu với bạn bè/mentor.

### A. Câu hỏi hiểu biết (5 câu × 10 điểm)

1. Giải thích sự khác biệt giữa **one-way door** và **two-way door** decisions. Cho ví dụ cụ thể cho mỗi loại trong context của e-commerce platform.

2. Mô tả **lifecycle** của một ADR từ khi được đề xuất đến khi bị supersede. Tại sao ADRs không bao giờ bị delete?

3. Một ADR hiệu quả cần có những thành phần nào? Giải thích tại sao mỗi thành phần quan trọng.

4. Phân biệt giữa ADR status **`deprecated`** và **`superseded`**. Khi nào dùng cái nào?

5. Tại sao decision classification quan trọng? Nếu team tạo ADR cho mọi decision nhỏ sẽ xảy ra vấn đề gì?

### B. Phân tích tình huống (3 câu × 15 điểm)

1. Team của bạn vừa join một công ty có 50 ADRs nhưng 30 trong số đó có status `accepted` dù đã 2 năm không được update. Implementation hiện tại khác với nhiều ADRs. Bạn sẽ làm gì để giải quyết vấn đề này? Đề xuất concrete steps.

2. Tech Lead propose ADR *"Adopt GraphQL thay vì REST APIs"* với lý do *"GraphQL là tương lai"*. ADR chỉ list 1 alternative (REST) với cons rất mạnh và pros rất yếu. Bạn là Staff Engineer, bạn sẽ review ADR này như thế nào? Những câu hỏi nào bạn sẽ đặt ra?

3. Hai team đang develop hai services khác nhau. Team A viết ADR chọn Kafka cho event streaming. Team B cũng viết ADR chọn RabbitMQ cho cùng use case mà không biết về ADR của Team A. Là Principal Engineer, bạn sẽ xử lý tình huống này như thế nào? Làm sao để prevent tình huống này trong tương lai?

### C. Thiết kế hệ thống (2 câu × 20 điểm)

1. Design một **ADR management system** cho organization 100 engineers, 10 teams. Requirements: searchable by tags/status/domain, support for cross-team ADRs, notification system khi ADR được create/update, integration với GitHub PRs. Mô tả architecture, data model, và workflow.

2. Design một **decision-making framework** cho startup đang scale từ 10 lên 100 engineers. Framework phải balance giữa decision velocity và decision quality, define rõ ai có quyền quyết định gì, khi nào cần ADR, khi nào không. Include escalation paths và conflict resolution mechanisms.

### D. Bài tổng hợp (30 điểm)

Bạn vừa join một fintech company làm về payment processing. System hiện tại dùng monolithic architecture, đang gặp vấn đề về scalability và deployment speed. CTO muốn migrate sang microservices nhưng chưa có consensus trong engineering team.

**Nhiệm vụ:**

1. Viết ADR proposal cho migration strategy (incremental vs big bang).
2. Include decision classification: đây là one-way hay two-way door?
3. Evaluate ít nhất 3 approaches: keep monolith, strangler pattern, full rewrite.
4. Capture business constraints: regulatory compliance, zero-downtime requirement, team size (15 engineers).
5. Define success metrics và rollback plan.
6. Identify stakeholders cần approve ADR này.

Viết ADR hoàn chỉnh theo template đã học, sẵn sàng cho review meeting với CTO và Principal Engineers.

---

## PART 13 – Flashcards

| # | Câu hỏi | Đáp án |
|---|---|---|
| 1 | **One-way door decision** là gì? | Decision khó hoặc không thể reverse (irreversible). Ví dụ: chọn database technology, cloud provider. Cần careful analysis và full review. |
| 2 | **Two-way door decision** là gì? | Decision có thể reverse nếu sai (reversible). Ví dụ: chọn logging library, API framework. Có thể decide fast và adjust later. |
| 3 | **ADR** là viết tắt của gì? | Architecture Decision Record — document capture architectural decision, context, và consequences. |
| 4 | **4 statuses** của ADR? | `proposed` (đang xem xét), `accepted` (đã approve), `deprecated` (không còn valid), `superseded` (bị replace bởi ADR mới). |
| 5 | Tại sao ADRs **không bao giờ bị delete**? | Để maintain historical record. Future readers cần hiểu tại sao decision cũ được make, ngay cả khi nó đã outdated. Delete ADRs = lose institutional memory. |
| 6 | **Context section** nên include gì? | Problem statement, constraints (technical/business/regulatory), requirements, current state, stakeholders. |
| 7 | **Consequences section** nên include gì? | Positive outcomes (benefits), negative outcomes (trade-offs), risks (what could go wrong). Phải balanced, không chỉ positive. |
| 8 | **Khi nào cần viết ADR?** | Khi decision là one-way door OR impact cao OR cost cao. Không cần ADR cho small decisions (chọn library nhỏ, refactoring minor). |
| 9 | **ADR owner** là ai? | Person hoặc team responsible for keeping ADR current. Khi owner rời company, phải reassign ownership. |
| 10 | **Supersede** ADR nghĩa là gì? | New ADR replaces old ADR. Old ADR status chuyển thành `superseded` và link đến new ADR. Maintain decision history. |

---

## PART 14 – Summary & Completion Criteria

### Core Concepts

1. Technical decision making cần **framework**: classify decisions bằng one-way/two-way door matrix.
2. ADRs capture **institutional knowledge**: context, decision, consequences.
3. ADR lifecycle: `proposed → accepted → deprecated/superseded` — **never deleted**.
4. Không phải mọi decision đều cần ADR: match documentation effort to decision impact.
5. **ADR quality > quantity:** 10 good ADRs tốt hơn 100 bad ones.
6. ADR practice scales cùng organization: informal → formal → governed.
7. Ownership và regular reviews prevent stale ADRs.

### Key Takeaways

- Decisions nên được document **TRƯỚC** implementation, không phải sau.
- Context quan trọng bằng decision: future readers cần hiểu **WHY**.
- Consequences phải balanced: acknowledge trade-offs honestly — negative outcomes không phải dấu hiệu yếu đuối mà là dấu hiệu trưởng thành.
- ADRs là **living documents**: update khi reality thay đổi.
- Decision framework giúp avoid paralysis: biết khi nào decide fast vs slow.
- ADR practice builds **organizational learning muscle** — kỹ năng này distinguish Senior từ Staff, Staff từ Principal.

### Checklist tự đánh giá

- [ ] Tôi có thể explain one-way vs two-way door decisions với ví dụ.
- [ ] Tôi có thể viết ADR theo template chuẩn với đầy đủ sections.
- [ ] Tôi hiểu ADR lifecycle và tại sao ADRs không bị delete.
- [ ] Tôi có thể classify decisions và biết khi nào cần ADR.
- [ ] Tôi có thể review ADR của người khác và provide constructive feedback.
- [ ] Tôi hiểu cách organize ADR repository để dễ discover.
- [ ] Tôi có thể identify common ADR failures (fatigue, stale, political, orphan, paralysis).
- [ ] Tôi hiểu vai trò của Senior/Staff/Principal trong ADR process.
- [ ] Tôi có thể build simple ADR management tool (Lab 2).
- [ ] Tôi sẵn sàng apply ADR practice vào project thực tế.

### Next Steps

1. **Practice:** Viết ADR cho next technical decision bạn face trong work/project.
2. **Review:** Find existing ADRs trong company (nếu có) và evaluate quality — dùng rubric từ Lab 3.
3. **Share:** Teach ADR concept to team members, start ADR practice nếu chưa có.
4. **Tooling:** Build hoặc adopt ADR management tool phù hợp với team (bắt đầu với `adr-tools` hoặc CLI từ Lab 2).
5. **Bài kế tiếp — Lesson 45: Cross-Team Collaboration and Influence** — cách influence decisions ở scope lớn hơn, negotiate với stakeholders, và build consensus across organizations. ADR là nền tảng: có artifact chung mới có influence dựa trên bằng chứng thay vì quyền lực.

---

**Nguồn tham khảo chính:**

- Michael Nygard, *Documenting Architecture Decisions* (2011) — bài viết gốc định nghĩa ADR: [cognitect.com](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
- Amazon Working Backwards / Two-way door decisions (Jeff Bezos) — framework one-way vs two-way door.
- ThoughtWorks Technology Radar — adr-tools và các practice liên quan.
- Simon Brown, *Software Architecture for Developers* — context & decision documentation.
- Martin Fowler, *ArchitectureDecisionRecord* (martinfowler.com) — ADR summary và best practices.
