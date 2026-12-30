# Answer Key — Lesson 09: TypeScript Advanced Types and Generics

> Nguồn: `lessons/stage-02/lesson_09.html`
> File này chỉ để tham khảo cho người chấm / tự kiểm — không sửa HTML bài học.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### 5 câu hiểu biết

**H1. Generic inference hoạt động thế nào khi argument là `as const` literal vs widened?**

- TypeScript unify type parameter `T` với type của argument (unification algorithm).
- Argument bình thường: literal `'dark'` được **widened** thành `string` trước khi infer → `T = string`.
- Argument `as const` (hoặc const type parameter `function f<const T>(...)`): giữ **literal type** → `T = 'dark'` (hoặc readonly tuple `readonly [1, 2, 3]` thay `[1, 2, 3]`).
- Hậu quả: `as const` / `const T` cho phép suy ra union literal hẹp, phục vụ API cần biết đúng giá trị (event names, config), thay vì chỉ biết broad type.

**H2. `T extends U ? X : Y` distribution occur khi nào, không occur khi nào?**

- **Occur:** khi `T` là **naked type parameter** (xuất hiện trần, không bị bọc) trong vị trí checked của conditional type → TS phân rã union thành từng constituent rồi union kết quả.
  - `type ToArray<T> = T extends any ? T[] : never;` → `ToArray<string | number>` = `string[] | number[]`.
- **Không occur:** khi `T` nằm trong wrapper (`[T]`, `Promise<T>`, object property, generic type khác...), hoặc khi viết `[T] extends ...` → conditional áp cho cả union một lần.
  - `type ToArray2<T> = T extends any ? [T] : never;` → `[string | number]`.
- Muốn tắt/bật chủ động: bọc `T` trong tuple `[T]` để tắt distribution.

**H3. Phân biệt `in`/`out` variance annotation và tại sao method params bivariant?**

- `out T` (covariant): `T` chỉ ở vị trí output (return) → `Factory<Dog>` assignable vào `Factory<Animal>`. ≈ Java `? extends T`.
- `in T` (contravariant): `T` chỉ ở vị trí input (parameter) → `Consumer<Animal>` assignable vào `Consumer<Dog>`. ≈ Java `? super T`.
- Không annotation / `in out T`: invariant, không assignable cả hai chiều.
- **Method params bivariant:** đây là quyết định tương thích ngược có chủ đích của TS — cho phép method signature hẹp hơn (ví dụ `handle(dog: Dog)`) gán vào interface rộng (`handle(animal: Animal)`), vì phần lớn mã nguồn thực tế dựa vào hành vi này. Nó an toàn cả hai chiều (assignable theo chiều rộng lẫn chiều hẹp). `strictFunctionTypes: true` đổi sang contravariance **chỉ cho function property syntax**; method syntax vẫn bivariant.

**H4. `satisfies` khác `as` và annotation như thế nào về safety?**

| Cấu trúc | Check compatibility? | Giữ literal type? | Bypass? |
|---|---|---|---|
| `const x: Config = {...}` | ✅ | ❌ widen (`'dark'` → `string`) | Không |
| `const x = {...} as Config` | ❌ (chỉ check overlap tối thiểu) | Theo kiểu target | **Bypass hoàn toàn** |
| `const x = {...} satisfies Config` | ✅ | ✅ giữ `'dark'` | Không |

- `as` có thể gán object thiếu field → runtime undefined crash; `satisfies` bắt lỗi compile ngay khi thiếu field sai giá trị; annotation an toàn nhưng mất thông tin literal.

**H5. Tại sao không thể viết `new T()` trong TS generic (erasure)?**

- Generic chỉ tồn tại ở **compile-time**; khi emit JavaScript, mọi type annotation bị erasure — runtime không còn biết `T` là gì.
- `new T()` sẽ yêu cầu runtime type token (reified generics) — TypeScript không có; JS cũng không có constructor reference từ type.
- Tương tự JVM: sau erasure không làm được `new T()` / `instanceof T`. Cách thay: truyền constructor làm tham số (`new (c: new () => T)()`), dùng class token, hoặc factory function.
- Bù lại: zero runtime overhead; ở boundary dùng runtime validation (zod).

---

### 3 phân tích tình huống

**(a) TS2589 trong type Recursive Menu**

