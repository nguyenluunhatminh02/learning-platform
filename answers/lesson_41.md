# Answer Key — Lesson 41: Domain-Driven Design: Bounded Contexts

> Nguồn: `lessons/stage-06/lesson_41.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Bounded Context khác gì với "microservice"? Một microservice có thể chứa nhiều bounded context không? Vì sao?**

**Bounded Context** là ranh giới *ngôn ngữ + model*: phạm vi mà một model cụ thể nhất quán và có ý nghĩa (Evans, Ch. 14). Nó là khái niệm *domain/modeling* — có thể nằm trong cùng process, cùng DB instance; điều bắt buộc là model bên trong nhất quán và có owner.

**Microservice** là ranh giới *deployment/runtime*: một service deploy độc lập, giao tiếp qua network. Nó là khái niệm *infrastructure*.

Khác nhau cốt lõi: BC trả lời "từ nào nghĩa gì với team nào", microservice trả lời "unit deploy/scale nào". Tách BC ≠ tách service; tách service mà không có BC = distributed monolith.

**Microservice có thể chứa nhiều bounded context?** Có thể về mặt kỹ thuật (một service chứa 2 module với model riêng), nhưng đó là smell: mỗi context nên có owner và change cadence riêng — gộp nhiều context vào một service thường có nghĩa một team phải gánh nhiều ngôn ngữ domain (cognitive load cao) hoặc hai context đang *giả vờ* là một. Nguyên tắc Evans/Vernon: tách theo ownership/change cadence, không theo thời trang microservice — ngược lại cũng không gộp context khác ngôn ngữ chỉ vì tiện deploy.

**Câu 2 — Tại sao cùng tên class `Customer` ở 2 context không phải là DRY violation? DRY thực sự áp dụng vào cái gì ở đây?**

DRY = "Don't Repeat Yourself" — áp dụng cho **knowledge/rule**, không phải cho **tên hay dữ liệu trùng lặp**. Hai `Customer` khác nghĩa (Sales: người chi tiền, có tier; Billing: người chịu trách nhiệm thuế, có taxId) là hai *knowledge domain* khác nhau — không có gì bị "repeat".

Nếu ép một class dùng chung (như `SharedCustomer` trong Code A) mới là vi phạm tinh thần DRY theo hướng ngược lại: mỗi team phải *re-implement* logic của mình trên model sai (`taxId?` nullable, enum gộp), sinh ra code trùng lặp ngụy trang và bug.

DRY thực sự áp dụng ở đây cho: (1) **invariant của từng context** — viết một lần, enforce bằng constructor/test trong context đó; (2) **published language/contract** — primitive ID và event schema versioned chỉ define một nơi, không định nghĩa lại ở mỗi consumer; (3) phần model *thực sự* giống nhau (value object `Money`) → mới cân nhắc Shared Kernel.

**Câu 3 — Định nghĩa Core / Supporting / Generic subdomain; nêu ví dụ e-commerce.**

- **Core**: khác biệt hóa, là lý do khách chọn bạn → ví dụ e-commerce: recommendation engine, pricing engine, checkout flow. Chiến lược: đầu tư sâu nhất, build in-house.
- **Supporting**: cần thiết nhưng không chiến thắng → ví dụ: loyalty, invoicing. Chiến lược: "đủ tốt", build vừa phải.
- **Generic**: ai cũng có, mua/thuê được → ví dụ: email sending, payment gateway, auth. Chiến lược: buy/rent, không xây.

Quyết định Core/Supporting/Generic **trước** khi quyết định split/merge — ranh giới quanh Core phải ổn định nhất vì model đổi nhiều nhất và giá trị lớn nhất.

**Câu 4 — Khi nào chọn Conformist thay vì ACL? Trade-off cụ thể?**

**Chọn Conformist khi**: downstream **không có đòn bẩy/kinh phí** để tự thiết kế lại model của mình — chấp nhận model upstream "nguyên si" (ví dụ: Marketing dùng `orderId`, `customerId` của Sales nguyên vẹn). Cũng hợp lý khi upstream ổn định, contract đơn giản, và cost of translation > cost of coupling.

**Chọn ACL khi**: model bên ngoài "ô nhiễm" (legacy, upstream mạnh đổi liên tục, domain khác biệt) — downstream cần giữ model sạch (ví dụ: Shipping dịch `OrderPlaced` → `ShipmentDraft` với đúng field nó cần).

**Trade-off cụ thể**:

| | Conformist | ACL |
|---|---|---|
| Độ phức tạp | Thấp — không viết lớp dịch | Trung bình–Cao — viết + bảo trì mapper |
| Tự chủ downstream | Thấp — bị upstream thay đổi đè | Cao — model sạch, upstream đổi không kéo theo |
| Rủi ro | Upstream breaking change → downstream gãy | Lớp dịch lỗi/miss field, chi phí mapping |

Tóm: Conformist = đổi lấy đơn giản bằng cách chấp nhận phụ thuộc; ACL = trả chi phí code để mua sự độc lập của model.

**Câu 5 — Một aggregate được phép thay đổi trong bao nhiêu transaction? Điều gì xảy ra khi một thao tác cần đổi 2 aggregate ở 2 context?**

**Mỗi aggregate = đúng 1 transaction** (Vernon, *Implementing DDD* Ch. 11): mọi thay đổi của aggregate xảy ra qua method của nó, invariant được enforce trong boundary transaction đó, và mỗi transaction modify đúng 1 aggregate root (cross-aggregate trong *cùng* context cũng nên tránh — dùng eventual consistency).

**Khi thao tác cần đổi 2 aggregate ở 2 context**: **không** dùng 2PC distributed transaction (mất availability, kinh phí cao) mà dùng **saga / compensating events + transactional outbox** (nối Lesson 40):
1. Context A sửa aggregate A trong tx local của nó, phát event qua outbox (nguyên tử với state).
2. Context B nhận event (at-least-once), idempotent, sửa aggregate B trong tx local của B.
3. Nếu step nào fail → compensating event/step để rollback logic (không rollback vật lý chéo).

Cross-context = event/published language, không share model, không share transaction.

### Phần B — 3 câu phân tích tình huống

**Câu 6 (a) — Hai team dùng chung bảng `product`, mỗi team thêm 5 cột riêng → phân tích model rot & false consistency; đề xuất cách tách.**

*Model rot đang diễn ra:*
- Mỗi team thêm 5 cột riêng → bảng phình to, cột nullable "optional theo ngữ cảnh" (team A không dùng cột của team B → NULL âm thầm).
- Enum/status gộp nhiều nghĩa (giống `status` trong schema Lab 1: Sales hiểu ACTIVE/INACTIVE, Billing hiểu GOOD_STANDING/PAST_DUE) — cùng giá trị, khác hành vi.
- Comment kiểu `// chỉ Billing dùng`, `// chỉ Sales dùng` — mùi hôi kinh điển: model đang bị *xé nhỏ bằng convention thay vì bằng ranh giới*.
- Mỗi PR "sửa product" vô tình đụng code/cột team khác → regression ngẫu nhiên.

