# Answer Key — Lesson 13: API Versioning Strategies and Migration

> **Stage 03 | API Design | Bài 13**
> Nguồn: `lessons/stage-03/lesson_13.html`
> Mục đích: đáp án PART 12, gợi ý/rubric lab PART 10, thời gian làm lab, đáp án nhanh self-check (PART 13–14).
> **KHÔNG** sửa HTML — file này chỉ để đối chiếu sau khi tự làm.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. Câu hiểu biết (5)

**1. Phân biệt breaking vs non-breaking; ví dụ: enum thêm value mới — breaking với client nào, không breaking với client nào?**

- **Breaking** = client hiện tại không đọc/ghi/gọi đúng contract nữa (deserialize fail, validation fail, hoặc logic sai âm thầm).
- **Không breaking** = client cũ vẫn hoạt động đúng như trước, field mới chỉ là optional/unknown được bỏ qua.
- **Enum thêm value mới**:
  - **Breaking với client có switch exhaustive / strict-validate enum** (throw on unknown, schema `additionalProperties: false`, hoặc validation reject giá trị lạ).
  - **Không breaking với client lỏng**: ignore unknown enum value, treat như default/fallback, hoặc chỉ compare với giá trị mình biết.
  - → Classified là **questionable** (Bảng 3: `Yes*`) — phụ thuộc cách client xử lý giá trị lạ, không phụ thuộc server.

**2. Vì sao versioning trong URL sống sót qua CDN/proxy tốt hơn header tùy biến như `X-API-Version`?**

- URL là **phần bắt buộc của request-target** — proxy/CDN không strip path; mỗi version = 1 cache key tự nhiên, không cần `Vary`.
- `X-API-Version` là **custom header** — nhiều middleware/proxy/CDN default **strip header không quen** hoặc normalize; browser address bar cũng không set được → khó test.
- Cache poisoning: CDN cache 1 response cho cùng URL khi không có version trong URL → request khác nhận JSON sai (F4). URL versioning loại bỏ class lỗi này.

**3. Mô tả 4 phase của expand-contract và vai trò của từng phase.**

1. **Expand**: schema/code nhận **cả 2 format** input (thêm cột/field mới, adapter dual-read). Mục tiêu: không break client cũ, chưa migrate data.
2. **Dual-write / Migrate**: ghi **cả 2 format** + reconciliation job so sánh. Mục tiêu: data 2 phía đồng bộ, có bằng chứng “0 mismatches”.
3. **Switch read**: đọc từ **format mới** sau feature flag. Mục tiêu: chứng minh format mới đúng trên traffic thật, rollback được bằng flag.
4. **Contract**: xóa code/format **cũ** khi traffic ≈ 0% trên bản cũ. Mục tiêu: trả nợ N-version, đóng contract test v1.

**4. Header `Deprecation`, `Sunset`, `Link rel="successor-version"` — dùng để làm gì, khác nhau thế nào?**

- **`Deprecation: true`** (RFC 9745): **cảnh báo sớm** — version còn chạy 200 nhưng sẽ bị gỡ; client nên lên kế hoạch migrate.
- **`Sunset: <HTTP-date>`** (RFC 8594): **mốc thời gian chính xác** bắt đầu trả **410 Gone** cho version đó.
- **`Link: </api/v2/...>; rel="successor-version"`**: trỏ client sang **bản thay thế** để migrate, không phải chỉ nói “sắp chết”.

**5. Vì sao “1 domain service nhiều serializer” là bắt buộc thay vì copy code theo version?**

- Business logic **duy nhất** → bug fix / fee calculation / validation chỉ có **1 bản**; copy theo version = fix v1 quên v2 (hoặc ngược lại) = incident tiềm ẩn (F5).
- Cost: N serializer = O(N) presenter, nhưng **1 domain** = O(1) logic; copy code = O(N) logic + test matrix O(N × endpoint) trên **mỗi** logic path.
- Contract test v1 snapshot chỉ meaningful khi domain không đổi — serializer tách riêng giữ **byte-for-byte** v1 ổn định khi thêm v2.