- **Root cause:** `MenuItem` recursive (`children?: MenuItem[]`) kết hợp `DeepMenu` lồng sâu nhiều cấp → compiler phải instantiate type lặp lại vượt depth limit (mặc định ~50) → "Type instantiation is excessively deep and possibly infinite". Type alias (không hoisted, resolve eager) khiến evaluation chạm limit sớm hơn.
- **Fix 1 — dùng `interface` thay `type` cho recursive parts:** interface được hoisted và lazy-evaluated, compiler không cần resolve ngay khi khai báo.
  ```ts
  interface MenuItem { label: string; children?: MenuItem[] }
  ```
- **Fix 2 — giảm depth / thêm annotation dừng inference sớm:** tách `DeepMenu` thành các interface cấp (`Level1`, `Level2`, `Level3`), hoặc annotate explicit thay vì để inference tự lồng; có thể nâng `--noErrorTruncation` không giúp — mà cần giảm recursion thực sự.
- (Cách thứ 3 hợp lệ: gộp depth bằng mapped type duyệt thay vì khai báo tay từng cấp.)

**(b) Double-charge do unwrap nhầm Result**

- **Root cause:** `unwrap()` trả `any` (hoặc throw/undefined âm thầm) phá vỡ discriminated union — compiler không ép xử lý nhánh `ok: false`. Error bị nuốt, webhook retry gọi lại → charge lần 2. Đây chính là bug mô tả ở PART 2.
- **Thiết kế lại:**
  1. `Result<T, E> = { ok: true; value: T } | { ok: false; error: E }` — không có method `unwrap` trả `any`.
  2. Exhaustive handler:
     ```ts
     function processPayment(result: Result<Order, PaymentError>): void {
       if (result.ok) {
         chargeCard(result.value);      // chỉ nhánh này được charge
         fulfillOrder(result.value);
       } else {
         switch (result.error.type) { /* log từng loại, respond 4xx/5xx */ }
         const _ex: never = result.error; // exhaustiveness check
       }
     }
     ```
  3. Idempotency: lưu `transactionId` đã xử lý trước khi charge → retry không charge lại (bảo vệ cấp runtime, song song với type safety).

**(c) Event payload lệch do `any` emitter**

- `emit(name: string, payload: any)` : `any` bypass mọi check → emit sai topic/payload compile OK, fail runtime (silent failure khó debug).
- **Typed emitter:** `emit<K extends keyof EventMap>(name: K, payload: EventMap[K])` — `K` được infer từ `name`, payload bị ép đúng shape của `EventMap[K]`; `on` cũng typed → handler biết chính xác payload.
- **Tại sao `any` phá type safety:** `any` lan truyền (propagation) — mọi phép gán/return liên quan đều thành `any`, chain check đứt đoạn; compiler không còn thông tin để bắt lỗi. Thay `unknown` + type guard, hoặc generic `K extends keyof EventMap` như trên.

---

### 2 thiết kế hệ thống

**(a) Typed notification framework multi-channel**

Khuyến nghị type system (dùng generics + conditional + mapped):

```ts
// 1. Payload per channel — interface map
interface ChannelPayloadMap {
  email: { to: string; subject: string; html: string };
  sms: { phone: string; body: string };
  push: { deviceId: string; title: string; body: string };
  'in-app': { userId: string; title: string; link?: string };
}
type Channel = keyof ChannelPayloadMap;

// 2. Template: mapped type ép mọi channel có template
type Templates = { [K in Channel]: Record<string, (vars: any) => string> };

// 3. Request generic
interface SendRequest<K extends Channel> {
  channel: K;
  payload: ChannelPayloadMap[K];   // type-safe theo channel
  priority?: 'low' | 'normal' | 'high';
  retry?: { maxAttempts: number; baseDelayMs: number }; // exponential backoff
}

// 4. Conditional type chọn client theo channel
type ClientFor<K extends Channel> =
  K extends 'email' ? EmailClient :
  K extends 'sms' ? SmsClient :
  K extends 'push' ? PushClient :
  InAppClient;

// 5. API
declare function send<K extends Channel>(
  req: SendRequest<K>
): Promise<Result<Receipt, SendError>>;
```

- **Retry + priority queue:** queue runtime (heap theo `priority`), worker gọi `send` lại với `delay = base * 2^attempt`; type-level chỉ đảm bảo payload/`K` đúng — backoff là runtime logic.
- **Trade-off:** type-level ép đúng payload mỗi channel (zero runtime cost); validation nội dung (email format, phone) vẫn cần runtime (zod) vì erasure.