*False consistency đang diễn ra:*
- Mọi thứ có vẻ nhất quán vì **cùng tên bảng, cùng entity, join free** — nhưng thực chất hai team đang *hiểu khác nhau* cùng một model. Sự "nhất quán" chỉ nằm ở tên, không nằm ở nghĩa → bug không nổ ở compile mà nổ ở nghiệp vụ (ship sai, VAT sai...).

*Cách tách:*
1. **Context map**: tách `CatalogContext` (product read model, cache-friendly) và `InventoryContext`/`PricingContext` tùy nghĩa cột — quyết định theo *ngôn ngữ*: cột nào team nào *định nghĩa* nghĩa của nó.
2. **Pattern quan hệ**: Catalog là upstream cung cấp product DTO cho Sales → **Customer–Supplier** (đàm phán contract); team ít đòn bẩy → **Conformist**; nếu có legacy/CRM bên ngoài đổ data vào → **ACL**.
3. **Migration theo bước (expand-contract)**: (i) tạo schema mới per context + owner rõ per table; (ii) dual-write có kiểm soát / backfill; (iii) cutover read; (iv) cutover write; (v) drop cột cũ. Trong lúc chuyển: primitive `productId` là thứ duy nhất share.

**Câu 6 (b) — Event `PaymentCaptured` chứa full `Customer` object của Sales → vi phạm và cách sửa.**

*Vi phạm — model leak qua published language:*
- Payload mang **class/model của context khác** (name, address, tier, lifetimeValue) → Sales export model của mình làm contract ngầm; Settlement phụ thuộc schema Sales (Sales đổi field → Settlement ghi sổ sai, như sự cố `amount` → `amountMinor` ở Part 7).
- **Data leak/PII**: Settlement không cần `taxId` hay `lifetimeValue` — mang dư = tăng bề mặt rò rỉ (Part 8.5: ACL là ranh giới trust).
- Payload phình to (> ~2KB), có field consumer không dùng — đúng dấu hiệu failure #4 trong Part 8.1.
- Lifecycle mismatch: `tier` đổi theo chi tiêu trong khi event là snapshot — consumer không biết "tier lúc capture" hay "tier hiện tại" → sai nghiệp vụ âm thầm.

*Cách sửa — primitive ID + event schema tối thiểu:*
```json
{
  "eventType": "payment.captured.v1",
  "event_id": "evt_01HZX...",
  "merchantId": "m_42",
  "paymentId": "pay_991",
  "customerId": "C-77",
  "amountMinor": 250000,
  "currency": "VND",
  "capturedAt": "2026-12-21T10:00:00Z"
}
```
- Chỉ **primitive + ID** (`customerId`, `paymentId`, `amountMinor` integer, `currency` ISO-3).
- Versioned: `payment.captured.v1` + contract test (zod/JSON Schema) chặn breaking change.

*Chứng minh đủ dữ liệu cho Settlement ghi sổ:*
Settlement (context Finance) sở hữu model `Transaction` của riêng nó — nó cần: số tiền (`amountMinor`), loại tiền (`currency`), đối tượng giao dịch (`paymentId`, `merchantId`, `customerId`), thời điểm (`capturedAt`). **Không** cần name/address/tier/lifetimeValue để ghi sổ. Nếu sau này Settlement cần thêm thông tin (ví dụ tên merchant để in báo cáo) → thêm field *additive* vào version mới hoặc Settlement tự query API của context sở hữu data đó qua ACL — không bao giờ nhận full entity.

**Câu 6 (c) — 12 microservices cho 3 developer → nhận định và đề xuất.**

