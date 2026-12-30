# Lesson 61 — Testing Strategies: Unit/Integration/E2E/Contract Testing, Playwright, Pact

> **Stage 6 · Module: Testing · Bài 61 · Thời gian ước tính: 5–6 giờ**
> **Bài trước:** ../stage-04/lesson_60.html (TCP/TLS/DNS Internals) · **Bài sau:** lesson_62.html (Data Engineering)
> **Ngôn ngữ:** Tiếng Việt · Java 17 + TypeScript/Node.js (code chạy được)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Phân biệt chính xác 4 loại test (Unit / Integration / E2E / Contract) theo ranh giới (boundary), tốc độ, chi phí sửa khi fail, và bug classes bắt được — kèm "Test Pyramid" và các biến thể của nó (honeycomb, trophy).
2. Viết unit test đúng triết lý: arrange-act-assert, test isolation, mock vs stub vs fake vs spy, tại sao mock quá mức làm test brittle (mock cho "what" chứ không phải "how").
3. Viết integration test: testcontainers / DB test thật, transaction rollback, sequential vs parallel, "integration test = unit test + môi trường thật ở 1 biên".
4. Viết E2E với Playwright: locator strategy (getByRole ưu tiên), auto-waiting, page object, network interception, trace/screenshot on retry, anti-pattern của E2E chậm/chập chờn.
5. Viết contract test với Pact: consumer-driven contract, provider verification, Pact Broker + can-i-deploy, tại sao contract test thay thế phần lớn E2E trong microservices.
6. Thiết kế chiến lược test cho một service cụ thể (chọn % phân bổ, chọn CI gate) và giải thích trade-off bằng bảng số liệu (tốc độ, flakiness, coverage).

**Prerequisites:**

- Bài 59 (gRPC), bài 60 (TCP/TLS/DNS) — đã hiểu service giao tiếp qua network.
- Đã viết ít nhất 1 unit test với JUnit 5 hoặc Jest/Vitest.
- Basic HTTP/JSON, biết chạy Docker ở mức `docker run`.

**Liên hệ bài trước:** Bài 60 kết luận "mỗi tầng có tín hiệu thất bại riêng" — bài này dùng đúng triết lý đó: mỗi loại test kiểm tra đúng 1 tầng/biên, không loại nào thay loại khác.

**Liên hệ bài sau:** Bài 62 (Data Engineering) sẽ dùng integration test cho pipeline (schema contract giữa producer/consumer data, E2E test cho DAG).

---

## PART 2 — Problem First

### Tình huống mở đầu

Team có **4,200 test, CI chạy 47 phút, 18% flaky**. Mỗi lần flaky, engineer restart CI, không ai tin test nữa. Release chậm, bug production vẫn lọt: một API đổi field `userId` → `user_id` mà integration/E2E đều xanh vì mock tự viết theo code mới — chỉ production clients thật vỡ.

Câu hỏi mở bài (blockquote socratic):

> **"Test xanh nghĩa là software đúng, hay nghĩa là test đã hết sức mô tả đúng phần bạn đã tưởng tượng?"**

Điểm mấu chốt: test không phải là "sự thật" — test là **đặc tả executable**. Đặc tả sai, hoặc đặc tả được viết bằng mock tự sinh ra theo code, thì test xanh vẫn sai. 4,200 test xanh nhưng 18% chập chờn nghĩa là gần 1/5 tín hiệu của team là nhiễu; khi nhiễu cao, con người bắt đầu bỏ qua — và bug thật lọt qua đúng chỗ đó.

### Bài này trang bị gì

Bảng "ma trận 4 loại test" — mỗi loại có boundary + tín hiệu fail riêng:

| Loại | Boundary kiểm | Tốc độ | Bug class bắt | Không bắt |
|---|---|---|---|---|
| Unit | 1 hàm/class, dependency mock | ms | logic, edge case | wiring, network, schema |
| Integration | 1 biên với infra thật (DB, HTTP, broker) | giây–phút | SQL, serialization, timeout config | UX, multi-service flow |
| Contract | Schema giữa 2 service (Pact) | giây | field đổi tên, type mismatch, endpoint mất | business logic nội bộ |
| E2E (Playwright) | User journey qua UI | phút | regressions tích hợp toàn hệ thống | mọi thứ ở tầng thấp |

Thông điệp: **đủ 4 loại, đúng tỉ lệ, đúng chỗ** — không phải "test càng nhiều càng tốt".

---

## PART 3 — Runnable Code First

### Code 1 — Unit test JUnit 5 (arrange-act-assert + parameterized)

```java
// PricingServiceTest.java — unit test thuần, không network, không DB
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import static org.assertj.core.api.Assertions.assertThat;

class PricingServiceTest {

    // Arrange-Act-Assert tường minh
    @Test
    void appliesBulkDiscount_above10Items() {
        // Arrange: real collaborator TaxTable — không mock vì nó là lõi tính toán
        PricingService svc = new PricingService(new TaxTable(List.of(new TaxRate("VND", 0.08))));
        Order order = orderWithItems(12, Money.of(100_000, "VND"));

        // Act
        Money total = svc.total(order);

        // Assert: 12 * 100_000 = 1_200_000; bulk discount 10% trên subtotal 1_200_000 -> 1_080_000;
        // sau đó +8% VAT -> 1_166_400. Expected ghi rõ theo từng bước.
        assertThat(total).isEqualTo(Money.of(1_166_400, "VND"));
    }

    // Boundary testing: 0, 1, 10, 11 — đúng các ranh giới của luật discount (>10)
    @ParameterizedTest
    @CsvSource({
        "0, 0",
        "1, 108000",        // 1*100000 * 1.08
        "10, 1080000",     // chưa được discount (10 không > 10)
        "11, 1069200"      // discount 10% bắt đầu tại đây: 11*100000*0.9*1.08 = 1_069_200
    })
    void boundaryQuantity(int qty, long expectedVnd) {
        PricingService svc = new PricingService(new TaxTable(List.of(new TaxRate("VND", 0.08))));
        Order order = orderWithItems(qty, Money.of(100_000, "VND"));
        assertThat(svc.total(order).amountIn("VND")).isEqualTo(expectedVnd);
    }
}
```