**(b) Generic repository + specification pattern**

```ts
// Entity + audit
interface Entity { id: string; createdAt: Date; updatedAt: Date }
interface Audited { createdBy: string; updatedBy: string }

// Specification — union-like, composables
interface Spec<T> {
  matches(row: T): boolean;                 // runtime
  readonly sql: string;                     // compile-time export cho PG
  readonly filterDoc: Record<string, unknown>; // export cho Mongo
}
declare function and<T>(...specs: Spec<T>[]): Spec<T>;
declare function eq<K extends keyof T, T>(col: K, v: T[K]): Spec<T>; // type-safe value

// Repository generic
interface Repository<T extends Entity> {
  find(spec?: Spec<T>, page?: Page): Promise<Paginated<T>>;
  findById(id: string): Promise<T | null>;
  create(data: Omit<T, keyof Entity>): Promise<T>;
  update(id: string, data: Partial<T>): Promise<T>;
  delete(id: string): Promise<boolean>;      // soft-delete + audit
}

// Adapter: cùng interface, 2 backend
class PgRepository<T extends Entity> implements Repository<T> { /* spec.sql */ }
class MongoRepository<T extends Entity> implements Repository<T> { /* spec.filterDoc */ }
```

- **Type-safe filter/sort:** `orderBy?: keyof T & string`, `where` dùng generic `K` + `T[K]` như Lab 3.
- **Type-level vs runtime trade-off:** type-level biết *shape* (`keyof T`, `T[K]`) — chặn sai cột/sai kiểu khi build query; **không** biết dữ liệu thực tế (email có tồn tại không, SQL injection từ value) → boundary vẫn cần parameterized query + zod validate input. Spec `matches()` chạy runtime cho Mongo; PG export SQL (parameterized).
- **Audit trail:** middleware repository tự ghi `createdAt/updatedAt/createdBy` — enforce bằng `Omit<T, 'id' | 'createdAt' ...>` khi create.

---

### 1 bài tổng hợp — Proposal: Callback hell → typed Result + generic pipeline

**(Khung đáp án — 1–2 trang, sinh viên triển khai chi tiết)**

1. **Current state analysis**
   - Callback error-first (`cb(err, data)`) rải rác; lỗi bị nuốt khi quên `if (err)`; retry double-charge (như PART 2); `any` từ emitter/unwrap lan truyền; không exhaustiveness.
   - Đo lối: đếm `any` (ESLint `no-explicit-any`), số chỗ `cb(err`, incident do retry.

2. **Migration plan (theo từng phase)**
   - Phase 1: Introduce `Result<T,E>` + `ok/fail/map/mapErr/unwrapOr` (Lab 1) — viết mới dùng Result, không đụng code cũ.
   - Phase 2: Adapter bridge `promisify`/callback → `AsyncResult` để chuyển dần; migrate service payment trước (risk cao nhất, dùng exhaustiveness + idempotency key).
   - Phase 3: Typed event emitter (Lab 2) thay `any` emitter; bật `strictFunctionTypes`, `no-explicit-any`.
   - Phase 4: Boundary validation zod + `satisfies` cho config; repository generic (Lab 3) nếu có data layer trùng lặp.
   - Tools: `tsc --noEmit` CI, type-level tests (`expectTypeOf`), codemod cho các chỗ mechanical.

3. **Risk assessment**
   - Regression khi đổi signature callback → adapter bridge + feature flag; compile time tăng với type-level nặng (giới hạn conditional depth, dùng `skipLibCheck`); developer learning curve (training workshop); mixed strictness trong monorepo → project references.

4. **Rollback strategy**
   - Migration theo package/service riêng lẻ (project references) nên rollback = revert package đó; adapter cho phép chạy song song Result ↔ callback trong transition; không đổi wire format API external trong phase đầu (chỉ internal), nên rollback không ảnh hưởng client.

5. **KPI:** giảm incident retry/double-charge về 0; số `any` giảm X%/sprint; CI type-check < 60s; 100% service payment dùng exhaustive Result.

---

## 2. Đáp án / gợi ý chi tiết các lab PART 10 + Rubric

### Lab 1 — Generic Result/Either (cơ bản–trung cấp)

**Đáp án chính (các function còn thiếu):**

