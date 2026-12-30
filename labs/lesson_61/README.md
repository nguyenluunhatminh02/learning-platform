# Lesson 61 Lab — Starter Repo (Testing Strategies)

Starter cho **Lab 1–3** trong `lessons/stage-06/lesson_61.html` (PART 10):
Unit + Integration · Pact contract · Playwright E2E.

Stack mẫu: **Node 20+ / Express** (task cũng cho phép Spring Boot — xem §Dự án Java bên dưới).
Tuỳ chọn Testcontainers: tích hợp ở tầng integration (§Testcontainers).

---

## 1. Setup

```bash
cd labs/lesson_61
npm install
npx playwright install chromium   # browser cho E2E
```

Yêu cầu: **Node ≥ 20**, Docker (nếu chạy Pact Broker / Testcontainers).

---

## 2. Chạy test

| Lệnh | Việc gì chạy |
|------|----------------|
| `npm run test:unit` | Unit test (`node --test tests/unit`) |
| `npm run test:pact` | Pact consumer + provider skeleton |
| `npm run test:e2e`  | Playwright (tự `npm start` app qua `webServer`) |
| `bash scripts/verify.sh` | **Tất cả** → in `PASS` / `FAIL` từng bước + tổng |

```bash
bash scripts/verify.sh
#期望 (sau khi learner làm TODO):  RESULT: PASS
```

Chạy app thủ công (E2E/trace):

```bash
npm start   # http://127.0.0.1:3000
```

---

## 3. Cấu trúc thư mục

```
labs/lesson_61/
├── README.md
├── package.json
├── playwright.config.ts      # trace retain-on-failure, retries: 2
├── pact.config.js            # consumer/provider names, broker URL
├── pacts/                    # file contract sinh ra (git-ignore tuỳ bạn)
├── scripts/
│   ├── verify.sh             # PASS/FAIL tổng hợp
│   ├── pact-publish.js       # publish lên Broker
│   └── pact-broker.docker-compose.yml
├── src/
│   ├── server.js             # Express entry
│   ├── routes/api.js         # REST API (Pact surface)
│   ├── service/
│   │   ├── orderService.js   # TODO(Learner): lineTotal, cartTotal
│   │   └── userStore.js      # fixture users cho states
│   └── public/               # UI tĩnh cho Playwright
│       ├── index.html        # login
│       ├── dashboard.html
│       └── cart.html
└── tests/
    ├── unit/orderService.test.js       # boundary qty 0/1/10/11
    ├── pact/consumer.order.test.js     # TODO asserts 3 interactions
    ├── pact/provider.verify.test.js
    └── e2e/journeys.spec.ts            # login → dashboard; cart
```

---

## 4. Playwright (Lab 3)

- Config: `playwright.config.ts` — `trace: 'retain-on-failure'`, `retries: 2`.
- Journeys mẫu: **login → dashboard**, **add item → cart summary**.
- Locator: `getByTestId` / `getByRole` (tránh XPath tĩnh).

Chủ động fail 1 lần để xem trace:

```bash
npx playwright test --grep "login"
# sau khi fail:
npx playwright show-trace test-results/.../trace.zip
```

Acceptance (từ bài): pass 3 lần liên tiếp, suite < 60s, 0 flaky.

---

## 5. Pact (Lab 2)

**Consumer** (`tests/pact/consumer.order.test.js`) ghi interaction → file `pacts/web-frontend-order-api.json`.

```bash
npm run test:pact
ls pacts/
```

**Broker (tuỳ chọn, theo bài):**

```bash
docker compose -f scripts/pact-broker.docker-compose.yml up -d
# UI: http://localhost:9292
export PACT_BROKER_URL=http://localhost:9292
npm run pact:publish
```

**Provider verify** (sau khi có pact file + app chạy):

```bash
npm start &
# bật hasPact = true trong tests/pact/provider.verify.test.js rồi:
node --test tests/pact/provider.verify.test.js
```

**Breaking change (acceptance):** đổi field `userId` → `user_id` ở response → verification FAIL trước khi deploy → khôi phục → pass.

`can-i-deploy` (cần Broker + versions đã publish):

```bash
npx @pact-foundation/pact-cli can-i-deploy \
  --pacticipant web-frontend --version 1.0.0 --to-environment prod
```

---

## 6. Testcontainers / Integration (Lab 1 nâng cao)

Lab 1 gốc dùng **Java + Testcontainers + PostgreSQL**. Với Node, tương đương:

```bash
# Ví dụ @testcontainers/postgres — cài khi làm phần integration
npm i -D @testcontainers/postgres
```

Ý tưởng: mỗi integration test spin Postgres container → chạy migration → assert
**biên** SQL constraint / timezone / serialization (không mock DB ở biên này).

Dự án **Java/Spring Boot** (nếu team chọn theo bài gốc):

```
order-service/
  src/main/java/.../OrderService.java, OrderRepo.java
  src/test/java/.../OrderServiceTest.java          # ≥6 unit (parameterized)
  src/test/java/.../OrderRepoIT.java               # ≥3 integration (Testcontainers+Flyway)
  build.gradle  → ./gradlew test integrationTest
```

---

## 7. TODO checklist (learner)

1. **orderService.js** — implement `lineTotal` / `cartTotal` theo rules (unit test sẽ xanh).
2. **api.js POST /orders** — wire service → trả 201/422.
3. **Pact** — hoàn thiện 2 interactions còn lại (POST 201, GET 404).
4. **Playwright** — thay `expect(true)` bằng assert thật; chạy 3× không flaky.
5. **(Lab 1)** — ≥6 unit + ≥3 integration; 1 test break có chủ đích rồi restore.
6. **(Lab 2)** — Broker xanh + can-i-deploy chặn breaking change.

---

## 8. verify.sh

```bash
bash scripts/verify.sh
```

In từng bước `PASS` / `FAIL` / `SKIP`, rồi:

```
========== VERIFY SUMMARY ==========
  PASS  unit ...
  FAIL  pact consumer ...
------------------------------------
  PASS: 1   FAIL: 1
====================================
RESULT: FAIL   # exit code 1 nếu có FAIL
```