**Cách chạy:**

```bash
./gradlew test --tests 'PricingServiceTest'
```

**Expected output:**

```
> Task :test
PricingServiceTest > appliesBulkDiscount_above10Items() PASSED
PricingServiceTest > boundaryQuantity()[1] PASSED
...
BUILD SUCCESSFUL in 3s
```

**Giải thích:** `TaxTable` được truyền vào thật (không mock) vì nó là *lõi logic* cùng module — mock nó sẽ biến test thành "test cách bạn viết code". Chỉ mock ở biên (clock, network, repo ngoài phạm vi). `@ParameterizedTest` với `@CsvSource` nhắm đúng ranh giới 0/1/10/11 — nơi bug hay ẩn (điều kiện `> 10` vs `>= 10`).

### Code 2 — Integration test với Testcontainers (PostgreSQL thật)

```java
// OrderRepoIT.java — integration test: 1 biên (OrderRepo × PostgreSQL thật)
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class OrderRepoIT {

    @Container
    static PostgreSQLContainer<?> PG = new PostgreSQLContainer<>("postgres:16");

    @Test
    void persistsAndReloadsOrder() {
        // Arrange: Flyway migration thật — kiểm cả schema, không chỉ code
        DataSource ds = new HikariDataSource(hikariConfig(PG));
        new SchemaMigrator(ds).migrate();
        OrderRepo repo = new OrderRepo(ds);

        // Act
        repo.save(new Order("o-1", 42));

        // Assert: đọc lại từ DB thật
        assertThat(repo.findById("o-1"))
            .isPresent()
            .get()
            .hasFieldOrPropertyWithValue("amount", 42);
    }

    @Test
    void uniqueConstraint_rejectsDuplicateId() {
        DataSource ds = new HikariDataSource(hikariConfig(PG));
        new SchemaMigrator(ds).migrate();
        OrderRepo repo = new OrderRepo(ds);
        repo.save(new Order("o-2", 1));
        // SQL constraint — bug class mà unit mock KHÔNG BAO GIỜ bắt được
        assertThatThrownBy(() -> repo.save(new Order("o-2", 2)))
            .isInstanceOf(DuplicateKeyException.class);
    }
}
```

**Cách chạy:**

```bash
./gradlew integrationTest   # cần Docker đang chạy
```

**Expected output:**

```
OrderRepoIT > persistsAndReloadsOrder() PASSED
OrderRepoIT > uniqueConstraint_rejectsDuplicateId() PASSED
BUILD SUCCESSFUL in 41s   # bao gồm ~8s start container
```

**Giải thích:** Testcontainers start PostgreSQL thật mỗi session, tự cleanup. Đây là "unit test + môi trường thật ở 1 biên": logic repo vẫn là code bạn sở hữu, nhưng *biên* (SQL, constraint, timezone, serialization) là infra thật. H2/embedded DB không thay thế được — behavior lệch (ON CONFLICT, JSONB, timezone).

### Code 3 — Pact contract test (consumer + provider)

**Consumer (Node/Jest) — `user.pact.test.js`:**

```js
// Consumer: web-frontend mô tả "tôi cần gì từ user-api"
// npm i -D jest @pact-foundation/pact
const path = require('node:path');
const { PactV3 } = require('@pact-foundation/pact');

const provider = new PactV3({
  dir: path.resolve(process.cwd(), 'pacts'),
  consumer: 'web-frontend',
  provider: 'user-api',
});

test('gets user by id', async () => {
  provider
    .given('user 42 exists')
    .uponReceiving('a request for user 42')
    .withRequest({
      method: 'GET',
      path: '/users/42',
      headers: { Accept: 'application/json' },
    })
    .willRespondWith({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: { id: 42, name: 'Minh', roles: ['admin'] },
    });

  // executeTest: start mock server -> chạy request thật -> ghi pact file nếu pass
  await provider.executeTest(async (mock) => {
    const res = await fetch(`${mock.url}/users/42`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 42, name: 'Minh', roles: ['admin'] });
  });
});

test('404 when user missing', async () => {
  provider
    .given('user 999 does not exist')
    .uponReceiving('a request for missing user 999')
    .withRequest({
      method: 'GET',
      path: '/users/999',
      headers: { Accept: 'application/json' },
    })
    .willRespondWith({
      status: 404,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'not_found' },
    });

  await provider.executeTest(async (mock) => {
    const res = await fetch(`${mock.url}/users/999`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});
```

**Provider verification (JUnit 5, chạy trên code thật của user-api):**

```java
// build.gradle: testImplementation "au.com.dius.pact.provider:junit5:4.6.21"
// UserApiPactVerificationTest.java — verify contract TRƯỚC khi deploy
import au.com.dius.pact.provider.junitsupport.Provider;
import au.com.dius.pact.provider.junitsupport.State;
import au.com.dius.pact.provider.junitsupport.loader.PactFolder;
import au.com.dius.pact.provider.junitsupport.target.HttpTestTarget;
import au.com.dius.pact.provider.junit5.PactVerificationContext;
import au.com.dius.pact.provider.junit5.PactVerificationInvocationContextProvider;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.TestTemplate;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.net.URL;

@Provider("user-api")
@PactFolder("pacts")
class UserApiPactVerificationTest {

    // CÙNG database với user-api đang chạy ở :8080
    private final JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(
        "jdbc:postgresql://localhost:5432/app", "app", "app"));

    @BeforeEach
    void setUp(PactVerificationContext context) throws Exception {
        // Provider THẬT phải đang chạy: ./gradlew bootRun (user-api :8080)
        context.setTarget(HttpTestTarget.fromUrl(new URL("http://localhost:8080")));
    }

    @TestTemplate
    @ExtendWith(PactVerificationInvocationContextProvider.class)
    void verifyPact(PactVerificationContext context) {
        // Framework đọc pact file từ pacts/, gọi endpoint THẬT của user-api,
        // chạy @State handler để set fixture, rồi so khớp response từng interaction.
        context.verifyInteraction();
    }

    @State("user 42 exists")
    void user42Exists() {
        db.update("INSERT INTO users (id, name, roles) VALUES (42, 'Minh', '[\"admin\"]') "
                + "ON CONFLICT (id) DO NOTHING");
    }

    @State("user 999 does not exist")
    void user999Missing() {
        db.update("DELETE FROM users WHERE id = 999");
    }
}
```