```ts
function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}
function fail<E>(error: E): Result<never, E> {
  return { ok: false, error };
}
function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  if (result.ok) return { ok: true, value: fn(result.value) };
  return result;                       // propagate error, KHÔNG gọi fn
}
function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  if (!result.ok) return { ok: false, error: fn(result.error) };
  return result;
}
function unwrapOr<T, E>(result: Result<T, E>, defaultValue: T): T {
  return result.ok ? result.value : defaultValue;
}
```

**Exhaustiveness check** (bổ sung vào test/handler):

```ts
function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) return result.value;
  throw new Error(String(result.error));
}
// Hoặc: const _check: never = result; sau khi narrow hết nhánh
```

**Extension AsyncResult:**

```ts
type AsyncResult<T, E> = Promise<Result<T, E>>;

async function mapAsync<T, U, E>(
  result: AsyncResult<T, E>,
  fn: (value: T) => U | Promise<U>
): AsyncResult<U, E> {
  const r = await result;
  if (r.ok) return ok(await fn(r.value));
  return r;
}
async function unwrapAsync<T, E>(result: AsyncResult<T, E>): Promise<T> {
  return unwrap(await result);   // throw nếu fail
}
```

**Expected:** `map(ok(1), x => x + 1)` → `ok(2)`; `map(fail('e'), fn)` → `fail('e')` (fn không chạy); `unwrapOr(fail('e'), 0)` → `0`.

**Thời gian ước tính: ~50 phút** (5 + 10 + 10 + 10 + 15).

**Rubric Lab 1:**

| Tiêu chí | Đạt (Pass) | Xuất sắc |
|---|---|---|
| **Functional (40%)** | `ok/fail/map/mapErr/unwrapOr` đúng; 5 test pass; `map` không unwrap sớm; extension `mapAsync/unwrapAsync` chạy được | Thêm `andThen`/`unwrap` exhaustiveness; test phủ cả edge (empty, nested Result) |
| **Performance (20%)** | Không có overhead runtime thừa; map trả về result gốc khi fail (zero-copy) | AsyncResult không wrap lại Promise thừa |
| **Code quality (40%)** | `tsc --noEmit` sạch; **0 `any`**; type signature đầy đủ generic; naming nhất quán | Có type-level test (`expectTypeOf`); JSDoc; tách module tái sử dụng được |

---

### Lab 2 — Typed Event System (gần production)

**Đáp án chính:**

```ts
class TypedEventEmitter {
  private handlers = new Map<string, Set<(payload: any) => void>>();
  // ↑ 'any' nội bộ được khoanh vùng — KHÔNG lộ ra public API.
  // Tối ưu: Set<Function> hoặc generic storage đều được, miễn public typed.

  emit<K extends keyof EventMap>(name: K, payload: EventMap[K]): void {
    const handlers = this.handlers.get(name as string);
    if (!handlers) return;
    for (const handler of handlers) {
      try { handler(payload); }
      catch (e) { console.error(`Error in handler for ${String(name)}:`, e); }
    }
  }

  on<K extends keyof EventMap>(
    name: K,
    handler: (payload: EventMap[K]) => void
  ): () => void {
    if (!this.handlers.has(name as string)) {
      this.handlers.set(name as string, new Set());
    }
    this.handlers.get(name as string)!.add(handler);
    return () => { this.handlers.get(name as string)?.delete(handler); };
  }

  once<K extends keyof EventMap>(
    name: K,
    handler: (payload: EventMap[K]) => void
  ): () => void {
    const unsub = this.on(name, (payload) => { unsub(); handler(payload); });
    return unsub;
  }
}
```

**Kiểm chứng type errors (phải lỗi compile):**
- `emit('order.created', { wrong: true })` → thiếu `orderId`, `amount`.
- `emit('nonexistent', {})` → key không thuộc `keyof EventMap`.
- `on('payment.captured', p => p.orderId)` → payload không có `orderId`.

**Test mong đợi:** orderEvents = 1, paymentEvents = 1, once chạy đúng 1 lần (emit lần 2 không chạy), sau `unsub1()` emit nữa không tăng counter.

**Extension wildcard `order.*`:**

```ts
type EventPattern = `${keyof EventMap & string}` | `${string}.*`;

onWildcard(pattern: string, handler: (payload: EventMap[keyof EventMap]) => void) {
  // Match: pattern 'order.*' so với mọi key bắt đầu 'order.'
  const [prefix] = pattern.split('*');
  const unsubs = (Object.keys(EventMapKeys) as (keyof EventMap)[])
    .filter(k => String(k).startsWith(prefix))
    .map(k => this.on(k, h => handler(h as any)));
  return () => unsubs.forEach(u => u());
}
```