### B. Phân tích tình huống (3)

**1. Client gửi `X-API-Version: 2` nhưng body theo schema v1. Chọn policy nào (reject 409 / header thắng / silent fix)? Vì sao?**

- **Khuyến nghị: reject 409 Conflict** (+ problem+json RFC 9457) — an toàn nhất: không đoán intent, không ghi data sai format, client tự sửa request.
- **Header thắng + log** chỉ chấp nhận được nếu header là “intent routing” tin cậy 100% và body parse được sang domain (dual-accept); rủi ro: client gửi sai schema nhưng server “cứ làm” → data sai âm thầm.
- **Silent fix** = tuyệt đối không: không policy = bug tiềm ẩn (PART 5–F3), phá contract test, khó audit.

**2. Sau sunset date, 2% traffic vẫn gọi v1 từ IP của partner ngân hàng. Hành động tiếp theo (kỹ thuật + giao tiếp)?**

- **Kỹ thuật**: KHÔNG tự nhiên cut 100% — giữ **grace window** ngắn (vd 7–14 ngày) với **410 đã bật** nhưng alert `requests_by_version{v=1}` per IP; bật **rate-limit/kill-switch** riêng cho partner đó nếu lạm dụng; verify partner có dùng `Link rel=successor-version` không; check whether họ pin SDK cũ (F8).
- **Giao tiếp**: account manager / email trực tiếp (không chỉ broadcast 90/30/7) — đưa deadline cuối + migration guide + contact hỗ trợ; escalate theo escalation path nếu partnerBank là critical.
- **Sau grace**: enforce 410 hoàn toàn; ghi exception process cho lần sau (telemetry trước sunset phải bắt đuôi < threshold).

**3. CDN trả JSON v1 cached cho request v2. Root cause là gì? 2 cách fix.**

- **Root cause**: cache key **không phân biệt version** — URL không chứa version, không có `Vary: X-API-Version` / `Vary: Accept`, hoặc CDN strip/normalize header tùy biến → 1 entry cache cho mọi client (F4 cache poisoning).
- **Fix 1**: đặt **version trong URL** (`/api/v1/...` vs `/api/v2/...`) → cache key tự nhiên, không phụ thuộc header.
- **Fix 2**: giữ header negotiation nhưng **bắt buộc `Vary: X-API-Version`** (hoặc `Vary: Accept` khi media-type) trên mọi response + purge cache khi switch version config.

### C. Thiết kế hệ thống (2)

**1. Versioning + deprecation cho Payment API đa tiền tệ, 47 client — timeline, telemetry, rollback, webhook.**

- **Chiến lược**: URI path versioning (`/api/v1`, `/api/v2`) cho public/partner (cache + proxy-safe); additive-first ở v1 (`currency` optional default VND) trước khi breaking v2.
- **Timeline 90 ngày** (M0→M6, xem PART 6.2): M0 classify + chọn strategy → M1 expand (nhận cả 2, telemetry dashboard) → M2 dual-write + email partner lần 1 → M3 70% traffic v2, warning header → M4 sunset header + liên hệ 3 partnerBank → M5 bật 410 + Link successor → M6 contract remove, đóng test v1.
- **Telemetry cần thu**: `requests_by_version`, `clients_by_last_seen` (per client_id/IP/UA), `migrate_status` (đã upgrade SDK?), dual-write lag/mismatch count, webhook delivery fail rate theo version.
- **Rollback plan**: feature flag `amountV2Enabled` per tenant — tắt flag < 1 phút; expand phase chưa ghi data format mới thì revert deploy an toàn; sau dual-write thì rollback bằng “đọc lại legacy” + reconciliation.
- **Webhook consideration**: payload **cũng là contract** — thêm `X-Webhook-Version: 2`, cho merchant config version nhận (Stripe style); sunset webhook chậm hơn REST 1 chu kỳ vì partner phải đổi consumer nội bộ.