*Nhận định — context quá nhỏ (Part 8.3):*
- **Event storm**: 3 dev, 12 service → mỗi thao tác nghiệp vụ nhảy 6+ network hop, latency p99 tăng do hop + serialization, eventual consistency lag kéo dài.
- **Cognitive load vượt ngưỡng**: mỗi service một pipeline deploy, một monitoring dashboard, một contract — 3 người không thể gánh 12 unit of ownership (Team Topologies: mỗi team chỉ gánh được ~2–3 service).
- **Distributed monolith thật**: team vẫn phải họp chung mọi quyết định ("đổi field này service kia có chết không?") → tách *deploy* nhưng không tách *ownership* → chỉ mất chi phí network, không mua được autonomy.
- **Ship chậm hơn**: release coordination 12 service = overhead khổng lồ so với 4 tháng deadline.

*Đề xuất — modular monolith với ranh giới context giữ nguyên:*
1. **Một deploy unit**, nhưng package-per-context: `com.app.jobs`, `com.app.proposals`, `com.app.chat`, `com.app.escrow`, `com.app.reviews`, `com.app.admin` — không import class cross-context.
2. **Schema-per-context trong cùng DB** (hoặc bảng-per-context với owner rõ).
3. Context giao tiếp bằng **event in-process + outbox** (chuẩn bị sẵn để tách sau) — không gọi hàm chéo tùy tiện.
4. Fitness functions trong CI: ArchUnit/boundary lint + contract test cho mọi event.
5. Ghi lại Context Map trong README; mỗi context có owner (kể cả khi 1 người gánh 2 context).

*Tín hiệu sau này sẽ tách thật:*
- **Change cadence lệch rõ**: một context cần deploy 5 lần/ngày, context khác 1 lần/tuần.
- **Ownership tách thật**: thêm dev mới, hire theo context, team không cần họp chung nữa.
- **Scale needs khác biệt**: một context (ví dụ chat) cần scale ngang riêng, hot path riêng.
- **Fault isolation cần thiết**: failure của context A đang kéo sập context B.
- Ngược lại: nếu vẫn phải họp chung mọi quyết định → *không* tách (đó mới là distributed monolith).

### Phần C — 2 bài thiết kế hệ thống

**Câu 7 (1) — Context Map cho nền tảng logistics đa dịch vụ (Shipment, Warehouse, Billing, Tracking).**

*Context Map (Mermaid):*

```mermaid
flowchart LR
    subgraph contexts["Bounded Contexts"]
        SHIP["ShipmentContext<br/>(Shipment, dispatch)"]
        WH["WarehouseContext<br/>(Stock, pick/pack)"]
        BILL["BillingContext<br/>(Invoice, VAT)"]
        TRACK["TrackingContext<br/>(TrackingEvent, read model)"]
        LEG["LegacyERP<br/>(10 năm, không đổi)"]
        PARTNER["Partner 3PL API"]
    end
    SHIP -->|"Customer–Supplier<br/>Shipment là upstream, WH nhận OrderToPick (primitive ID)"| WH
    SHIP -->|"ACL: ShipmentDispatched<br/>Billing dịch sang InvoiceDraft"| BILL
    WH -->|"Open Host Service + Published Language<br/>StockReserved v1, versioned"| SHIP
    TRACK -->|"Conformist<br/>theo dõi event của SHIP/WH nguyên si"| SHIP
    BILL -.->|"Separate Ways<br/>legacy báo cáo tài chính cũ"| LEG
    SHIP -.->|"Separate Ways<br/>partner API ngoài không nối realtime"| PARTNER
```

*Giải thích pattern từng cặp:*
- **Shipment → Warehouse (Customer–Supplier)**: Shipment là upstream — nó *ra quyết định dispatch*; Warehouse là customer nhận `OrderToPick` (orderId, sku, qty — primitive). Cả hai đàm phán contract; Shipment cam kết contract là cam kết thật.
- **Warehouse → Shipment (Open Host Service + Published Language)**: Warehouse expose `StockReserved v1` ổn định, versioned, nhiều consumer (Shipment, Reorder). Warehouse thành "nền tảng" tồn kho.
- **Shipment → Billing (ACL)**: model Shipment ("ô nhiễm" với Billing — có priority, carrier, route...) → ACL dịch `ShipmentDispatched` sang `InvoiceDraft` với đúng field thuế cần (shipmentId, amount, taxId).
- **Tracking → Shipment (Conformist)**: Tracking (read model, ít đòn bẩy) chấp nhận event của Shipment/Warehouse nguyên si — đổi lấy độ đơn giản, chấp nhận phụ thuộc upstream.
- **Billing ⇢ LegacyERP (Separate Ways)**: legacy sẽ bị thay thế hoặc tích hợp đắt hơn lợi ích → ETL batch riêng, không nối realtime.
- **Shipment ⇢ Partner 3PL (Separate Ways)**: partner API ngoài, đổi chậm, integration cost > benefit → sync batch định kỳ hoặc để partner tự pull.

*Eventual consistency strategy cho cặp quan trọng nhất (Shipment ↔ Warehouse):*
1. **Event versioned**: `stock.reserved.v1` / `stock.released.v1` — primitive + ID (`reservationId`, `orderId`, `sku`, `qty`), additive change khi thêm field.
2. **Transactional outbox** ở context phát (Lesson 40): state change + event ghi nguyên tử, hết dual-write.
3. **At-least-once + idempotent consumer**: Warehouse/Shipment dedupe theo `reservationId`/`orderId` (set TTL), duplicate = no-op.
4. **Reconciliation job định kỳ**: soi diff read model vs event stream; alert khi lệch > threshold (ví dụ 5 phút).
5. **Correlation ID** xuyên context để truy vết một shipment qua Shipment→Warehouse→Billing.
6. Không dùng 2PC — chấp nhận lag eventual; nghiệp vụ yêu cầu reservation phải *đúng eventually*, không cần đồng bộ tức thì.