**Cách chạy:**

```bash
# 0. Prereqs: Pact Broker đang chạy (docker, xem Lab 2) + user-api thật đang chạy :8080
# 1. Consumer sinh pact file (2 interactions) -> pacts/web-frontend-user-api.json
npx jest --runTestsByPath user.pact.test.js

# 2. Publish pact (consumer version) lên Broker — npm i -D @pact-foundation/pact-cli
npx pact broker publish ./pacts --consumer-app-version=1.0.0 \
  --broker-base-url http://localhost:9292

# 3. Provider verify trên code THẬT + publish kết quả verification lên Broker.
#    build.gradle cần forward pact.* system properties sang test JVM:
#    test { systemProperty 'pact.provider.version', System.getProperty('pact.provider.version')
#           systemProperty 'pact.verifier.publishResults', System.getProperty('pact.verifier.publishResults') }
./gradlew test --tests 'UserApiPactVerificationTest' \
  -Dpact.provider.version=1.0.0 -Dpact.verifier.publishResults=true

# 4. Gate deploy: user-api 1.0.0 có an toàn để deploy không?
npx pact broker can-i-deploy --pacticipant user-api --version 1.0.0 \
  --broker-base-url http://localhost:9292
```

**Expected output:**

```
> Task :test
UserApiPactVerificationTest > verifyPact[Pact: user 42 exists - a request for user 42] PASSED
UserApiPactVerificationTest > verifyPact[Pact: user 999 does not exist - a request for missing user 999] PASSED
BUILD SUCCESSFUL in 6s

Can-i-deploy result:
YES - all required interactions are satisfied -> deployment is allowed
```

**Giải thích:** Consumer *định nghĩa* contract (`.given('user 42 exists')` là state, kèm request/response) và `executeTest` ghi pact file; provider verify *bằng code thật* — `@State("user 42 exists")` set fixture đúng trước khi framework gọi endpoint thật và so khớp. Breaking change (`userId` → `user_id`) sẽ làm provider verification FAIL **trước khi deploy**, nhờ `can-i-deploy`.

### Code 4 — Playwright E2E (getByRole, auto-wait, trace)

```ts
// tests/checkout.spec.ts
import { test, expect } from '@playwright/test';

test('checkout flow', async ({ page }) => {
  await page.goto('/login');
  // getByRole dựa trên accessibility tree — bền hơn CSS/XPath khi designer đổi class
  await page.getByRole('textbox', { name: 'Email' }).fill('minh@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('secret123');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // expect(...) có auto-wait — KHÔNG cần sleep, KHÔNG cần waitForTimeout
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

  await page.getByTestId('add-to-cart').click();
  await expect(page.getByText('1 item in cart')).toBeVisible();
});
```

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
export default defineConfig({
  retries: 2,                    // retry khi flaky — trace vẫn giữ nếu lần cuối fail
  workers: 4,
  use: {
    trace: 'retain-on-failure',  // trace.zip chỉ xuất hiện khi fail
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
  ],
});
```

**Cách chạy:**

```bash
npx playwright test --project=chromium
# Khi fail: mở trace
npx playwright show-trace test-results/.../trace.zip
```

**Expected output:**

```
  1 passed (2.4s)
# Khi fail chủ động:
  1 failed — trace.zip xuất hiện trong test-results/
```

**Giải thích:** Không bao giờ `page.waitForTimeout(3000)` — vừa chậm vừa không determinism. Locator hierarchy: `getByRole` > `getByLabel` > `getByTestId` > CSS/XPath (cuối cùng). Auto-wait của `expect` retry đến khi điều kiện đúng hoặc timeout.

### Code 5 (tùy chọn) — Đo phân bổ test trong CI (đo, không đoán)

```bash
# Đếm số test từng lớp + wall time — cơ sở cho bảng trade-off PART 9
./gradlew test integrationTest --rerun-tasks --console=plain 2>&1 \
  | grep -E 'Task :.*(test|Test)'

# Jest: đếm + đo time
npx jest --listTests | wc -l
time npx jest --silent