**2. Date-based pinned version (marketplace nhiều merchant) — storage, code path, test strategy.**

- **Scheme**: mỗi merchant pin `Acme-2024-11-01` trong header `Stripe-Version`; server giữ **N snapshot theo date** (chỉ N version gần nhất sống, thường N=2–3).
- **Storage**: version metadata table (`merchant_id → pinned_version`, `version → schema_hash/code_path`); không copy toàn bộ DB — chỉ **DTO mapping + serializer + validation rules** theo date; data lưu 1 format canonical + transform khi serve theo pinned version.
- **Code path**: adapter-per-version đã có (PART 5 architecture) + **routing table O(1)** `{date → handler}`; domain service chung; contract test matrix = O(N snapshot × critical endpoint), không × toàn bộ merchant.
- **Test strategy**: contract test **per pinned version** (snapshot), không per merchant; “golden request/response” theo date; CI chạy N version gần nhất; merchant self-serve upgrade dashboard khi sẵn sàng (không surprise).

### D. Bài tổng hợp (1)

**So sánh versioning cho: internal admin API, mobile B2C API, public partner API — quyết định kiến trúc + metric chứng minh.**

| API | Chiến lược | Lý do | Metric chứng minh đúng |
|---|---|---|---|
| **Internal admin** | **Không versioning + additive-only** (AIP-181) hoặc header `X-API-Version` nội bộ | Client 100% kiểm soát được, release cùng nhịp, chi phí N-version không đáng | % breaking change được review chặn trước merge; incident do contract = 0; lead time deploy không tăng vì “giữ v1” |
| **Mobile B2C** | **URL versioning** (`/v1`, `/v2`) + additive-first; app store lag 3–7 ngày | Client phân phối qua store — không đồng bộ deploy; cache CDN theo URL; cần telemetry % client đã migrate | % crash checkout do contract change; % client theo version (mobile_active_by_version); time-to-100%-migrated sau sunset |
| **Public partner** | **URL versioning** + deprecation lifecycle RFC 8594/9745 + telemetry + account manager | Partner ngoài không kiểm soát, chu kỳ release quý, webhook contract riêng | Partner migration completion rate trước sunset date; webhook fail rate theo version; chargeback/support ticket liên quan contract; % traffic v1 sau sunset → phải ≈ 0 trước khi 410 |

**Quyết định**: cùng 1 công ty → **3 policy khác nhau**, chuẩn hóa bằng 1 RFC nội bộ về versioning (không mỗi team tự chọn). Additive-first giảm nợ gốc; version là biện pháp cuối cùng cho breaking change.

---

## 2. Lab PART 10 — Gợi ý / Đáp án chi tiết + Rubric

### Lab 1 (TypeScript) — Multi-version Payment Router

**Ước lượng thời gian: 45–60 phút** (nếu đã chạy Code A trước: 30–40 phút)

**Mục tiêu**: `/api/v1` + `/api/v2` payments, 1 domain service, rate-limit per version, `Deprecation` header cho v1.

**Gợi ý từng task:**

1. **Negotiation middleware** (`resolveVersion`):
   - Đọc `X-API-Version` → `"1" | "2"`; fallback `Accept: application/vnd.acme.payment.vN+json`.
   - Thiếu version → `400` + `application/problem+json` (RFC 9457) — **không** âm thầm đoán.
   - Invalid (`X-API-Version: 9`) → `404` (hoặc `400` theo convention bạn chọn — test case yêu cầu 404).
   - Set `res.locals.version`, pass `next()`.

2. **Serializer v1/v2** (cùng domain `Payment {id, amountMinor, currency, createdAt}`):
   - `serializeV1`: `{ id, amount: amountMinor, created_at }` — **byte-for-byte** như contract cũ.
   - `serializeV2`: `{ id, amount: { value: (amountMinor/100).toFixed(2), currency }, created_at }`.

