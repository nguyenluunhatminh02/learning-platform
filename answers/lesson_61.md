# Answer Key – Lesson 61: Testing Strategies — Unit/Integration/E2E/Contract, Playwright, Pact

**Stage 06 | Module: Testing | Lesson 61**
**Nguồn:** `lessons/stage-06/lesson_61.html`
**Ngày tạo:** 2026-12-22 (ghi đè file cũ — file trước tạo khi HTML chưa có, sai nội dung)
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + PART 10 (labs) + câu tự kiểm
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (10 câu)

### A. Câu trắc nghiệm (5 câu, chọn 1)

#### Câu 1: Test nào mô phỏng đúng ranh giới "OrderRepo nói chuyện với PostgreSQL thật"?

**Đáp án: B. Integration test với Testcontainers chạy PostgreSQL thật**

**Giải thích:**
- Đúng boundary "1 biên với infra thật": OrderRepo (code bạn sở hữu) × PostgreSQL (infra thật — SQL constraint, serialization, timezone, migration Flyway).
- A sai: mock DataSource chỉ mô phỏng lời gọi JDBC — không chạy SQL thật, không bắt được `DuplicateKeyException`, migration lỗi, hay behavior lệch `ON CONFLICT`/JSONB (PART 5.3: H2/embedded ≠ PostgreSQL).
- C sai: Pact kiểm tra schema/behavior giữa 2 service qua HTTP, không chạm DB.
- D sai: E2E qua UI bắt journey tích hợp, không phải biên DB riêng lẻ — chậm và không nhắm đúng tầng.

---

#### Câu 2: Trong Pact, `given('user 42 exists')` dùng để gì?

**Đáp án: A. Set fixture dữ liệu cho provider verification**

**Giải thích:**
- `given(...)` (state) nói với provider: trước khi verify interaction này, phải dựng đúng fixture "user 42 exists" (PART 3 Code 3, PART 5.4).
- Framework nạp pact file, gọi endpoint THẬT của provider, set fixture theo state, rồi so khớp response.
- B sai: mock server của consumer do `Pact.setup()` tạo ra, không phải `given`.
- C sai: version contract do publish/Broker quản lý.
- D sai: retry là config CI/Playwright, không liên quan states.

---

#### Câu 3: Playwright locator nào bền nhất theo thời gian khi designer đổi CSS?

**Đáp án: C. `page.getByRole('button', { name: 'Checkout' })`**

**Giải thích:**
- Locator hierarchy trong bài (PART 5.5): `getByRole` > `getByLabel` > `getByTestId` > CSS/XPath — accessibility tree ổn định hơn DOM structure.
- A sai: CSS id đổi khi designer đổi (đặc biệt class/id kiểu `-v2`).
- B sai: XPath theo cấu trúc `nth-child` — đổi layout là vỡ.
- D sai: click theo toạ độ tuyệt đối — đổi kích thước màn hình/giao diện là sai hoàn toàn.

---

#### Câu 4: Unit test fail với mock internal collaboration thường là dấu hiệu của?

**Đáp án: B. Test brittle — test đang ghi lại cách code được triển khai chứ không phải hành vi quan sát được**

**Giải thích:**
- Quy tắc PART 5.2: mock ở biên, real ở lõi. Mock internal collaboration → test assert chuỗi lời gọi nội bộ (`verify(service).doSomething()`) → refactor (đổi cách viết, không đổi hành vi) làm test fail → brittle.
- A sai: nếu refactor đúng hành vi mà test fail thì lỗi ở test, không phải bug production.
- C sai: coverage cao/thấp không giải thích được việc fail do mock.
- D sai: Docker chỉ liên quan integration/Testcontainers, không phải unit test.

---

#### Câu 5: Khi nào contract test KHÔNG thể thay E2E?

**Đáp án: A. Khi cần kiểm tra multi-step journey qua UI với DB chung và timing thật**

**Giải thích:**
- PART 5.4: Pact thay được E2E khi 2 service giao tiếp qua HTTP/JSON (bắt field đổi, chạy giây). KHÔNG thay được khi flow nhiều bước qua UI + DB chung + timing thật — vẫn cần vài E2E mỏng (3–10 journey).
- B, C, D chính là các tình huống Pact THỂ làm tốt (JSON qua HTTP, nhiều states, có Broker).

---

### B. Câu ngắn (3 câu — trả lời 3–5 câu)

#### Câu 6: Phân biệt stub, mock, fake, spy bằng 1 ví dụ code trong bài