*2 chỗ Separate Ways*: (1) LegacyERP báo cáo tài chính; (2) Partner 3PL API ngoài (đã nêu trong sơ đồ).

**Câu 7 (2) — Strangler: legacy 1 DB 50 bảng → các context theo từng bước.**

*3 context đầu tiên theo subdomain:*
1. **IdentityContext** (nền tảng, hướng Generic) — User, auth: tách sớm để các context khác depend vào published language `UserRegistered v1`.
2. **OrderContext** (Core) — `orders`, `order_items`: hot path, đổi nhiều nhất, là lý do tồn tại của hệ thống → strangler theo Core trước (Part 8.3).
3. **CatalogContext** (Core/Supporting) — `products`, read model tách được ngay vì chủ yếu đọc, ít write cross-context.

(Billing/invoice để phase 2 — Supporting, sau khi Order ổn định contract.)

*Thứ tự migration (expand-contract, không downtime):*
1. **Expand**: tạo schema mới per context (`identity.users`, `orders.orders`, `catalog.products`) — song song với legacy, **không drop gì**.
2. **Dual-write có kiểm soát**: write đi 2 nơi (legacy + new) qua cùng service layer/outbox — có reconciliation job so sánh 2 bên; rollback = tắt dual-write, legacy vẫn đúng.
3. **Backfill**: migrate data cũ sang schema mới — **idempotent** (upsert theo natural key), chạy batch, check count/checksum legacy vs new.
4. **Cutover read**: route read sang schema mới (feature flag), so sánh kết quả read cũ vs mới (shadow read) → sai lệch = stop.
5. **Cutover write**: chuyển write chính sang schema mới, legacy read-only rồi off.
6. **Drop cột/bảng cũ**: sau khi ổn định N ngày (ví dụ 2 tuần), xóa legacy + dual-write code; contract test vẫn chạy.

*Rủi ro migration (≥4) + mitigation:*
1. **Data drift** (dual-write 2 bên lệch do bug/timing) → mitigation: reconciliation job định kỳ + alert; dual-write qua cùng transaction/outbox, không `db.save(); db.save();` tay; checksum row count.
2. **Backfill không idempotent** (chạy lại = duplicate/lost data) → mitigation: upsert theo natural key, có run-id, resume được, verify count sau mỗi batch.
3. **Rollback khó sau cutover write** (data mới ghi vào schema mới, legacy đã stale) → mitigation: giữ dual-write đến tận cutover-read ổn định; rollback plan viết trước; chỉ drop legacy sau grace period; backup snapshot trước cutover.
4. **Contract consumer cũ gãy** (field đổi tên/bỏ khi tách) → mitigation: contract test cho mọi published event chạy CI *cả hai* team (provider + consumer); additive changes trước, breaking = version `.v2` song song với `.v1`; expand-contract cho schema (thêm cột mới → migrate → drop cột cũ, không đổi tên tại chỗ).
5. *(bonus)* **Lost update cross-context** khi 2 bên vẫn ghi cùng bảng trong transition → mitigation: mỗi bảng có đúng 1 owner ngay từ dual-write (write path qua owner context), cấm write cross-schema trong CI.

### Phần D — 1 bài tổng hợp

**Câu 8 — Marketplace cho freelancer: Context Map + 3 quyết định kiến trúc quan trọng nhất + trade-off.**

*Context Map (Mermaid):*

```mermaid
flowchart LR
    subgraph contexts["Bounded Contexts"]
        IDN["IdentityContext<br/>User, auth (Generic)"]
        JOB["JobContext<br/>Job, proposal (Core)"]
        CHAT["ChatContext<br/>Message, thread (Supporting)"]
        ESC["EscrowContext<br/>Milestone, payment (Core)"]
        REV["ReviewContext<br/>Review, rating (Supporting)"]
        ADMIN["AdminContext<br/>Dispute, moderation (Supporting)"]
        MAIL["Email gateway<br/>(mua/thuê)"]
        SEO["External SEO<br/>(không tích hợp realtime)"]
    end
    IDN -->|"Open Host Service + Published Language<br/>UserRegistered v1"| JOB
    IDN -->|"Published Language"| ESC
    IDN -->|"Published Language"| CHAT
    JOB -->|"ACL: ProposalAccepted<br/>Escrow dịch sang FundingHold"| ESC
    ESC -->|"Domain event: MilestoneReleased"| REV
    ADMIN -->|"ACL: DisputeOpened từ Escrow"| ESC
    CHAT -.->|"Separate Ways với legacy email"| MAIL
    REV -.->|"Separate Ways: SEO review widget"| SEO
```

*Subdomain đánh dấu:*
- **Core**: Job (matching client–freelancer), Escrow (milestone-based payment — giá trị kinh doanh đặc thù).
- **Supporting**: Chat (cần nhưng không tự khác biệt hóa), Review, Admin/dispute.
- **Generic**: Identity/auth (mua OIDC sẵn), payment gateway cho escrow (Stripe), email.