3. **Deprecation middleware** cho v1:
   - `Deprecation: true`, `Sunset: <HTTP-date>`, `Link: </api/v2...>; rel="successor-version"`.

4. **Rate-limit per version**: map `{v1: 100/min, v2: 300/min}` — middleware đếm theo version (in-memory Map hoặc express-rate-limit với keyGenerator).

5. **Snapshot test**: `Object.freeze` template; assert `deepEqual` rest của response v1; import serializer **không** start server (guard `process.argv`).

**Test cases (bắt buộc pass):**
- v1 → 200 snapshot `{id, amount:150000}` (+ `created_at` ISO).
- v2 → 200 có `amount.currency`.
- Missing version → 400 + content-type `problem+json`.
- Invalid version → 404.
- v1 response có header `Deprecation: true`.

**Extension**: media-type negotiation fallback — `Accept: application/vnd.acme.payment.v2+json` → version 2.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | 100% test pass; curl 2 version đúng output; 400 problem+json; 404 invalid; Deprecation header trên v1; rate-limit map hoạt động |
| **Performance** | 2/6 | Dispatch O(1) theo version (map lookup, không linear scan middleware stack nặng); không ghi file/log đồng bộ blocking per request |
| **Code quality** | 2/6 | **1 domain service** duy nhất (không copy business logic); serializer tách riêng; negotiation 1 middleware; snapshot test dùng freeze; không hardcode version trong route handler lặp N lần |

**Tổng đạt**: ≥ 8/10. **Pass functional bắt buộc** — thiếu 1 test fail = chưa đạt lab.

---

### Lab 2 (Java 17) — Expand-Contract Migration đổi kiểu amount

**Ước lượng thời gian: 90–120 phút** (Spring Boot + JDBC + reconciliation)

**Mục tiêu**: migrate `amount: long` → `amount: {value, currency}` không downtime, dual-write, rollback bằng flag.

**Gợi ý từng task:**

1. **`V1InputAdapter`**: parse `{amount: 150000}` → `PaymentCommand(150000, "VND")` (default VND).
2. **`V2InputAdapter`**: parse `{amount:{value,currency}}` → `PaymentCommand(round(value*100), currency)`.
3. **Dual-write trong `PaymentService.charge`**:
   ```java
   repo.insertLegacy(cmd.amountMinor());
   if (flags.amountV2Enabled()) {
       repo.insertModern(cmd.amountMinor(), cmd.currency());
       // log dual-write + metrics payment_dualwrite_lag
   }
   ```
4. **`ReconciliationJob`**: `countMismatches()` so sánh bản legacy vs JSONB (1000 rows test); in `"0 mismatches"`; alert nếu `> 0`.
5. **Mixed input** (gửi cả 2 field amount number + object) → **409 Conflict**.
6. **Contract test 2 version**: snapshot v1 không đổi khi thêm v2.
7. **DeprecationFilter** + **410 sau Sunset date** (inject clock cho test).

**Test cases (bắt buộc):**

| Case | Input | Expected |
|---|---|---|
| input v1 | `{amount: 150000}` | 201, ghi cả 2 format (khi flag bật) |
| input v2 | `{amount:{value:"1500.00",currency:"USD"}}` | 201, ghi cả 2 format |
| mixed | cả 2 field amount | **409 conflict** |
| rollback | flag tắt | chỉ ghi v1 format |

**Expected behavior**: log dual-write; reconciliation in `"0 mismatches"` sau 1000 request test; không request nào fail trong migration; rollback < 1 phút (tắt flag).