**Đáp án:**

1. **Stub** — trả dữ liệu tĩnh, không kiểm tra interaction. Ví dụ: stub `Clock` luôn trả `2026-01-01` để test "hết hạn sau 30 ngày" không phụ thuộc system clock (PART 8 #7).
2. **Mock** — kỳ vọng hành vi, verify được. Ví dụ: `verify(orderRepo).save(order)` — assert "có gọi save không", dùng ở biên DB/network.
3. **Fake** — bản thật nhanh, hoạt động nhưng đơn giản hoá. Ví dụ: `InMemoryOrderRepo` thay `OrderRepo` PostgreSQL — cùng interface, chạy ms, nhưng KHÔNG bắt SQL constraint (phân biệt với Testcontainers trong Lab 1).
4. **Spy** — ghi lại lời gọi để assert sau. Ví dụ: spy wrapper quanh `TaxTable` ghi lại `rateFor("VND")` rồi assert giá trị được hỏi đúng lúc tính tiền.

**Quy tắc chốt (PART 5.2):** mock/fake/stub **ở biên** (clock, network, repo ngoài phạm vi); **real** ở lõi logic — ví dụ `TaxTable` trong bài được truyền thật vì cùng module, cùng logic tính tiền.

---

#### Câu 7: Vì sao "100% line coverage" không đủ để tin vào test suite? Đưa 1 metric thay thế.

**Đáp án:**

1. **Coverage là proxy, không phải bằng chứng:** 100% line coverage chỉ nghĩa là mọi dòng *được chạy qua*, không nghĩa là có *assertion* đúng. Test `assertNotNull(service.process(x))` chạm mọi dòng nhưng không kiểm tra giá trị — sửa `>` thành `>=`, đổi `userId` → `user_id`… test vẫn xanh (PART 4 #3, PART 8 #3).
2. **"Đo ngược" bằng coverage là anti-pattern:** dev viết test cho KPI → test là bản mô phỏng của code, không phải đặc tả hành vi (PART 3 Code 5 giải thích).
3. **Metric thay thế chính: mutation score** (PIT/Stryker) — sửa code (mutant) mà test vẫn xanh = test yếu; target **≥60% ở module critical** (PART 5.6, PART 11 Tuần 3: 41% → 63%).
4. **Metric bổ sung:** flaky rate (target <1%), pass rate, p50/p95 duration, bug escape rate — đo tín hiệu thật chứ không đo "test chạy qua đâu".

---

#### Câu 8: Mô tả luồng can-i-deploy trong Pact Broker: ai publish gì, gate nằm ở đâu?

**Đáp án:**

1. **Consumer publish:** chạy test → sinh pact file (JSON) → PUT lên Broker (`/pacts/provider/{p}/consumer/{c}/latest`), kèm version/tag (ví dụ `main`) — PART 3 Code 3 bước 2.
2. **Provider publish:** chạy verification với states trên code thật → Broker lưu kết quả (green/red) cho từng cặp provider-version × consumer-version.
3. **Gate:** `npx pact-broker can-i-deploy --pacticipant user-api ...` chạy **trước khi deploy provider**. Broker trả lời: phiên bản provider định deploy đã được verify với MỌI phiên bản pact mà consumers hiện dùng chưa?
   - **OK** → deploy.
   - **FAIL** → chặn deploy (còn interaction chưa verify, hoặc breaking change chưa có consumer compatible).
4. **Vị trí trong CI (Diagram 4):** sau unit/contract/integration, trước khi merge/deploy — breaking change (`userId` → `user_id`) bị chặn TRƯỚC khi lên production, không phải bắt client thật vỡ (Problem First).

---

### C. Câu mở (2 câu — phân tích)

#### Câu 9: Service CI 40 phút, flaky 15%, 85% E2E — plan 4 tuần giảm flaky <2% và CI <10 phút

**Đáp án mẫu (theo mẫu Staff Engineer Perspective, PART 11):**

**Bước 0 — Đo trước khi sửa (tuần 0, song song):** phân tích flaky logs + wall time từng lớp test (như PART 3 Code 5). Giả định phân bổ (cần đo lại): ~70% thời gian từ E2E, 20% integration share DB, 10% unit/other.

**Tuần 1 — Cô lập nguồn flaky:**
- Thay mọi `waitForTimeout` bằng locator auto-wait + `expect().toBeVisible()`; bật `trace: 'retain-on-failure'`, `retries: 2`.
- Ephemeral env per-PR (mỗi PR một DB sạch, seeded idempotent) thay staging dùng chung — PART 8 #5.
- Integration: schema-per-test / container riêng mỗi class thay share 1 DB — PART 8 chung với #4.
- **Metric chứng minh:** flaky 15% → **~7–8%** (mục tiêu sơ bộ giảm ≥50%); flaky logs cho thấy % flaky từ sleep/race đã về ~0.

**Tuần 2 — Thay E2E tích hợp bằng Pact:**
- Xác định cặp service giao tiếp qua REST trong các E2E; viết consumer contract + provider verification; publish Broker.
- **Xoá** các E2E chỉ kiểm field/endpoint (giây thay vì phút).
- **Metric:** CI 40 → **~20–22 phút**; số E2E giảm mạnh, contract interactions × giây.

**Tuần 3 — Pyramid đúng chỗ:**
- Bù unit test cho logic lõi (boundary0/1/n); đổi mock internal → real collaborator ở lõi (PART 5.2).
- Đổi mock tự sinh theo code → pact từ consumer thật (chống mock drift, PART 8 #2).
- **Metric:** mutation score (PIT) module critical **≥60%**; unit suite <5s; flaky tiếp tục giảm (unit cô lập gần như 0 flaky).

**Tuần 4 — Gates + chính sách:**
- PR gate: unit + contract (<6 phút); integration trên PR (<10 phút); E2E nightly với 3–10 journey mỏng.
- Báo cáo flaky tự động; flaky >2% 2 ngày liên tiếp → **quarantine + owner 48h fix-or-delete**.
- **Metric chứng minh cuối:** CI PR **<10 phút**, flaky **<2%** (target cuối <1%), 0 bug production lọt do schema đổi tên.

**Rủi ro & giảm thiểu:** xoá E2E quá đà → giữ 3–10 critical journey; Pact chưa phủ hết cặp → giữ smoke E2E nightly; team chưa quen → pairing tuần 2.

---

#### Câu 10: Đổi `GET /orders` trả `{items:[...]}` → `{orders:[...]}` với 5 consumers — kế hoạch migration an toàn

**Đáp án mẫu:**

**Bước 1 — Khai thác contract hiện tại (Tuần 0):**
- Pact Broker (hoặc OpenAPI nếu chưa có) liệt kê 5 consumers đang dùng field nào, method/path/status nào — "đúng" của provider = consumers thực sự dùng (PART 4 #6).

**Bước 2 — Non-breaking phase — song song 2 field (tuần 1):**
- Provider trả `{items: [...], orders: [...]}` (orders là alias cùng data). Không đổi schema cũ → không breaking.
- **Test bắt lỗi:** provider verification hiện hữu (pact cũ) vẫn xanh — chứng minh backward compatible; unit test serialize.

**Bước 3 — Consumer-driven migration (tuần 2–3):**
- Từng consumer cập nhật contract sang đọc `orders`, publish pact mới (major version nếu breaking).
- Provider verify pact mới với states cho cả 2 field.
- **Test bắt lỗi mỗi consumer:** consumer test mới + provider verification — consumer nào chưa migrate thì pact cũ của consumer đó vẫn phải xanh (Broker matrix).

**Bước 4 — Gate can-i-deploy (liên tục):**
- Trước mỗi lần deploy provider gỡ bỏ `items`: `can-i-deploy` phải trả về "mọi consumer còn active đều compatible với version KHÔNG còn `items`".
- **Test bắt lỗi:** can-i-deploy FAIL khi còn consumer dùng `items` → chặn deploy (đúng tinh thần PART 12 C8).

**Bước 5 — Gỡ hỗ trợ cũ (tuần 4+, khi matrix xanh toàn bộ):**
- Xoá `items` khỏi response; bump major version.
- **Test bắt lỗi:** provider verification với pact đã migrate FAIL nếu còn ai expect `items`; contract test bắt "field mất"; E2E mỏng cho critical journey checkout/orders xác nhận UI dùng `orders`.
- Giữ cửa sổ deprecated ≥1 sprint (PART 7 pattern "giữ v1 sau khi ra v2"); nếu 1 consumer chậm → giữ alias thêm, không phá.

**Test chọn ở mỗi bước:**

| Bước | Test chính bắt lỗi |
|------|-------------------|
| Thêm `orders` song song | Unit serialize + pact cũ vẫn xanh (chứng minh non-breaking) |
| Consumer migrate | Consumer pact mới + provider verification theo state |
| Gỡ `items` | can-i-deploy gate (chặn trước deploy) + verification fail khi còn pact cũ active |
| Sau deploy | E2E mỏng critical journey + monitor error rate (canary nếu có) |

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 61.1 — Unit + Integration cho 1 Order Service (40–50 phút)

**Mục tiêu:** ≥6 unit test parameterized boundary (qty 0/1/10/11) + ≥3 integration test Testcontainers + Flyway; chứng minh test có tín hiệu thật.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:** Java 17 + JUnit 5 + AssertJ + Testcontainers (`postgres:16`) + Flyway. Task Gradle riêng `test` và `integrationTest` (cần Docker).

**Bước 2 — Unit test (≥6, theo Code 1):**
```java
@Test
void appliesBulkDiscount_above10Items() {
    PricingService svc = new PricingService(new TaxTable(List.of(new TaxRate("VND", 0.08))));
    Order order = orderWithItems(12, Money.of(100_000, "VND"));
    Money total = svc.total(order);
    // 12*100_000 = 1_200_000 → -10% bulk → 1_080_000 → +8% VAT → 1_166_400
    assertThat(total).isEqualTo(Money.of(1_166_400, "VND"));
}

@ParameterizedTest
@CsvSource({ "0, 0", "1, 108000", "10, 1080000", "11, 1069200" })
void boundaryQuantity(int qty, long expectedVnd) { ... }
```
- Lưu ý tính đúng ranh giới `> 10`: qty=11 → `11*100_000*0.9 = 990_000` (chưa VAT) — nếu bài yêu cầu VAT: `990_000*1.08 = 1_069_200`. **Sinh viên phải tự chốt convention tính tiền của service mình và assert khớp** — điểm là nhắm đúng boundary 0/1/10/11.
- `TaxTable` truyền **thật** (không mock) — lõi logic cùng module.

**Bước 3 — Integration test (≥3, theo Code 2):**
```java
@Testcontainers
class OrderRepoIT {
    @Container static PostgreSQLContainer<?> PG = new PostgreSQLContainer<>("postgres:16");

    @Test void persistsAndReloadsOrder() { /* migrate Flyway → save → findById */ }

    @Test void uniqueConstraint_rejectsDuplicateId() {
        // save o-2 lần 2 → DuplicateKeyException
    }

    @Test void migrationV1_createsOrderTable() { /* assert bảng/column sau migrate — ghi rõ "biên: schema */ }
}
```
- Mỗi integration test ghi chú "biên nào": SQL constraint / serialization / timezone / schema migration.

**Bước 4 — Chứng minh test có tín hiệu (acceptance #2):** đổi 1 assertion (ví dụ expected `1_166_400` → `999_999`), chạy `./gradlew test --rerun-tasks` → **FAIL**, restore → PASS.

**Bước 5 — Chạy:** `./gradlew test integrationTest --rerun-tasks --console=plain`

**Kết quả mong đợi:**
```
Unit suite:  PASSED (≥6 test), <5s
Integration: PASSED (≥3 test), <60s (~8s start container)
```

**Acceptance criteria:**
- [x] Mọi test pass với `--rerun-tasks` (không cache)
- [x] ≥6 unit (parameterized boundary 0/1/10/11) + ≥3 integration Testcontainers
- [x] Đã break 1 assertion → fail → restore
- [x] Mỗi integration test ghi rõ biên kiểm
- [x] Unit <5s, integration <60s

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 45% | Unit pass (15%), integration pass với DB thật (15%), chứng minh break-assertion-fail-restore (15%) |
| **Performance** | 20% | Unit suite <5s (10%), integration <60s (10%) |
| **Code quality** | 35% | Boundary 0/1/10/11 đúng luật discount (10%), TaxTable real / mock đúng biên (10%), mỗi IT ghi rõ biên + test name mô tả hành vi (15%) |

---

### Lab 61.2 — Pact contract cho 2 service (40–50 phút)

**Mục tiêu:** Consumer ≥3 interactions, publish Broker, provider ≥2 states, can-i-deploy; chứng minh breaking change bị chặn trước deploy.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Broker:** `docker run -d -p 9292:8080 --name pact-broker pactfoundation/pact-broker` (hoặc compose với Postgres).

**Bước 2 — Consumer `web-frontend` (≥3 interactions, theo Code 3):**
```js
// 1. GET /users/42 → 200 { id, name, roles }
// 2. GET /users/999 → 404 { error: 'not_found' }
// 3. POST /orders → 201 (error 422 optional)
test('gets user by id', async () => {
  await provider.addInteraction({
    state: 'user 42 exists',
    uponReceiving: 'a request for user 42',
    withRequest: { method: 'GET', path: '/users/42' },
    willRespondWith: { status: 200, body: { id: 42, name: 'Minh', roles: ['admin'] } },
  });
  const res = await fetch('http://127.0.0.1:1234/users/42');
  expect(res.status).toBe(200);
});
```
```bash
npx jest --runTestsByPath user.pact.test.js   # sinh pacts/web-frontend-user-api.json
```

**Bước 3 — Publish lên Broker:**
```bash
curl -X PUT http://localhost:9292/pacts/provider/user-api/consumer/web-frontend/latest \
  -H 'Content-Type: application/json' -d @pacts/web-frontend-user-api.json
```

**Bước 4 — Provider verification ≥2 states:**
```java
@Provider("user-api") @PactFolder("pacts")
// hoặc pact broker + @State("user 42 exists"), @State("user 999 does not exist")
class UserApiPactVerificationTest { ... }
./gradlew pactVerify
```
**Kết quả mong đợi:** `Pact: Interaction verified`

**Bước 5 — can-i-deploy:**
```bash
npx pact-broker can-i-deploy --pacticipant user-api --broker-base-url http://localhost:9292
# → deployment is allowed
```

**Bước 6 — Breaking change drill (acceptance chính):**
- Đổi provider: field `userId` → `user_id` (hoặc đổi response body contract).
- Chạy lại verification → **FAIL** (provider không còn khớp pact).
- `can-i-deploy` → **chặn deploy**.
- Khôi phục → pass lại.

**Acceptance criteria:**
- [x] Broker hiển thị contract (matrices tab) xanh
- [x] ≥3 interactions consumer, ≥2 states provider, verification pass
- [x] Breaking change → verification FAIL + can-i-deploy chặn
- [x] Khôi phục → pass lại
- [x] Viết đoạn giải thích: bug này unit/E2E không bắt (xem mẫu dưới)

**Mẫu giải thích (acceptance #4):** *Bug tích hợp schema giữa 2 service độc lập: unit test của từng service chỉ kiểm logic nội bộ (provider vẫn "đúng" theo suy nghĩ của nó, consumer mock tự sinh theo code mới) — không thấy field mismatch; E2E chậm và không phủ mọi cặp service trong microservices. Contract test chạy giây, bắt `userId`→`user_id` trước khi deploy.*

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | ≥3 interactions + ≥2 states verified (20%), Broker xanh (10%), breaking change bị can-i-deploy chặn rồi restore pass (20%) |
| **Performance** | 15% | Verification + can-i-deploy chạy được, thời gian từng bước đo được (giây, không phút) |
| **Code quality** | 35% | States map đúng fixture (10%), pact file publish đúng participant/version (10%), giải thích bug class đúng (15%) |

---

### Lab 61.3 — Playwright E2E mỏng (40–50 phút)

**Mục tiêu:** ≥2 journey bằng `getByRole`/`getByTestId`, pass ổn định 3 lần, trace on failure, <60s.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Setup:** `npm init playwright@latest` (hoặc cài `@playwright/test`), app mẫu tĩnh/local.

**Bước 2 — Config (theo Code 4):**
```ts
export default defineConfig({
  retries: 2,
  workers: 4,
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
});
```

**Bước 3 — ≥2 journey:**
```ts
test('login → dashboard', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email' }).fill('minh@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('secret123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
});

test('add to cart', async ({ page }) => {
  // ... login ...
  await page.getByTestId('add-to-cart').click();
  await expect(page.getByText('1 item in cart')).toBeVisible();
});
```
- **Tuyệt đối không** `page.waitForTimeout(...)`; **không** XPath tĩnh.

**Bước 4 — Trace drill:** chủ động fail 1 lần (assert sai) → chạy → mở:
```bash
npx playwright test --project=chromium
npx playwright show-trace test-results/<test>/trace.zip
```
Trích 1 screenshot từ trace viewer chỉ ra đúng bước fail; restore.

**Bước 5 — Stability:** chạy `npx playwright test` **3 lần liên tiếp** — cả 3 pass (0 flaky).

**Acceptance criteria:**
- [x] ≥2 journey, pass ổn định 3 lần
- [x] Locator `getByRole`/`getByTestId`, không XPath tĩnh, không sleep
- [x] trace.zip mở được, chỉ ra đúng bước fail
- [x] Tổng suite <60s

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 45% | ≥2 journey pass (15%), 3 lần chạy liên tiếp 0 flaky (15%), trace mở được và chỉ đúng fail step (15%) |
| **Performance** | 20% | Suite <60s (10%), không có `waitForTimeout`/`sleep` (10%) |
| **Code quality** | 35% | Locator hierarchy đúng theo bài (15%), `trace/screenshot: retain/only-on-failure` bật (10%), test name mô tả journey (10%) |

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** 5–6 giờ (theo PART 1)

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First):** 20 phút
- **PART 3 (Runnable Code First):** 45 phút
- **PART 4–5 (First Principles + Deep Technical):** 75–90 phút
- **PART 6–9 (Visual + Real-World + Failure + Trade-offs):** 50 phút
- **PART 10 (Labs):** 120–150 phút
- **PART 11–12 (Staff + Assessment):** 60 phút
- **PART 13–14 (Flashcards + Summary):** 20 phút

**Chi tiết Labs:**
- **Lab 61.1 (Unit + Integration Testcontainers):** 40–50 phút *(cần Docker; không có Docker thì viết unit + giải thích phần IT, −15 phút)*
- **Lab 61.2 (Pact 2 service):** 40–50 phút *(Broker bằng docker; không có Docker thì chạy mock provider local, −10 phút)*
- **Lab 61.3 (Playwright E2E mỏng):** 40–50 phút *(cần cài browser Playwright ~5 phút)*

**Recommendation:** Làm cả 3 lab (120–150 phút) để đạt completion criteria; nếu thiếu Docker thì ưu tiên Lab 61.3 + phần unit của Lab 61.1.

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Bài không có section "câu tự kiểm" riêng** — PART 12 (10 câu) + PART 13 flashcards + PART 14 completion checklist cover vai trò này.

**Flashcards (PART 13) — 8 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | 4 loại test và boundary từng loại? | Unit — 1 unit + mock (ms); Integration — 1 biên infra thật (giây); Contract — schema/behavior 2 service (giây); E2E — user journey toàn chuỗi (phút) |
| 2 | Stub vs Mock vs Fake vs Spy? | Stub: dữ liệu tĩnh; Mock: kỳ vọng hành vi, verify được; Fake: bản thật nhanh (InMemoryRepo); Spy: ghi lời gọi để assert sau |
| 3 | Vì sao `waitForTimeout` là anti-pattern? | Vừa chậm vừa không determinism → locator + auto-wait (`toBeVisible`), giữ `trace: retain-on-failure` |
| 4 | Pact bắt bug gì mà unit không bắt? | Đổi tên/đổi type field, đổi method/path/status giữa consumer và provider — bug tích hợp schema, không phải logic nội bộ |
| 5 | Test flaky có nên giữ "biết đâu bắt bug"? | Không — flaky giết niềm tin → engineer bỏ qua → bug thật lọt; quarantine + 48h fix-or-delete |
| 6 | Mock ở đâu, real ở đâu? | Mock ở biên (network, clock, DB ngoài phạm vi); real cho lõi logic/collaborator cùng module — tránh brittle |
| 7 | can-i-deploy chặn điều gì? | Chặn deploy provider khi còn interaction/version chưa verify hoặc consumer chưa compatible với breaking change mới |
| 8 | Mutation testing đo gì coverage không đo? | Đo test có bắt được thay đổi mã (mutant) — `assertNotNull` fail mutation dù coverage 100% |

**Completion Criteria (PART 14) — self-check:**
- [ ] Phân biệt được 4 loại test theo boundary + bug class bắt được (trả lời không nhìn tài liệu)
- [ ] Viết được ≥6 unit test parameterized + ≥3 integration test Testcontainers (Lab 1)
- [ ] Publish được Pact contract, chạy provider verification, chứng minh can-i-deploy chặn breaking change (Lab 2)
- [ ] Viết được ≥2 E2E Playwright dùng getByRole, pass ổn định 3 lần, mở trace viewer khi fail (Lab 3)
- [ ] Giải thích được bằng bảng trade-off: khi nào chọn contract thay E2E, khi nào không
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm)
- [ ] Nêu được 1 plan cải thiện CI (flaky + thời gian) kèm metric — theo mẫu Staff Engineer Perspective

**Benchmark tự chấm:** ≥8/10 câu PART 12 + ≥6/8 flashcard + Lab 61.1 (acceptance 1–4) & Lab 61.2 (breaking-change drill) & Lab 61.3 (3 lần 0 flaky) pass = hoàn thành bài.