# Playwright: đếm scenario + time
npx playwright test --list
time npx playwright test --project=chromium
```

**Expected output (mẫu):**

```
Unit suite:      812 tests, 4.2s
Integration:      47 tests, 38s
Contract:         23 interactions, 19s
E2E:              12 scenarios, 54s
Total CI:         ~2m35s
```

**Giải thích:** Số liệu thật này — không phải đoán — là cơ sở cho bảng trade-off PART 9 và cho quyết định phân bổ CI budget. "Đo ngược bằng coverage" là anti-pattern; đo wall time + flaky rate + mutation score mới cho tín hiệu thật.

---

## PART 4 — First Principles

1. **Test là đặc tả (specification as executable docs):** test xanh = code khớp đặc tả, không = code "đúng". Đặc tả sai → test xanh vẫn sai. Đây là câu trả lời cho câu hỏi mở bài.
2. **Cost of failure càng về production càng đắt** → test càng sớm (shift-left) càng rẻ. Mỗi lớp test đổi lấy 1 thứ: **speed ↔ fidelity** (độ trung thực với production). Unit nhanh nhưng fidelity thấp; E2E chậm nhưng fidelity cao nhất.
3. **Phân biệt "đo được" vs "chứng minh được":** coverage % là proxy — 100% coverage vẫn thiếu assertion. Mutation testing (Stryker/PIT) đo xem test có thực sự bắt đổi mã: sửa code mà test vẫn xanh = test yếu.
4. **Flakiness là nợ kỹ thuật:** test không determinism = có state/time/network không kiểm soát → cô lập (isolate), freeze time, fake network. Flaky test giết niềm tin nhanh hơn test thiếu — engineer bắt đầu "retry until xanh", lúc đó test không còn là gate.
5. **Theo dõi ranh giới (boundary testing):** bug hay nằm ở ranh giới (0/1/n, timeout ±1ms, schema version) — thay vì test trung tâm của input space. `@CsvSource` với 0/1/10/11 cụ thể hóa nguyên tắc này.
6. **Consumer-driven contract:** "đúng" của 1 service được định nghĩa bởi những gì consumers *thực sự dùng* — không phải bằng suy nghĩ của provider. Provider nghĩ field là `userId`, consumer dùng `user_id` → contract test bắt, unit test của provider không bắt.

---

## PART 5 — Deep Technical Exploration

### 5.1 Test Pyramid và các biến thể

- **Original pyramid (Mike Cohn):** nhiều unit, ít integration, rất ít E2E. Tỉ lệ vàng phổ biến: ~70/20/10.
- **Google honeycomb / "Testing Trophy" (Kent C. Dodds):** integration là lõi (vì bắt được nhiều bug nhất trên mỗi dollar), cộng static analysis (type check, lint) ở đỉnh.
- **Số liệu minh họa cho 1 team:** pyramidal 70/20/10 unit/integration/E2E → CI ~6 phút, flaky <1%. Ngược lại "ice-cream cone" 90% E2E → CI 47 phút, flaky 18% (gọi lại Problem First). Lý do: E2E mỗi test10–60s, đụng network/browser/db — biến số tăng theo cấp số nhân.

Chọn mô hình nào? Nếu product chủ yếu là web app nhiều user journey → trophy (integration-heavy). Nếu domain logic phức tạp (pricing, risk) → pyramid cổ điển. Cả hai đều đúng *giả định*: đừng viết 90% test ở lớp đắt nhất.

### 5.2 Unit test — mock đúng, mock sai

- **Stub** (trả dữ liệu tĩnh), **Mock** (kỳ vọng hành vi, verify được), **Fake** (bản thật nhanh: InMemoryRepo), **Spy** (ghi lại lời gọi).
- Quy tắc: **mock ở biên (boundary), real ở lõi logic**. Mock internal collaboration → test ghi lại *cách code viết*; đổi cách viết (refactor) là fail → brittle.
- Self-shaming test: `verify(service).doSomething()` — assert cái gì người dùng quan tâm, không assert chuỗi lời gọi nội bộ. Test viết "bản mô phỏng của code" thay vì "hành vi quan sát được".

Ví dụ: `PricingService` gọi `TaxTable` — cả hai cùng module, cùng logic tính tiền → **real**. `PricingService` gọi `Clock` (để check hạn) hoặc `OrderRepo` (biên DB) → **mock/fake**.

### 5.3 Integration test — môi trường thật, chi phí thật

- **Testcontainers vs docker-compose vs embedded DB:** H2 ≠ PostgreSQL (behavior lệch: ON CONFLICT, JSONB, timezone, serial). Embedded DB nhanh nhưng *che* đúng class bug bạn muốn bắt.
- **Parallelism:** shared DB → dùng schema-per-test hoặc testcontainers riêng mỗi class; tránh race giữa 2 test cùng transaction.
- **Timeouts & retry phải test ở integration** (config thật, network thật) — unit không bao giờ bắt được `connectionTimeoutMillis=0` hay `socketTimeout` sai vì mock không mô phỏng network.

### 5.4 Contract testing với Pact — cơ chế chi tiết

- Consumer publish Pact file (JSON) lên Broker; provider chạy verification với states (`given('user 42 exists')`).
- **Versioning:** breaking change = major version; **can-i-deploy** chặn deploy provider khi consumer chưa upgrade tương thích.
- **Pact vs schema-only (OpenAPI/protobuf):** Pact kiểm tra *behavior* theo interaction (method, path, body, status, state), không chỉ shape. Schema nói "có field name"; Pact nói "GET /users/42 trả 200 với roles là array string khi user tồn tại".
- **Khi nào Pact thay E2E:** 2 microservice giao tiếp qua HTTP/JSON → contract test bắt field đổi, chạy giây. **Khi nào không:** flow nhiều bước qua UI + DB chung + timing thật → vẫn cần vài E2E mỏng.

### 5.5 E2E với Playwright — chống flaky

- **Locator hierarchy:** `getByRole` > `getByLabel` > `getByTestId` > CSS/XPath (cuối cùng) — accessibility tree ổn định hơn DOM structure.
- **Auto-wait:** không `sleep`; dùng `expect(...).toBeVisible()` có retry. `page.waitForLoadState('networkidle')` là anti-pattern (SPA luôn có network activity).
- **Trace viewer, `--ui`, video/screenshot on retry;** page object model giữ selector tập trung.
- **"E2E mỏng":** 3–10 journey quan trọng nhất (login, checkout, create-order), phần còn lại đẩy xuống contract/integration.

### 5.6 Chọn chiến lược cho 1 service

- Bắt đầu từ **failure modes** (PART 8), không bắt đầu từ % coverage.
- **CI gates:** unit+contract mỗi PR (<3 phút), integration trên PR (<10 phút), E2E nightly/on-merge.
- **Quality metrics cần theo dõi:** pass rate, p50/p95 duration, flaky rate (target <1%), mutation score (target ≥60% ở module critical).

### 5.7 Property-based testing (jqwik / fast-check) — staff depth

**Khái niệm.** Example-based test hỏi *"input này → output này?"*. Property-based test hỏi *"với **mọi** input thoả điều kiện, tính chất P có đúng không?"*. Bạn viết **property** (một hàm boolean trên input), thư viện sinh hàng trăm–hàng nghìn input ngẫu nhiên từ **generator** (`Arbitrary` trong jqwik, `fc.Arbitrary` trong fast-check), chạy property, và khi fail thì **shrinking** — thu nhỏ counterexample về ví dụ nhỏ nhất còn fail.

Ba thành phần bắt buộc:

- **Generator (Arbitrary):** định nghĩa không gian input — `Arbitraries.integers().list().ofSize(0, 100)`, `fc.array(fc.integer())`. Generator tốt bao phủ edge case (rỗng, lớn, âm, trùng lặp) mà bạn hay *quên* viết tay.
- **Property:** một mệnh đề đúng với mọi input, ví dụ *"mọi input sort vẫn là permutation của input và đã sắp xếp"*.
- **Shrinking:** từ counterexample to (vd mảng 14 phần tử), thư viện bóc dần về mẫu tối giản còn fail (vd `[1, 0]`) — bạn debug trên cái nhỏ nhất, không phải cái ngẫu nhiên to nhất.

**Ví dụ Java — jqwik** (chạy thật: 2 property × 1000 tries, cả hai pass):

```java
// SortProperties.java — jqwik 1.9.x, chạy qua JUnit Platform
import net.jqwik.api.*;
import java.util.*;