*3 quyết định kiến trúc quan trọng nhất + trade-off:*

**Quyết định 1 — Modular monolith (không phải microservice), 2 backend dev, 4 tháng, 10k user/tháng.**
- *Lý do*: team 8 người (2 backend), change cadence còn đồng nhịp, scale 10k user/tháng không cần tách deploy; 1 pipeline, transaction local trong context, refactor toàn cục, debug một tiến trình; tránh distributed monolith với 2 dev gánh N service.
- *Trade-off*: không scale/fault-isolate từng context; một module crash ảnh hưởng app; scaling ngang theo context bị giới hạn (chấp nhận được ở 10k user — sau này tách theo tín hiệu change cadence/ownership).
- *Giữ ranh giới*: package-per-context + schema-per-context + ArchUnit/contract test — tách *code* ngay, tách *deploy* hoãn.

**Quyết định 2 — Pair Escrow ↔ Job dùng ACL (Event/Contract), không share model.**
- *Lý do*: model Job (title, budget, skills) và model Escrow (hold, release, dispute) khác lifecycle và owner; Escrow chỉ cần primitive (`jobId`, `milestoneId`, `amountMinor`, `currency`) — mang full Job vào event = model leak (Câu 6b). ACL dịch `ProposalAccepted`/`MilestoneFunded` sang `FundingHold` với đúng field.
- *Trade-off*: chi phí viết + bảo trì lớp dịch và contract test; đổi lại: Escrow không gãy khi Job đổi schema (quan trọng với payment — lỗi tiền thật); PII/field dư không rò sang payment context.
- *Alternative đã cân nhắc*: Conformist (đơn giản hơn) — từ chối vì Escrow là Core liên quan tiền, cần model sạch; Shared Kernel `Money` value object thì *nên* dùng cho amount+currency.

**Quyết định 3 — Event-driven giữa các context qua in-process bus + transactional outbox (chuẩn bị Kafka), eventual consistency cho chat/review; không dùng 2PC.**
- *Lý do*: milestone release (Escrow) → review (ReviewContext), dispute (Admin) cần đi qua event; outbox giải dual-write (Lesson 40); eventual consistency chấp nhận được (review không cần đồng bộ *ngay* với payment).
- *Trade-off*: consumer phải idempotent + reconciliation; user thấy "review chưa hiện" tạm thời — chấp nhận được; đổi lại không kinh phí 2PC, availability cao, mỗi context tx riêng (1 aggregate = 1 tx).

*Quyết định cố ý hoãn + điều kiện:*
- **Hoãn: tách ChatContext thành service riêng (hoặc chọn message broker cụ thể như Kafka vs Postgres queue).**
- *Điều kiện để quyết định*: (1) chat có scale/latency requirement vượt module hiện tại (ví dụ realtime 100k concurrency, fan-out khác biệt); (2) ownership tách thật — team riêng gánh chat; (3) change cadence lệch rõ (chat deploy hàng ngày, job deploy hàng tuần). Đến lúc đó: tách theo tín hiệu, giữ contract event đã có sẵn — modular monolith đã chuẩn bị cho việc này.

---

## 2. Đáp án / gợi ý chi tiết các lab PART 10 + Rubric chấm

> Rubric chấm chung cho cả 3 lab: **Functional (50%)** — chạy được, test xanh, acceptance criteria đạt; **Performance (20%)** — không regression latency/đúng mục tiêu performance của lab; **Code quality (30%)** — boundary sạch, invariant có test, contract có version, code đọc được.

### Lab 1 — Nhận diện ranh giới (warm-up)

**Đáp án / gợi ý chi tiết:**

*(a) Ubiquitous language khác biệt theo context — 5 conflict hợp lệ (mỗi cái +1):*

| Từ | Nghĩa ở Sales | Nghĩa ở Billing / bên kia | Bằng chứng trong schema |
|---|---|---|---|
| `status` (customer) | ACTIVE/INACTIVE (loyalty, ẩn trang chủ) | GOOD_STANDING/PAST_DUE (chặn checkout, VAT) | cột `customer.status` ghi chú 2 nghĩa |
| `address` | (không sở hữu) | Shipping *đọc* in nhãn; Marketing *ghi đè* theo campaign | 1 cột, 2 writer → race ship sai địa chỉ |
| `email` | nhận tin Sales? | Marketing dùng gửi campaign theo bracket | cột `email` dùng bởi 2 ngữ cảnh |
| `order.status` | placed/paid (Sales) | Shipping không ship khi chưa paid | bảng `order`, `status` mỗi team hiểu khác |
| `shipment_id` / `invoice_id` | Sales sở hữu `order` | Shipping/Billing ghi ngược vào | comment `-- cross-context write!` |

*(đáp án mở rộng thường gặp thêm: `created_at` nghĩa khác nhau — thời điểm đăng ký vs thời điểm khai thuế vs thời điểm tạo shipment; `lifetime_value` chỉ Sales nhưng Marketing đọc để bracket email.)*

*(b) Mermaid context map — tối thiểu 3 pattern có tên (+2):* ví dụ chuẩn:

```mermaid
flowchart LR
    SALES["SalesContext"] -->|"ACL: OrderPlaced → ShipmentDraft"| SHIP["ShippingContext"]
    SALES -->|"Shared Kernel: Money value object"| BILL["BillingContext"]
    MKT["MarketingContext"] -->|"Conformist: chấp nhận orderId/customerId của Sales"| SALES
    SALES -->|"Customer–Supplier: Identity upstream cung cấp UserDto"| IDN["IdentityContext"]
    SALES -.->|"Separate Ways với LegacyReports"| LEG["LegacyReports"]
```

Yêu cầu: context nodes + labeled edges đúng hướng + tên pattern. (Chấp nhận nhiều đáp án khác nhau nếu pattern tên đúng, arrow đúng nghĩa upstream/downstream.)

*(c) 1 ACL interface (signature rõ) — ví dụ:*

```typescript
// acl.ts — Shipping sở hữu interface, không import SalesCustomer
export interface ShipmentDraft {
  orderId: string;
  street: string;
  city: string;
}
export interface OrderPlacedToShipment {
  toShipmentDraft(event: { orderId: string; shipToStreet: string; shipToCity: string }): ShipmentDraft;
}
// hoặc Java:
public interface ShipmentDraftMapper { ShipmentDraft map(OrderPlaced e); }
```

*Subdomain đánh dấu (+1):* Core = checkout/order matching; Supporting = loyalty, invoicing, shipping logistics cơ bản; Generic = auth, email, payment gateway.

*Extension (3 chỗ Separate Ways):* báo cáo Legacy (ETL batch), campaign tool bên thứ ba (push file/API định kỳ), export thuế (hàng quý, offline).

**Rubric Lab 1:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional — ≥5 discovered conflict hợp lệ** | 5 | Mỗi conflict +1, có bằng chứng schema/comment cụ thể |
| **Functional — Mermaid context map hợp lệ** | 2 | Context nodes + arrow đúng hướng + ≥3 tên pattern trên cạnh |
| **Functional — Subdomain Core/Supporting/Generic đúng** | 1 | Đánh dấu đúng, không nhầm Generic = Core |
| **Functional — 1 ACL interface có signature rõ** | 1 | Input/output type tường minh, không import cross-context |
| **Performance** | — | Không áp dụng (bài phân tích) — chấm đủ điểm nếu hoàn thành các mục trên |
| **Code quality — ACL** | 1 | Tên context-scope, fail-fast, comment "Shipping sở hữu interface" |

*Tổng: 10 điểm. Đạt: ≥7 (trong đó ≥5 functional + có map).*