**Extension**: metric `payment_dualwrite_lag` (offset giữa 2 bản ghi).

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | 4 test case đúng; dual-write khi flag bật; 409 mixed; rollback flag tắt chỉ ghi legacy; reconciliation `"0 mismatches"` sau 1000 req; contract test 2 version xanh |
| **Performance** | 2/6 | Dual-write trong cùng transaction/consistency boundary hoặc outbox (không dual-write phân tán 2 DB không đồng bộ); reconciliation job không full-scan blocking request path (async @Scheduled); 1000 req test không timeout |
| **Code quality** | 2/6 | **1 domain** `PaymentCommand` + mapper per version; feature flag per tenant; không copy business logic theo version; reconciliation có alert > 0; code đọc được (TODO đã thay bằng implementation có nghĩa) |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc** — reconciliation phải về 0 mismatches, không chỉ “có code dual-write”.

---

### Lab 3 (TypeScript) — Sunset Dashboard & Enforcement

**Ước lượng thời gian: 40–55 phút**

**Mục tiêu**: biến telemetry version thành quyết định deprecation — dashboard + enforcement 410 theo config date.

**Gợi ý từng task:**

1. **Middleware log** `requests_by_version` vào `Map<string, number>` (đã có skeleton — hoàn thiện key: version header hoặc `"unknown"`).
2. **`GET /admin/version-stats`** → JSON `{v1: n, v2: m, unknown: k}`.
3. **Enforcement middleware**:
   - Trước sunset: `200` + `Deprecation: true` + `Sunset: <date>` + `Link rel="successor-version"`.
   - Sau sunset + version v1: **`410 Gone`** + `Link: </api/v2...>; rel="successor-version"` (RFC 8594).
4. **Inject `now()`**: thay `Date.now()` / `new Date()` bằng function parameter hoặc DI — test override clock mô phỏng timeline 90 ngày (trước/sau sunset trong cùng test suite).
5. **Script deprecation notice**: in danh sách `client IP / user-agent` còn gọi v1 (cần track per-client, không chỉ count theo version).
6. **Extension**: xuất CSV `client_id, last_seen, request_count`.

**Test cases:**
- Trước sunset → 200 + `Deprecation` header.
- Sau sunset → 410 + `Link: rel="successor-version"`.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | Stats endpoint trả đúng; trước sunset 200+headers; sau sunset 410+Link; script notice in được danh sách client; override clock hoạt động (test trước/sau cùng suite) |
| **Performance** | 2/6 | Stats là O(1) increment per request (Map); enforcement check date O(1), không I/O block; notice script có thể chạy offline trên snapshot stats |
| **Code quality** | 2/6 | Clock injectable (không hardcode `Date.now()` trong logic test); sunset date config 1 chỗ; headers đúng RFC 8594/9745; tách middleware log vs enforcement |

**Tổng đạt**: ≥ 8/10. **Acceptance bắt buộc**: mô phỏng **full timeline 90 ngày bằng override clock**.

---

## 3. Bảng tổng hợp thời gian lab

| Lab | Stack | Ước lượng | Phụ thuộc |
|---|---|---|---|
| Lab 1 — Multi-version Payment Router | TypeScript / Express | **45–60 phút** | Đã chạy Code A → 30–40 phút |
| Lab 2 — Expand-Contract amount | Java 17 / Spring Boot + JDBC | **90–120 phút** | Cần sẵn sàng DB (H2/Postgres) + feature flag |
| Lab 3 — Sunset Dashboard | TypeScript / Express | **40–55 phút** | Nhẹ nhất, làm sau Lab 1 |
| **Tổng 3 lab** | | **~3–4.5 giờ** | Lesson ước tính 120–150 phút **chưa gồm full lab** — làm 1 lab nền + đọc 2 lab còn lại nếu short on time |

**Khuyến nghị thứ tự**: Lab 1 (nền, 1 giờ) → đọc rubric Lab 2–3 → Lab 3 (deprecation tooling, nhanh) → Lab 2 (production-like, lâu nhất).

---

## 4. Đáp án nhanh — Self-check (PART 13–14)

### PART 13 — Flashcards (8 câu)