public class SortProperties {

    // Property: với mọi List<Integer>, sort trả về permutation và đã sắp xếp
    @Property
    boolean sort_is_permutation_and_sorted(@ForAll List<Integer> input) {
        List<Integer> sorted = new ArrayList<>(input);
        sorted.sort(Comparator.naturalOrder());

        // (1) đã sắp xếp
        for (int i = 1; i < sorted.size(); i++)
            if (sorted.get(i - 1) > sorted.get(i)) return false;

        // (2) cùng multiset phần tử (permutation)
        Map<Integer, Integer> count = new HashMap<>();
        for (int x : input) count.merge(x, 1, Integer::sum);
        for (int x : sorted) {
            Integer c = count.get(x);
            if (c == null || c == 0) return false;
            count.put(x, c - 1);
        }
        return count.values().stream().allMatch(v -> v == 0);
    }

    @Property
    boolean sort_idempotent(@ForAll List<Integer> input) {
        List<Integer> once = new ArrayList<>(input);
        once.sort(Comparator.naturalOrder());
        List<Integer> twice = new ArrayList<>(once);
        twice.sort(Comparator.naturalOrder());
        return once.equals(twice);
    }
}
```

```bash
# build.gradle: testImplementation "net.jqwik:jqwik:1.9.3"
./gradlew test --tests 'SortProperties'
# hoặc chạy standalone:
java -cp "jqwik-*.jar:junit-platform-console-standalone.jar:." \
  org.junit.platform.console.ConsoleLauncher execute --select-class=SortProperties
```

**Expected output (đã xác minh):** `sort is permutation and sorted` ✔ và `sort idempotent` ✔ — mỗi property `tries = 1000`, `checks = 1000`, `generation = RANDOMIZED`.

**Demo shrinking (property cố tình sai):** *"phần tử đầu giữ nguyên sau sort"* fail với sample `[91, 8, 25, 67, 0, 1, ...]` (14 phần tử) → jqwik shrink 9 bước về **`arg0: [1, 0]`** — mẫu tối giản còn fail. Seed in kèm (`seed = 9046103037080135767`) để reproduce.

**Ví dụ TypeScript — fast-check** (chạy thật: 200 runs pass; property sai shrink về `[[1, 0]]` sau 14 lần):

```ts
// sort.property.test.ts — fast-check 3.x + node:test hoặc vitest/jest
import fc from "fast-check";
import assert from "node:assert";

// Property: với mọi mảng số, sort là permutation và đã sắp xếp
fc.assert(
  fc.property(fc.array(fc.integer()), (input) => {
    const sorted = [...input].sort((a, b) => a - b);

    // (1) đã sắp xếp
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i - 1] > sorted[i]) return false;

    // (2) cùng multiset phần tử
    const count = (arr: number[]) => {
      const m = new Map<number, number>();
      for (const x of arr) m.set(x, (m.get(x) ?? 0) + 1);
      return m;
    };
    const a = count(input), b = count(sorted);
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (b.get(k) !== v) return false;
    return true;
  }),
  { numRuns: 200, seed: 42 }   // seed cố định → reproduce được
);
```

```bash
npm i -D fast-check typescript tsx
npx tsx sort.property.test.ts   # không in gì = pass
```

**Demo shrinking:** property sai *"input[0] === sorted[0]"* → fast-check báo `Property failed after 2 tests`, `Counterexample: [[1, 0]]`, `Shrunk 14 time(s)` — cùng mẫu tối giản `[1, 0]` như jqwik.

**So sánh với example-based:**

| | Example-based (JUnit `@Test`) | Property-based (jqwik / fast-check) |
|---|---|---|
| Bạn viết | input cụ thể + expected cụ thể | tính chất + generator |
| Bắt bug | bug bạn *nghĩ ra* (boundary bạn biết) | bug bạn *không nghĩ ra* (input ngẫu nhiên chui vào) |
| Khi fail | biết ngay case nào | phải đọc counterexample (nhưng đã được shrink nhỏ) |
| Chi phí | 1 test = 1 input, ms | 1 property = 100–1000 input, ~100ms–1s |
| Không thay được | UI flow, contract với service ngoài, setup môi trường | — |

**Khi nào dùng:** domain logic thuần và hàm có nhiều input (parser, serializer, sort/compare, pricing rule, state machine, crypto/encoding roundtrip) — *"mọi input sort vẫn là permutation"*, *"decode(encode(x)) === x"*, *"json parse(stringify(x)) === x"*. **Khi nào không:** I/O, UI, side effect — property không mô phỏng được môi trường thật (vẫn cần example-based + integration ở PART 3). Bắt đầu bằng 1 property quan trọng nhất, đừng viết property cho mọi hàm.

**Rule of thumb:** example-based trả lời *"case này đúng không"*; property-based trả lời *"đúng với mọi input chưa"*. Dùng cả hai — property bắt bug bạn không ngờ, example bắt bug bạn đã biết và document hành vi mong đợi.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Test Pyramid vs Ice-cream cone

```mermaid
flowchart TB
    subgraph P["Test Pyramid (tốt)"]
        direction TB
        E2E1["E2E (Playwright) — ít, phút"]
        INT1["Integration + Contract — vừa, giây"]
        U1["Unit — nhiều, ms"]
        E2E1 --- INT1 --- U1
    end
    subgraph I["Ice-cream cone (hỏng)"]
        direction TB
        E2E2["E2E — 90%, 47 phút, 18% flaky"]
        INT2["Integration — mỏng"]
        U2["Unit — gần như không có"]
        E2E2 --- INT2 --- U2
    end
    P -->|"bug production lọt dù test xanh"| I