**Ước tính thời gian:** **60–90 phút** (đọc schema 10', liệt kê conflict 20', vẽ map 15', viết ACL 15', rà extension 10').

---

### Lab 2 — Tách "God order table" trong Java 17 monolith

**Đáp án / gợi ý chi tiết (theo 5 tasks):**

**Task 1 — Tách model:**
- `com.shop.sales.Order`: aggregate root, constructor validate `total > 0`, method `place()` set `placed=true` 1 lần, **snapshot `shipTo` (street+city) lúc place** — không đọc lại `customer.address` lúc in nhãn (đây chính là fix cho test failing `shippingAddressMustNotBeMutatedByBillingOrMarketing`).
- `com.shop.shipping.Shipment`: entity riêng, tạo từ `OrderPlaced` payload, idempotent theo `orderId`.
- Không import class cross-context; `GodOrderService` còn lại (hoặc bỏ hẳn) chỉ là façade delegate.

**Task 2 — Event + publisher:**
- `record OrderPlaced(String orderId, String customerId, long amountMinor, String currency, String shipToStreet, String shipToCity)` — **chỉ primitive/ID**, có version (`order.placed.v1`).
- Interface `DomainEventPublisher { void publish(Object event); }` **do shipping sở hữu** (dependency inversion); implementation in-process queue demo.

**Task 3 — Contract test (zod/JSON schema):**
- Payload hợp lệ pass; payload thiếu `shipToStreet`, mang field lạ (`loyaltyTier`), hoặc `amountMinor` là float → fail.
- Chạy trong CI của cả provider (sales) và consumer (shipping).

**Task 4 — 2 invariant test:**
- Sales: `total > 0` → constructor ném `IllegalArgumentException`; `place()` lần 2 → `IllegalStateException`; `place()` trả về đúng 1 event.
- Shipping: không có `OrderPlaced` thì không tạo shipment; `onOrderPlaced` cùng `orderId` lần 2 = no-op (processed set size == 1).

**Task 5 — ArchUnit:**
```java
@ArchTest
static final ArchRule sales_never_depends_on_shipping =
    noClasses().that().resideInAPackage("..sales..")
        .should().dependOnClassesThat().resideInAPackage("..shipping..");
```
Chạy `mvn test` — fail = merge bị chặn.

**Checklist 8 mục acceptance — đáp án kỳ vọng:**
1. [x] 2 package `com.shop.sales` / `com.shop.shipping`, không import cross-context.
2. [x] `OrderPlaced` payload primitive/ID, có version.
3. [x] Invariant sales & shipping có test riêng.
4. [x] ArchUnit rule pass trong CI.
5. [x] Outbox giả lập (in-process queue) cùng transaction với state change.
6. [x] Idempotent consumer (duplicate `orderId` = no-op).
7. [x] Context Map (Mermaid) trong README.
8. [x] Migration tách schema `sales.orders`, `shipping.shipments` + backfill idempotent.

**Expected output demo (từ Code B):**
```
[sales] OrderPlaced published: orderId=O-1001 amountMinor=250000 VND
[shipping] create shipment for order=O-1001 -> 12 Lê Lợi, HCMC
[shipping] duplicate ignored: O-1001
```

*Extension:* thay in-process bus bằng Kafka/Debezium CDC từ outbox; thêm `order.placed.v2` additive (field mới `priority`) mà consumer v1 vẫn đọc được.

**Rubric Lab 2:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional — Boundary** | 3 | 2 package, không import cross-context; ArchUnit rule pass `mvn test` |
| **Functional — Event contract** | 3 | `OrderPlaced` primitive-only + version; contract test xanh, bắt được payload sai |
| **Functional — Invariants có test** | 2 | ≥2 test sales (`total>0`, `place()` 1 lần) + ≥2 test shipping (tạo từ event, idempotent) |
| **Functional — Test failing cũ PASS sau tách** | 2 | `shippingAddressMustNotBeMutated...` PASS nhờ snapshot `shipTo` lúc place |
| **Functional — Outbox + idempotency** | 2 | Outbox cùng tx với state; duplicate = no-op (log `duplicate ignored`) |
| **Functional — README Context Map + migration** | 1 | Mermaid trong README; script tách schema + backfill |
| **Performance** | 2 | Place order không thêm network hop nội bộ (modular monolith); không dual-write tay (1 write path duy nhất) |
| **Code quality** | 3 | Aggregate root đúng (tx qua method), naming theo context, façade mỏng, invariant enforce ở constructor không ở UI |

*Tổng: 18 điểm. Đạt: functional ≥10/13 VÀ ArchUnit pass VÀ không có import cross-context.*

**Ước tính thời gian:** **2–3 giờ** (đọc GodOrderService 15', tách model 40', event + contract test 30', invariant test 25', ArchUnit + migration + README 30', chạy lại toàn bộ 10').

---

### Lab 3 — TypeScript: Customer tách context + zod published language

**Đáp án / gợi ý chi tiết:**

**Task 1 — 3 module:**
- `sales.ts`: `SalesCustomer` (private constructor, `register()` enforce tier: ≥1000 GOLD, ≥500 SILVER, còn lại BRONZE) — không có field `taxId`.
- `billing.ts`: `BillingCustomer` (constructor throw nếu `taxId` rỗng), `issueVatInvoice` (vat = exempt ? 0 : round(net*0.1)).
- `acl.ts`: `toBillingCustomer(s, taxId, vatExempt)` — hai bên import chỉ qua ACL, không `from "../sales"` trong `billing.ts`.

**Task 2 — zod `customer.tax.updated.v1`:**
```typescript
export const customerTaxUpdatedV1 = z.object({
  eventType: z.literal("customer.tax.updated.v1"),
  customerId: z.string().min(1),
  taxId: z.string().min(1),
  vatExempt: z.boolean(),
});
```

**Test suite 1 — invariant từng context (giống Code A):**
- GOLD chỉ khi `lifetimeValue >= 1000` (999 ≠ GOLD, 1000 = GOLD).
- `new BillingCustomer("C-1", "  ")` throw.
- ACL giữ nguyên `id` xuyên context.

**Test suite 2 — contract test:**
- Payload hợp lệ → `safeParse().success === true`.
- Thiếu `taxId` → fail.
- `loyaltyTier` lọt vào event (model Sales rò sang) → fail (zod `.strict()` hoặc assert không có key lạ).
- Đổi tên field `taxId` → fail (breaking change bị chặn).

**Test failure demo (boundary):**
- Cố tình `import { SalesCustomer } from "./sales"` trong `billing.ts` → test tĩnh "billing không được import sales" RED (đọc file assert không có `from "./sales"`), hoặc `eslint-plugin-boundaries` fail. Revert → xanh lại. Đây là ArchUnit tương đương ở JS.

**Expected:** `npx vitest run` → 2 suites xanh; sau khi import sai → 1 RED rồi revert.

**Rubric Lab 3:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional — 3 module, import chỉ qua ACL** | 3 | `sales.ts`/`billing.ts`/`acl.ts`; billing không import sales (boundary test xanh) |
| **Functional — Invariant tests** | 3 | Sales tier boundary (999/1000), billing taxId bắt buộc, ACL id xuyên context |
| **Functional — Contract test** | 3 | Hợp lệ pass; thiếu taxId / `loyaltyTier` lọt / đổi tên field → fail |
| **Functional — Boundary test demo RED** | 1 | Import sai → test boundary fail rồi revert → xanh |
| **Performance** | 2 | ACL chỉ gọi khi cần (không per-row loop); `safeParse` ở consume path, hợp lý |
| **Code quality** | 3 | Readonly fields, private constructor, fail-fast constructor, zod `.strict()`, đặt tên theo context, không duplicate tier logic |

*Tổng: 15 điểm. Đạt: functional ≥8/10 VÀ có đủ 3 lớp test (invariant, contract, boundary).*

**Ước tính thời gian:** **60–90 phút** (tách 3 file 25', zod schema 15', suite invariant 15', contract test 20', boundary demo 10').

---

## 3. Bảng ước lượng thời gian tổng hợp

| Lab | Nội dung | Ước tính |
|---|---|---|
| **Lab 1** | Nhận diện ranh giới (warm-up): conflict + Context Map + ACL interface | **60–90 phút** |
| **Lab 2** | Tách God order table (Java 17 modular monolith, ArchUnit, contract test) | **2–3 giờ** |
| **Lab 3** | Customer tách context + zod published language (TypeScript) | **60–90 phút** |
| **Tổng 3 lab** | | **~4–6 giờ** |
| Bài (toàn lesson) | Đọc lý thuyết 2h + code + lab 3–4h + assessment 1–2h | **6–8 giờ** (PART 1) |

---

## 4. Đáp án nhanh — câu tự kiểm trong bài

### Checklist tự đánh giá PART 14 (8 mục) — tiêu chí "đạt"

1. **Context Map (Mermaid) cho hệ thống hiện tại, có tên pattern trên từng cạnh** → Đạt khi: ≥3 context nodes, edge có nhãn pattern tên đúng (ACL / Customer–Supplier / Conformist / OHS+PL / Shared Kernel / Separate Ways), arrow đúng hướng upstream/downstream.
2. **≥3 chỗ "same word different meaning" kèm bằng chứng** → Đạt khi: mỗi chỗ nêu được từ + 2 nghĩa khác nhau + bằng chứng code/schema (cột nullable, import, comment `// chỉ Billing dùng`).
3. **1 ACL mapper + 1 contract test** → Đạt khi: mapper có signature tường minh (input model A, output model B, fail-fast thiếu field); contract test bắt được payload thiếu field và payload mang field lạ.
4. **Giải thích tách service vs modular monolith bằng change cadence/ownership** → Đạt khi: nêu được 2 tín hiệu tách thật (change cadence lệch, ownership tách, scale/fault riêng) và 2 tín hiệu distributed monolith (vẫn họp chung mọi quyết định, deploy nhưng không tự chủ) — **không** nói "microservice tốt hơn".
5. **Liên hệ event với Lesson 40** → Đạt khi: nêu được outbox (state+event nguyên tử, hết dual-write), at-least-once → idempotent consumer bắt buộc, và giải thích event mang model của context sở hữu (primitive + ID, không full entity).
6. **Lab 2 với ArchUnit rule pass** → Đạt khi: `mvn test` xanh, rule `noClasses()..sales.. dependOn..shipping..` pass, không import cross-context.
7. **10 flashcards Part 13 (tự chấm 9/10 đạt)** → Xem bảng đáp án nhanh dưới đây.
8. **1 bài thiết kế Part 12 (rubric: subdomain + pattern có tên + trade-off + eventual consistency strategy)** → Đạt khi: đủ 4 thành phần; tham khảo đáp án Câu 7 (1)/(2) và Câu 8.

### Flashcards PART 13 — đáp án nhanh (10/10)

| # | Q | A (đáp án nhanh) |
|---|---|---|
| 1 | Định nghĩa Bounded Context (Evans)? | Phạm vi mà một model cụ thể **nhất quán và có ý nghĩa** (DDD 2003, Ch. 14). |
| 2 | Model vs Bounded Context? | Model là bản đồ; context là vùng đất bản đồ đó đúng — bản đồ chỉ sai khi mang sang vùng đất khác. |
| 3 | Ubiquitous Language dùng ở đâu? | Mọi giao tiếp team (mẫu, ticket, code), **code hóa** thành tên class/method/event — không chỉ tài liệu. |
| 4 | Dấu hiệu 1 model dùng cho nhiều ngữ cảnh? | Cột nullable "optional theo ngữ cảnh", enum gộp, comment "chỉ Billing dùng", entity import từ context khác. |
| 5 | Shared Kernel cần gì? | Đồng ý chung 1 phần model + quy trình thay đổi chặt (cả 2 approve); thường value object nhỏ như `Money`. |
| 6 | ACL giải quyết gì? | Ngăn model bên ngoài xâm nhiễm qua **translation layer** — downstream giữ model sạch, mapping fail-fast. |
| 7 | OHS + Published Language? | API/event **ổn định, versioned** cho nhiều consumer — cách một context thành "nền tảng". |
| 8 | Sao không 2PC giữa contexts? | Kinh phí & availability: 2PC chặn participant khi coordinator treo → chọn eventual consistency + saga/outbox. |
| 9 | Khi nào gộp 2 context? | Khi 2 đội nói **cùng ngôn ngữ** và đổi **cùng nhịp** — gộp giảm chi phí tích hợp không đánh đổi autonomy. |
| 10 | BC ↔ Aggregate? | Aggregate là đơn vị transaction **trong** 1 context; không aggregate nào vượt ranh giới; cross-context = event/saga. |

### Câu Socratic tự kiểm PART 2 (không có đáp án duy nhất — tiêu chí trả lời đạt)

1. **Vì sao "một DB dùng chung" từng là best practice lại thành điểm nghẽn ở 40 người?** → Đạt khi nêu: join free/refactor dễ đúng với 1–2 người hiểu cùng model; ở 40 người mỗi team áp tập nghĩa riêng → false consistency + model rot; chi phí giao tiếp + regression cross-team vượt benefit của join; ownership mờ → ai cũng sửa, ai cũng sợ sửa.
2. **Ranh giới theo kỹ thuật hay ngôn ngữ kinh doanh?** → Đạt khi chọn **ngôn ngữ kinh doanh** (+ ownership + change cadence); ranh giới kỹ thuật (service nào gọi service nào) chỉ là *hệ quả* — nếu vẽ theo call graph sẽ tạo distributed monolith khi language chưa tách.

---

*End of answer key — Lesson 41.*