| # | Câu hỏi | Đáp án nhanh |
|---|---|---|
| Q1 | Breaking change là gì? | Thay đổi khiến client hiện tại không đọc/ghi/gọi đúng. 3 ví dụ: đổi kiểu `int`→`object`; optional→required; đổi semantics enum (exhaustive switch throw). |
| Q2 | 4 phase expand-contract? | Expand (nhận cả 2) → Dual-write/migrate + reconciliation → Switch read (flag) → Contract (xóa cũ khi traffic ≈ 0%). |
| Q3 | `Sunset` khác `Deprecation`? | `Deprecation: true` = cảnh báo sớm (vẫn 200); `Sunset: <HTTP-date>` = mốc chính xác bắt đầu 410. RFC 8594. |
| Q4 | Media-type versioning tooling kém? | Mọi tool/docs/curl phải nhớ vendor type; browser address bar không test được (`Accept: text/html` mặc định); proxy/CDN normalize `Accept`. |
| Q5 | Khi nào additive field vẫn breaking? | (1) trùng tên khác semantics; (2) client strict-validate reject field lạ (`additionalProperties:false`); (3) exhaustive switch throw enum mới; (4) cache schema cũ reject unknown. |
| Q6 | Vai trò contract/consumer-driven testing? | Pact/Schemathesis bắt **silent breakage** trước production — thay vì chờ chargeback tăng. |
| Q7 | Date-based pinned (Stripe) trade-off? | Không surprise cho client (merchant tự nâng) **đổi lấy** chi phí giữ N snapshot: code path + test matrix + docs theo ngày — **cao nhất**. |
| Q8 | Đo “đến lúc cắt version”? | Metric traffic % theo version + % client đã migrate; ngưỡng “<0.1% traffic 7 ngày liên tục” → escalate liên hệ trực tiếp, không tự nhiên cắt. |

### PART 14 — Checklist tự đánh giá (5 mục)

| # | Checklist | Cách tự kiểm nhanh |
|---|---|---|
| 1 | Phân loại 10/10 Bảng 3 breaking/không | Bảng 3 có 12 hàng — tập trung 2 case **questionable**: enum thêm value (`Yes*`), đổi default param (`Yes*`). Đúng cả 2 = pass. |
| 2 | Lab 1 & 2 end-to-end | Lab 1: curl 2 version đúng output; Lab 2: reconciliation `0 mismatches` sau 1000 req. |
| 3 | Timeline sunset 90 ngày (M0→M6) | Vẽ được: M0 classify → M1 expand+telemetry → M2 dual-write+email90 → M3 70% v2+warning → M4 sunset header+partnerBank → M5 410 → M6 contract remove. |
| 4 | 11 câu assessment không tra cứu | 5 hiểu biết + 3 tình huống + 2 thiết kế + 1 tổng hợp — xem §1 trên. |
| 5 | 2 lý do chọn/không chọn date-based | **Chọn**: nhiều merchant, chu kỳ release khác nhau, không surprise. **Không chọn**: chi phí N snapshot/test matrix cao nhất; team kiểm soát 100% clients → additive-only đủ. |

### Quick-ref — Bảng 3 Breaking checklist (12 hàng)

| Thay đổi | Breaking? |
|---|---|
| Thêm field optional vào response | **No** |
| Thêm field required vào request | **Yes** |
| Đổi kiểu field (`int`→`object`) | **Yes** |
| Đổi tên field | **Yes** |
| Thêm value enum (client exhaustive) | **Yes*** questionable |
| Xóa field / endpoint | **Yes** |
| Đổi status success (200→201) | **Yes** |
| Đổi semantics cùng tên (đồng→USD) | **Yes** |
| Thêm endpoint mới | **No** |
| Thêm optional query param filter | **No** |
| Đổi default value param | **Yes*** questionable |
| Nới lỏng validation | **No** |

---

*File answer key này chỉ phục vụ đối chiếu sau khi tự làm — KHÔNG dán đáp án vào bài trước khi thử.*