**Thời gian ước tính: ~60 phút** (5 + 10 + 10 + 15 + 20).

**Rubric Lab 2:**

| Tiêu chí | Đạt (Pass) | Xuất sắc |
|---|---|---|
| **Functional (40%)** | emit/on/once/unsubscribe đúng; integration test 3 services pass; `once` chạy đúng 1 lần | Error isolation từng handler (try/catch); wildcard `order.*` hoạt động |
| **Performance (20%)** | Lookup O(1) qua `Map`; unsubscribe thật sự xóa handler (không leak) | `Set` tránh trùng handler; không retain reference sau unsubscribe |
| **Code quality (40%)** | `tsc --noEmit` sạch; sai event/payload → lỗi compile; `any` chỉ ở storage internal, không lộ public API | Generic storage type-safe hơn; type-level test; docs cho cách thêm event mới vào `EventMap` |

---

### Lab 3 — Typed Query Builder (deep, gần production)

**Đáp án chính:**

```ts
type ColumnNames<T> = keyof T & string;

interface Query<T> {
  select<C extends ColumnNames<T>>(cols: C[]): QueryWithSelect<T, C>;
  where<K extends ColumnNames<T>>(
    col: K,
    op: '=' | '>' | '<' | '>=',
    value: T[K]                      // ← value đúng kiểu cột
  ): Query<T>;
}

interface QueryWithSelect<T, C extends ColumnNames<T>> {
  execute(): Promise<Pick<T, C>[]>;
}

type RowOf<Q> =
  Q extends QueryWithSelect<infer T, infer C> ? Pick<T, C> : never;
```

**Type-level tests (vitest):**

```ts
expectTypeOf<ColumnNames<UserRow>>()
  .toEqualTypeOf<'id' | 'name' | 'email' | 'age' | 'created_at'>();
expectTypeOf<RowOf<QueryWithSelect<UserRow, 'id' | 'name'>>>()
  .toEqualTypeOf<{ id: string; name: string }>();
// @ts-expect-error
new QueryBuilder<UserRow>('users').select(['wrong']);
```

**Phải lỗi compile:**
- `select(['nonexistent'])` → TS2345 (không thuộc `ColumnNames<UserRow>`).
- `where('age', '=', 'not_a_number')` → `string` không assignable vào `number` (`T['age']`).
- `where('name', '>', 18)` → `number` không assignable vào `string`.

**Expected output runtime:**
```
SELECT id, name, email FROM users
SELECT id, name FROM users WHERE age > '18'
```

**Extension join:** `on<K, L>(...): Query<T & U>` — intersection `UserRow & OrderRow`; `RowOf` dùng `infer` extract.

**Thời gian ước tính: ~60 phút** (5 + 10 + 10 + 15 + 20).

**Rubric Lab 3:**

| Tiêu chí | Đạt (Pass) | Xuất sắc |
|---|---|---|
| **Functional (40%)** | `ColumnNames/select/where/RowOf` đúng; `toSQL()` ra query đúng; 3 type-error case thực sự lỗi compile | Extension join với `T & U` chạy; type-level tests (`expectTypeOf`) pass |
| **Performance (20%)** | Query builder không clone thừa; `Pick<T,C>` chỉ chứa cột đã chọn | Tránh `as unknown as` khi có thể design bất biến hơn (cân nhắc immutable builder) |
| **Code quality (40%)** | `tsc --noEmit` sạch; không `any` ở public API (cast bên trong được khoanh vùng + comment); tên type rõ nghĩa | `@ts-expect-error` test; tách schema/builder; doc trade-off SQL injection → parameterized value |

**Lưu ý chung cả 3 lab:** `as unknown as` trong starter (Lab 3) là simplified demo — tiêu chí "code quality" chấp nhận nếu được comment rõ lý do và ideally refactor được bằng immutable builder trả về object mới.

---

## 3. Bảng tổng hợp ước lượng thời gian

| Lab | Nội dung | Ước lượng |
|---|---|---|
| Lab 1 | Generic Result/Either + AsyncResult | **~50 phút** (tasks: 5+10+10+10+15) |
| Lab 2 | Typed Event System + wildcard | **~60 phút** (tasks: 5+10+10+15+20) |
| Lab 3 | Typed Query Builder + join | **~60 phút** (tasks: 5+10+10+15+20) |
| **Tổng PART 10** | | **~170 phút** (~2h50p, làm tuần tự; nếu làm extension đầy đủ có thể lên ~3h) |