```

### Diagram 2 — Pact flow consumer → broker → provider

```mermaid
sequenceDiagram
    participant C as Consumer (web-frontend)
    participant B as Pact Broker
    participant P as Provider (user-api)
    C->>C: Viết test + run → sinh pact file
    C->>B: Publish contract (v1)
    B->>B: Lưu version, tag "main"
    P->>B: can-i-deploy? (provider → consumer deps)
    B-->>P: OK (chưa breaking) / FAIL (cần upgrade)
    P->>P: Pact verification với states
    P->>B: Publish verification result (green)
    Note over C,P: Breaking change (userId→user_id) bị chặn TRƯỚC khi deploy
```

### Diagram 3 — Bốn loại test và boundary

```mermaid
flowchart LR
    subgraph App["Hệ thống"]
        F["Frontend UI"]
        API["Order API"]
        DB[("PostgreSQL")]
        Q[("Kafka")]
    end
    T1["Unit: PricingService (mock repo)"] -.->|kiểm tra| API
    T2["Integration: OrderRepo + Testcontainers PG"] -.->|kiểm tra| DB
    T3["Contract (Pact): web → order-api"] -.->|kiểm tra| API
    T4["E2E (Playwright): login → checkout"] -.->|kiểm tra| F
    T4 --> T3 --> T2 --> T1
```

### Diagram 4 — CI pipeline gates

```mermaid
flowchart LR
    PR[PR opened] --> U[Unit + Lint 3 phút] --> C[Contract verify 2 phút] --> I[Integration Testcontainers 8 phút] --> M{Merge?}
    M -->|pass| MERGE[Merge to main] --> E[E2E Playwright nightly] --> D[Deploy: can-i-deploy gate]
    M -->|fail| BLOCK[Blocked]
```

---

## PART 7 — Real-World Engineering

1. **Spotify & microservices:** nhiều team tự chọn stack → contract testing (Pact) trở thành "ngôn ngữ chung" giữa team; consumer-driven contract cho phép team deploy độc lập mà không cần staging môi trường tích hợp chung (điều không khả thi với hàng trăm service).
2. **Google's "Test Size" (small/medium/large):** thay vì pyramid cứng, Google quy định theo *độ lớn* — small (unit, 1 process, <100ms), medium (1 host, 1 service), large (nhiều host, network thật) — và quy tắc: test lớn tốn tài nguyên nên phải viết ít, viết kỹ; ratio do đội platform theo dõi.
3. **Netflix:** E2E trên hàng trăm device/thị trường → phân tầng: contract test cho API gateway (mỗi partner), E2E mỏng cho critical journeys; monkey-testing (Chaos Engineering) bổ sung lớp fault-injection mà test bình thường không mô phỏng được (đèn tắt giữa chừng, network partition).
4. **Incident style (giống lesson 60):** test xanh trên staging nhưng production fail do config khác biệt (env var, TLS cert) → bài học: integration test phải chạy với *cùng cấu hình* production-like, không chỉ cùng code. "Same code, different config" là biên mà unit test không chạm tới.

---

## PART 8 — Failure Scenarios

1. **Flaky E2E do race + sleep:** `waitForTimeout(3000)` → chậm và vẫn thỉnh thoảng fail (máy CI yếu hơn laptop). **Sửa:** locator-based auto-wait + `expect().toBeVisible()` + retry với trace.
2. **Mock drift (Problem First):** mock tự viết theo code mới → contract đổi mà test vẫn xanh. **Sửa:** Pact publish từ consumer thật, provider verify bằng code thật.
3. **"Đo ngược" bằng coverage:** 100% line coverage, mỗi test chỉ `assertNotNull`. **Sửa:** mutation score (PIT/Stryker) làm gate bổ sung — test phải bắt được "sát thủ" (mutation) thì mới đáng tin.
4. **Testcontainers OOM/CI chậm:** mỗi test class 1 container → CI 47 phút. **Sửa:** reuse container/session-scoped, chia tag `smoke`/`full`, chạy full suite nightly.
5. **E2E chập chờn trên CI:** shared staging env bị người khác đổi dữ liệu. **Sửa:** ephemeral env per-PR, seeded data idempotent (mỗi PR một DB sạch).
6. **Contract verification bỏ qua states:** provider verify với data mặc định → pass giả (fixture sai nhưng không ai check). **Sửa:** `given` states map đúng fixture, fail nếu state không được set.
7. **Time-dependent test:** test "hết hạn sau 30 ngày" fail khi tháng đổi. **Sửa:** inject `java.time.Clock` / fake timers (Jest `useFakeTimers`) — freeze time thay vì dựa vào system clock.

---

## PART 9 — Engineering Trade-offs (bảng)

| Tiêu chí | Unit | Integration | Contract (Pact) | E2E (Playwright) |
|---|---|---|---|---|
| Tốc chạy (mẫu) | ~1–5 ms/test | 0.5–5 s/test | 1–3 s/interaction | 10–60 s/scenario |
| Fidelity với production | thấp (mock) | cao (infra thật) | cao ở schema/behavior | cao nhất (toàn chuỗi) |
| Bug class bắt | logic, edge | SQL, timeout, wiring | field/endpoint đổi | regressions UX, tích hợp |
| Bug class KHÔNG bắt | network, schema | multi-service flow | logic nội bộ | chi tiết tầng thấp |
| Flakiness | thấp (nếu isolate) | trung bình (infra) | thấp | cao nhất |
| Chi phí sửa khi fail | thấp | trung bình | thấp (1 file contract) | cao (nhiều bước) |
| Số lượng khuyến nghị | 60–70% | 15–25% | 5–15% (microservices) | 5–10% (3–10 journeys) |
| Khi nào KHÔNG chọn | — | thiếu Docker trong CI | 1 service đơn体, không API khác | không thay contract; chỉ smoke |

**Quy tắc chọn:** bug class nào team từng vỡ production → thêm loại test bắt đúng bug class đó *trước*, tăng số lượng sau. Không chọn theo phong trào ("team X dùng Pact nên mình cũng dùng").

---

## PART 10 — Hands-on Labs

### Lab 1 — Unit + Integration cho 1 Order Service (40–50 phút)

- Tạo service Java 17 (Spring Boot hoặc JUnit thuần): `OrderService` + `OrderRepo` (JDBC/PostgreSQL).
- Viết ≥6 unit test (parameterized boundary: qty 0/1/10/11), ≥3 integration test với Testcontainers + Flyway.
- Chạy: `./gradlew test integrationTest`.

**Acceptance criteria:**

1. Mọi test pass lần đầu với `--rerun-tasks` (không cache).
2. Có đúng 1 test cố tình break assertion rồi chứng minh nó fail — rồi restore (minh chứng test có tín hiệu thật).
3. Document: mỗi integration test ghi rõ "biên nào" nó kiểm (SQL constraint? timezone? serialization?).
4. Wall time: unit suite <5s, integration suite <60s.

### Lab 2 — Pact contract cho 2 service (40–50 phút)

- Consumer `web-frontend` viết ≥3 interactions (GET user, POST order, error 404/422) + publish pact lên Broker (docker `pactfoundation/pact-broker` + Postgres).
- Provider `order-api` viết verification với ≥2 states; chạy can-i-deploy.
- Sửa 1 field (`userId`→`user_id`) ở provider → chứng minh verification FAIL trước khi deploy.

**Acceptance criteria:**

1. Broker hiển thị contract xanh (matrices tab).
2. `can-i-deploy` chặn deploy sau breaking change.
3. Khôi phục → pass lại.
4. 1 đoạn giải thích: bug nào scenario này bắt mà unit/E2E không bắt (trả lời: bug tích hợp schema giữa 2 service độc lập — unit của từng service không thấy; E2E chậm và không phủ mọi cặp service).

### Lab 3 — Playwright E2E mỏng (40–50 phút)

- Cài Playwright, viết ≥2 journey (login → dashboard; thêm item → thấy "1 item in cart") trên app mẫu (có thể dùng fixture app tĩnh/local).
- Bật `trace: 'retain-on-failure'`, `retries: 2`; chủ động gây fail 1 lần để mở trace viewer và trích 1 screenshot.

**Acceptance criteria:**

1. `npx playwright test` pass ổn định 3 lần liên tiếp (0 flaky).
2. Locator dùng `getByRole`/`getByTestId`, không dùng XPath tĩnh.
3. trace.zip mở được, chỉ ra đúng bước fail.
4. Tổng E2E suite <60s.

---

## PART 11 — Staff Engineer Perspective

**Case: "Đại phẫu CI từ 47 phút/18% flaky xuống 6 phút/<1% flaky" (đội Platform, services đơn vị fintech — mô hình sự cố tái diễn trong ngành).**

Staff engineer bắt đầu không bằng "thêm test", mà bằng **đo 3 tháng flaky logs**: 71% flaky đến từ 9 E2E dùng `waitForTimeout` trên staging dùng chung; 19% từ integration test share 1 DB; 10% từ unit có random seed. Plan 4 tuần, mỗi tuần 1 quyết định kèm metric:

1. **Tuần 1 — cô lập nguồn flaky:** thay `waitForTimeout` bằng locator auto-wait, dựng ephemeral env per-PR. **Metric:** flaky 18% → 9%.
2. **Tuần 2 — Pact cho 8 cặp service giao tiếp qua REST:** 40 E2E tích hợp giữa services bị **xoá**, thay bằng 40 contract test (giây thay vì phút). **Metric:** CI 47 → 18 phút.
3. **Tuần 3 — pyramid đúng chỗ:** bù 120 unit test cho logic pricing/risk từng mock quá mức; đổi mock internal → real collaborator ở lõi. **Metric:** mutation score (PIT) 41% → 63%.
4. **Tuần 4 — gates:** PR gate <6 phút (unit+contract), nightly E2E 12 journey; báo cáo flaky tự động, flaky >1% 2 ngày liên tiếp → quarantine + owner 48h phải sửa hoặc xoá (test không ai tin thì không có giá trị).

**Quyết định Staff đưa ra mà Junior hay sai:** không đuổi coverage về 100%; đặt **quality gates đa trục**: (a) flaky <1%, (b) mutation ≥60% ở module critical, (c) contract can-i-deploy luôn chạy, (d) E2E chỉ 12 journey — số test giảm ~30% nhưng bug production bắt được tăng, CI 8× nhanh hơn.

**Bài học:** **test strategy là portfolio management** — phân bổ "ngân sách CI" vào loại test trả lại nhiều bug nhất/đồng, và nói "không" với test xanh vô nghĩa. Junior đuổi theo số lượng test; Staff đuổi theo *tín hiệu* mỗi test mang lại.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. Test nào mô phỏng đúng ranh giới "OrderRepo nói chuyện với PostgreSQL thật"?
   - A. Unit test với mock DataSource
   - B. Integration test với Testcontainers chạy PostgreSQL thật
   - C. Contract test Pact
   - D. E2E Playwright chỉ click UI

2. Trong Pact, `given('user 42 exists')` dùng để gì?
   - A. Set fixture dữ liệu cho provider verification
   - B. Khởi tạo mock server của consumer
   - C. Tính version của contract
   - D. Bật retry trong CI

3. Playwright locator nào bền nhất theo thời gian khi designer đổi CSS?
   - A. `page.click('#checkout-btn-v2')`
   - B. `page.locator('div > form > button:nth-child(3)')`
   - C. `page.getByRole('button', { name: 'Checkout' })`
   - D. `page.mouse.click(340, 220)`

4. Unit test fail với mock internal collaboration thường là dấu hiệu của?
   - A. Bug production nghiêm trọng
   - B. Test brittle — test đang ghi lại cách code được triển khai chứ không phải hành vi quan sát được
   - C. Thiếu coverage
   - D. Docker chưa chạy

5. Khi nào contract test KHÔNG thể thay E2E?
   - A. Khi cần kiểm tra multi-step journey qua UI với DB chung và timing thật
   - B. Khi 2 service trao đổi JSON qua HTTP
   - C. Khi provider có nhiều states
   - D. Khi dùng Pact Broker

### 3 câu ngắn (trả lời 3–5 câu)

6. Phân biệt stub, mock, fake, spy bằng 1 ví dụ code trong bài.

7. Vì sao "100% line coverage" không đủ để tin vào test suite? Đưa 1 metric thay thế.

8. Mô tả luồng can-i-deploy trong Pact Broker: ai publish gì, gate nằm ở đâu?

### 2 câu mở (phân tích)

9. Service của bạn có CI 40 phút, flaky 15%, 85% là E2E. Thiết kế plan 4 tuần giảm flaky <2% và CI <10 phút — mỗi tuần làm gì, metric gì chứng minh?

10. Đội bạn sắp đổi API `GET /orders` trả `{items: [...]}` sang `{orders: [...]}` với 5 consumers. Theo chiến lược contract testing, bạn lên kế hoạch migration an toàn từng bước (versioning, can-i-deploy, thời điểm xoá hỗ trợ cũ) và chọn test nào bắt lỗi ở mỗi bước?

---

## PART 13 — Flashcards (≥5)

1. **Q:** 4 loại test và boundary của từng loại?
   **A:** Unit — 1 unit với mock (ms); Integration — 1 biên với infra thật (giây); Contract — schema/behavior 2 service (giây); E2E — user journey toàn chuỗi (phút).

2. **Q:** Stub vs Mock vs Fake vs Spy?
   **A:** Stub trả dữ liệu tĩnh; Mock kỳ vọng hành vi (verify được); Fake là bản thật nhanh (InMemoryRepo); Spy ghi lại lời gọi để assert sau.

3. **Q:** Vì sao `waitForTimeout` là anti-pattern trong Playwright?
   **A:** Vừa chậm vừa không determinism — thay bằng locator + auto-wait (`toBeVisible`), giữ `trace: retain-on-failure`.

4. **Q:** Pact bắt được bug gì mà unit test không bắt?
   **A:** Đổi tên/đổi type field, đổi method/path/status giữa consumer và provider — bug tích hợp schema, không phải logic nội bộ.

5. **Q:** Test flaky có nên giữ lại để "biết đâu bắt được bug"?
   **A:** Không — flaky giết niềm tin, engineer bắt đầu bỏ qua; quarantine + 48h sửa hoặc xoá.

6. **Q:** Test nào nên mock, test nào nên dùng real collaborator?
   **A:** Mock ở biên (network, clock, DB ngoài phạm vi test); dùng real cho lõi logic/collaborator trong cùng module — tránh brittle.

7. **Q:** can-i-deploy trong Pact Broker chặn điều gì?
   **A:** Chặn deploy provider khi còn interaction/version contract chưa được verify hoặc consumer chưa compatible với breaking change mới.

8. **Q:** Mutation testing đo điều gì coverage không đo?
   **A:** Đo xem test có thực sự bắt được thay đổi mã (sát thủ) — test chỉ assertNotNull sẽ fail mutation dù coverage 100%.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

**Unit** nhanh và cô lập cho logic lõi; **Integration** dùng infra thật bắt wiring/SQL/timeout; **Contract (Pact)** khóa hành vi giữa 2 service trước khi deploy; **E2E (Playwright)** mỏng nhưng thật cho critical journeys. Chiến lược tốt = đúng 4 loại, đúng tỉ lệ (pyramid), đúng chỗ (mỗi loại bắt bug class riêng), CI gates + metric (flaky <1%, mutation ≥60% ở critical) — test xanh chỉ có ý nghĩa khi đặc tả đúng và không flaky.

### Completion checklist (localStorage)

- [ ] Phân biệt được 4 loại test theo boundary + bug class bắt được (trả lời không nhìn tài liệu)
- [ ] Viết được ≥6 unit test parameterized + ≥3 integration test Testcontainers (Lab 1)
- [ ] Publish được Pact contract, chạy provider verification, chứng minh can-i-deploy chặn breaking change (Lab 2)
- [ ] Viết được ≥2 E2E Playwright dùng getByRole, pass ổn định 3 lần, mở trace viewer khi fail (Lab 3)
- [ ] Giải thích được bằng bảng trade-off: khi nào chọn contract thay E2E, khi nào không
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm, không đáp án)
- [ ] Nêu được 1 plan cải thiện CI (flaky + thời gian) kèm metric — theo mẫu Staff Engineer Perspective