> Lưu ý: lesson ước tính tổng bài 90–120 phút chỉ tính lý thuyết + demo; 3 lab hands-on là phần mở rộng, làm full sẽ vượt khung đó.

---

## 4. Đáp án nhanh — Tự kiểm trong bài

### Flashcards (PART 13)

| Card | Đáp án nhanh |
|---|---|
| **1. `T` vs `any`** | `T`: compile-time, inferred, constrained `extends`, erased runtime → enforce consistency. `any`: bypass mọi check, lan truyền unsafe, cũng erased. `T` ≠ `any`. |
| **2. Type erasure khi emit** | Emit JS bỏ mọi annotation: `function f<T>(x: T): T` → `function f(x) { return x; }`. Runtime không còn type → cấm `new T()`/`instanceof T`. Giống JVM erasure nhưng target là JS thay bytecode. |
| **3. `type` vs `interface` với generics** | `type`: union/intersection/mapped/conditional, không hoisted, không merge. `interface`: hoisted, declaration merging, chỉ object. Với generic thì tương đương — chọn theo use case; recursive → ưu tiên `interface` (tránh TS2456/TS2589). |
| **4. Conditional vs overloads** | Conditional `T extends U ? X : Y`: composables, được với generics, distribute trên union. Overloads: nhiều signature, lỗi rõ hơn, không composables. Library linh hoạt → conditional; API ít nhánh → overloads. |
| **5. Type-level vs zod** | Type-level: zero runtime cost nhưng phức tạp, slow compile — dùng internal/hot path. Zod: runtime overhead nhưng bắt lỗi runtime — dùng API/DB/user input boundary. |
| **6. TS2589** | "Type instantiation excessively deep" — recursive type vượt depth limit. Fix: `interface` thay `type` (hoisted), giảm recursion, thêm explicit annotation. |
| **7. `infer`** | Chỉ trong conditional types: `T extends X<infer U> ? ... : ...`. "Bắt" type tại position (ví dụ `Promise<infer U>` → resolved type). Nhiều occurrence = nhiều inference site riêng. |
| **8. `satisfies` giữ literal** | Check compatibility nhưng KHÔNG widen: `x.theme` vẫn `'dark'` thay vì `string`. Khác annotation (widen) và `as` (bypass). |

### Checklist tự đánh giá (PART 14) — thế nào là "đạt"

1. **Result exhaustiveness:** viết được `ok/fail/map/mapErr/unwrapOr` + switch có `never` check → **đạt khi**: Lab 1 pass, thêm error type mới mà thiếu case → lỗi compile.
2. **Typed emitter:** `emit<K extends keyof EventMap>` + payload `EventMap[K]` → **đạt khi**: Lab 2 pass, gõ sai payload → lỗi compile.
3. **Giải thích TS2589:** nêu được "recursive type vượt depth limit" + fix bằng `interface`/giảm depth → **đạt khi**: trả lời đúng tình huống (a) PART 12.
4. **`satisfies` thay `as`:** chuyển được config/object literal từ `as` sang `satisfies`/annotation mà vẫn bắt lỗi thiếu field → **đạt khi**: demo `satisfies` với `AppConfig` (PART 3 Step 6) và sửa được ví dụ `as User` thiếu email (failure 4).
5. **Biết dừng type-level:** nêu được ranh giới internal (type-level) vs boundary (zod) → **đạt khi**: trả lời được câu 5 flashcard + trade-off trong design (b) PART 12.

### Quick check — PART 3 (demo "cách kiểm tra")

- `npx tsc --noEmit demo_advanced_types.ts` → **sạch** (0 lỗi) khi code đúng.
- Bỏ `extends Entity` khỏi `Repo2` → `Repo2<{ name: string }>` báo: `Type '{ name: string; }' does not satisfy the constraint 'Entity'` (thiếu `id`, `createdAt`).
- Expected output Step 1–6: `1`, `a`, `string number`, `{ id: '1', name: 'Alice' }`, `user.created order.deleted`, `dark`, `Alice` (Step 2 async log sau cùng), `✅ All steps completed successfully!`.

---

*End of answer key — Lesson 09.*
