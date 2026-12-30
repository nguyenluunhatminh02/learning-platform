# Lesson 09: TypeScript Advanced Types and Generics
**Stage 2 | TypeScript Mastery | Bài 09**
> **File đích:** `lessons/stage-02/lesson_09.html`
> **Bài trước:** `stage-02/lesson_08.html` — JVM Internals: Memory Model, Garbage Collection
> **Bài sau:** `stage-02/lesson_10.html` — TypeScript Decorators and Metadata Reflection
> **Thời lượng ước tính:** 90–120 phút
> **Prerequisites:** lesson_01–08 (basic types, interfaces, union/narrowing, modules, class, OOP), biết chạy `tsc --noEmit`
---
## PART 1 – Learning Objectives
**Tên bài:** "TypeScript Advanced Types & Generics: Kiến trúc type system cấp cao"
**Module:** TypeScript Mastery (Stage 2)
### Objectives
1. Giải thích generic từ first principles và so với type erasure của JVM
2. Viết conditional types, mapped types, template literal types an toàn
3. Áp dụng `infer`, `satisfies`, const type parameters, variance annotations
4. Thiết kế API generic cho production (repository, event, result types)
5. Nhận biết và sửa lỗi recursive/excessively-deep type
### Liên hệ bài trước (Lesson 08 – JVM Internals)
- **Generic type erasure ↔ JVM type erasure:** Cả hai đều "biến mất" type ở runtime. JVM erasure xảy ra khi compile Java → bytecode (không còn `List<String>` chỉ còn `List`). TypeScript erasure xảy ra khi emit JS (không còn `Array<number>` chỉ còn `[]`).
- **Variance annotation ↔ JVM `? super`/`? extends`:** Java dùng wildcard `? extends T` (covariant) và `? super T` (contravariant). TypeScript dùng `in`/`out` annotation (TS 4.7+).
### Liên hệ bài sau (Lesson 10 – Decorators and Metadata Reflection)
- Decorator dùng `MethodDecorator<T>` với conditional/infer types để type-safe method decoration.
---
## PART 2 – Problem First
### Tình huống thực tế
Team backend viết `class ApiResponse<T>` cùng hàng loạt helper (`ok`, `fail`, `unwrap`) nhưng client nhận nhầm shape:
```typescript
// ❌ BUG PRODUCTION: Payment webhook trả Result<Order>
// Code unwrap nhầm branch → charge 2 lần
type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };

// Payment service xử lý webhook
function processPayment(webhook: PaymentWebhook): void {
  const result = chargeCard(webhook); // Trả Result<Order, PaymentError>
  // ❌ BUG: unwrap() trả any, error bị nuốt
  const order = result.unwrap(); // Lấy value dù có lỗi!
  if (!order) {
    // Code này KHÔNG BAO GIỜ chạy vì unwrap() đã throw hoặc trả undefined
    // → Charge 2 lần khi webhook retry
  }
  fulfillOrder(order);
}
```
### Câu hỏi mở
**Làm sao type system ép đúng nhánh Ok/Err mà KHÔNG cần runtime assertion?**
### Code teaser
```typescript
// TypeScript chạy được: tạo file demo_result.ts
type Result<T, E> =
  | { ok: true; value: T }
  | { ok: false; error: E };

function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

function fail<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

// Exhaustiveness check
function unwrap<T, E>(result: Result<T, E>): T {
  if (result.ok) {
    return result.value;
  } else {
    // Bắt buộc xử lý error → không thể nuốt
    throw new Error(`Failed: ${result.error}`);
  }
}

// Test
const success = ok({ id: "1", amount: 100 });
const failure = fail("Card declined");
console.log(unwrap(success));  // { id: "1", amount: 100 }
// console.log(unwrap(failure)); // THROW: Failed: Card declined
```
**Cách kiểm tra:** Chạy `npx tsc --noEmit demo_result.ts` — nếu thiếu nhánh, compiler báo lỗi.
---
## PART 3 – Runnable Code First
**File:** `demo_advanced_types.ts` (~120 dòng)
**Cách chạy:** `npx ts-node demo_advanced_types.ts` hoặc `tsc && node demo.js`
```typescript
// demo_advanced_types.ts

// ========== STEP 1: Generic function với inference ==========
function first<T>(arr: T[]): T | undefined {
  return arr.length > 0 ? arr[0] : undefined;
}

const num = first([1, 2, 3]);       // T được infer = number
const str = first(["a", "b"]);      // T được infer = string
console.log("Step 1 - first([1,2,3]):", num);   // Expected: 1
console.log("Step 1 - first(['a','b']):", str);  // Expected: a

// ========== STEP 2: Generic interface với constraint ==========
interface Entity {
  id: string;
  createdAt: Date;
}

interface Repository<T extends Entity> {
  findById(id: string): Promise<T | null>;
  findAll(): Promise<T[]>;
}

class UserRepo implements Repository<{ id: string; createdAt: Date; name: string }> {
  async findById(id: string) {
    // Mock database
    if (id === "1") {
      return { id: "1", createdAt: new Date(), name: "Alice" };
    }
    return null;
  }

  async findAll() {
    return [
      { id: "1", createdAt: new Date(), name: "Alice" },
      { id: "2", createdAt: new Date(), name: "Bob" }
    ];
  }
}

const userRepo = new UserRepo();
userRepo.findById("1").then(user => console.log("Step 2 - findById:", user?.name)); // Expected: Alice

// ========== STEP 3: Conditional type với infer ==========
type UnwrapPromise<T> = T extends Promise<infer U> ? U : T;

type A = UnwrapPromise<Promise<string>>;  // string
type B = UnwrapPromise<number>;           // number

const a: A = "hello";
const b: B = 42;
console.log("Step 3 - UnwrapPromise types:", typeof a, typeof b); // Expected: string number

// ========== STEP 4: Mapped type ==========
interface User {
  id: string;
  name: string;
  email: string;
  age: number;
}

type Optional<T> = { [K in keyof T]?: T[K] };
type ReadonlyUser<T> = { readonly [K in keyof T]: T[K] };

type PartialUser = Optional<User>;
type FrozenUser = ReadonlyUser<User>;

const partialUser: PartialUser = { id: "1", name: "Alice" }; // OK: age, email optional
console.log("Step 4 - PartialUser:", partialUser);

// ========== STEP 5: Template literal type ==========
type EventName = `${'user' | 'order'}.${'created' | 'deleted'}`;

const event1: EventName = "user.created";    // OK
const event2: EventName = "order.deleted";   // OK
// const event3: EventName = "user.updated"; // ❌ ERROR: Type '"user.updated"' is not assignable

console.log("Step 5 - EventName:", event1, event2);

// ========== STEP 6: satisfies với config union ==========
type Theme = 'light' | 'dark' | 'auto';

interface AppConfig {
  theme: Theme;
  debug: boolean;
  maxRetries: number;
}

// satisfies giữ literal type nhưng check compatibility
const config = {
  theme: 'dark',
  debug: false,
  maxRetries: 3
} satisfies AppConfig;

// config.theme vẫn là 'dark' (literal), không widen thành string
const theme: Theme = config.theme; // OK
console.log("Step 6 - config.theme:", config.theme); // Expected: dark

// ❌ Nếu gõ sai:
// const badConfig = {
//   theme: 'purple',  // ERROR: Type '"purple"' is not assignable
//   debug: false,
//   maxRetries: 3
// } satisfies AppConfig;

console.log("\n✅ All steps completed successfully!");
```
### Expected Output
```
Step 1 - first([1,2,3]): 1
Step 1 - first(['a','b']): a
Step 2 - findById: Alice
Step 3 - UnwrapPromise types: string number
Step 4 - PartialUser: { id: '1', name: 'Alice' }
Step 5 - EventName: user.created order.deleted
Step 6 - config.theme: dark

✅ All steps completed successfully!
```
### Giải thích từng bước
1. **Inference site:** Khi gọi `first([1,2,3])`, TypeScript unify `T[]` với `number[]` → `T = number`. Không cần khai báo explicit.
2. **Constraint:** `T extends Entity` ép mọi type truyền vào phải có `id: string` và `createdAt: Date`. Nếu thiếu → lỗi compile.
3. **Deferred conditional type:** `T extends Promise<infer U> ? U : T` — TypeScript "defer" (hoãn) evaluation cho đến khi `T` được xác định. `infer U` "bắt" type bên trong Promise.
4. **Homomorphic mapped type:** `{ [K in keyof T]?: T[K] }` — "homomorphic" vì map trên keys của `T` trực tiếp. Thêm `?` để optional, `readonly` để immutable.
5. **Template literal type:** Kết hợp literal types với template string. `${'user' | 'order'}.${'created' | 'deleted'}` tạo union của 4 combinations.
6. **satisfies:** Kiểm tra compatibility với `AppConfig` nhưng GIỮ literal type (`'dark'` chứ không widen thành `string`). Khác với annotation (`: AppConfig` sẽ widen) và `as` (không check).
### Cách kiểm tra (intentionally break type)
```typescript
// Bỏ extends constraint → lỗi
interface Repo<T> {  // Không có extends Entity
  findById(id: string): T;
}

const badRepo: Repo<{ name: string }> = {
  findById: (id) => ({ name: "Alice" })
};

// Thêm constraint trở lại
interface Repo2<T extends Entity> {
  findById(id: string): T;
}
// Giờ Repo2<{ name: string }> sẽ LỖI vì thiếu id, createdAt
```
Chạy `npx tsc --noEmit` → sẽ thấy lỗi `Type '{ name: string; }' does not satisfy the constraint 'Entity'`.
---
## PART 4 – First Principles Explanation
### Bản chất: Generic = type-level function
**Type là gì?** Trong TypeScript, type là **compile-time set of values**. `number` là tập hợp mọi số, `"hello"` là tập hợp đúng một string literal, `string | number` là union của hai tập hợp.
**Generic là gì?** Generic là **type-level function**: nhận type làm input, trả type làm output.
```typescript
// Type-level function
type Box<T> = { value: T };

// Áp dụng: Box<number> = { value: number }
//          Box<string> = { value: string }
```
**So sánh với JVM type erasure (Lesson 08):**
| Aspect | Java Generics | TypeScript Generics |
|--------|---------------|---------------------|
| **Runtime** | Erased (không còn `List<String>`, chỉ `List`) | Erased (không còn `Array<number>`, chỉ `[]`) |
| **Compile-time** | Full check | Full check |
| **Reified?** | Không (không thể `new T()`, `instanceof T`) | Không (tương tự) |
| **Bridge methods** | Có (compiler tạo synthetic methods) | Không (không có method overloading theo type) |
| **`Class<T>` token** | Có thể dùng để giữ type token | Không có equivalent trực tiếp |
**Tại sao `instanceof T` không tồn tại?** Vì sau khi erasure, runtime không còn biết `T` là gì. Trong JavaScript (target của TS), `typeof` chỉ trả `"object"`, `"string"`, `"number"`... — không phân biệt `User` hay `Order`.
### Internals: Type inference (unification)
TypeScript dùng **unification algorithm** để infer type:
```typescript
function identity<T>(value: T): T {
  return value;
}

const x = identity("hello");
// Bước 1: T ← "hello" (string)
// Bước 2: Unify T với string → T = string
// Bước 3: Return type T = string
```
**Unification** = tìm type `T` thỏa mãn mọi constraint từ argument, return type, và contextual typing.
### Lifecycle một generic call
```
1. PARSE        → AST có type reference
2. CHECK        → Validate constraint (T extends Entity?)
3. INFER        → Unify T từ arguments
4. INSTANTIATE  → Tạo type instantiation (Box<number>)
5. ERASE        → Emit JS, loại bỏ mọi type annotation
```
### Structural typing vs Nominal typing
```typescript
// TypeScript: STRUCTURAL (duck typing)
interface Point { x: number; y: number }
interface Coord { x: number; y: number }

const p: Point = { x: 1, y: 2 };
const c: Coord = p; // OK! Cùng structure → compatible

// Java: NOMINAL (phải extends/implements)
// class Point implements Coord {} // Phải khai báo explicit
```
**Hệ quả:** Generic constraint dùng structural check, không cần nominal hierarchy.
### Data flow: Declaration site vs Use-site variance
```typescript
// Declaration-site variance (TS 4.7+)
interface Factory<out T> {
  create(): T;  // T chỉ xuất hiện ở return → covariant
}

interface Consumer<in T> {
  consume(value: T): void;  // T chỉ xuất hiện ở param → contravariant
}

interface Invariant<T> {
  value: T;  // T ở cả read và write position → invariant
}
```
**JVM tương ứng:** `? extends T` (covariant), `? super T` (contravariant), `<T>` (invariant).
### Memory/Performance
- **Type checker cost:** O(n log n) đến O(n²) tùy codebase, nhưng **chỉ compile-time**.
- **Runtime overhead:** **KHÔNG CÓ** — emit JS hoàn toàn không chứa type.
- **Incremental compilation:** `tsc --incremental` cache kết quả, chỉ check changed files.
### Giả định (assumptions)
1. **Structural subtyping:** Type tương thích nếu cùng shape, không cần nominal declaration.
2. **No reified generics:** Runtime không giữ type info → không thể `new T()`, `instanceof T`.
3. **Bivariance method params:** Mặc định, method parameters là bivariant (an toàn với cả hai chiều). `strictFunctionTypes: true` đổi thành contravariant.
---
## PART 5 – Deep Technical Exploration
### Architecture: Compiler pipeline
```
Source Code
    ↓
[Parser] → AST (Abstract Syntax Tree)
    ↓
[Binder] → Symbol table, scope chains
    ↓
[Checker] → Type resolution, inference, constraint solving
    ↓
[Emit] → JavaScript + Source Maps (types erased)
```
**Checker internals:**
- `getTypeOfSymbol(symbol)` — resolve type của một symbol
- `getConstraintOfTypeParameter` — lấy constraint `extends`
- `inferTypeArguments` — chạy unification algorithm
### Algorithms
#### 1. Unification algorithm trong inference
```
unify(T, S):
  if T is type parameter:
    if T not in inference context:
      add T → S to inference map
    else:
      intersect với existing inference
  else if T and S are both object types:
    unify từng property
  else if T and S are unions:
    unify từng constituent
  else:
    check assignability
```
#### 2. Conditional type distribution trên union
```typescript
type ToArray<T> = T extends any ? T[] : never;

type A = ToArray<string | number>;
// Distribution: ToArray<string> | ToArray<number>
// = string[] | number[]
// KHÔNG PHẢI (string | number)[]
```
**Khi nào distribution occur:**
- ✅ Khi `T` là **naked type parameter** (không wrapped)
- ❌ Khi `T` nằm trong object/array/etc: ví dụ `T extends any ? ... : ...` nhưng `T` là `[T]`
#### 3. `infer` trong nested positions
```typescript
type Last<T extends unknown[]> = 
  T extends [...infer _, infer L] ? L : never;

type L = Last<[1, 2, 3]>;  // 3
```
`infer` có thể xuất hiện nhiều lần, nhưng mỗi occurrence là một inference site riêng.
### Data structures
- **Type identity:** Mỗi type có unique ID nội bộ. `type A = { x: number }` và `type B = { x: number }` — cùng identity nếu structural equivalent.
- **Type relationship graphs:** TypeScript maintain assignability graph để cache kết quả.
- **`readonly` mapped flags:** `{ readonly [K in keyof T]: T[K] }` — flag này được propagate qua mapped types.
### Concurrency
TypeScript compiler **single-threaded**. Không có concurrency trong type checking.
**Nhưng:** Incremental compilation (`--incremental`) dùng caching để tránh re-check unchanged files:
```bash
tsc --incremental --build
```
### Failure handling: Đọc lỗi TypeScript
| Error Code | Meaning | Strategy |
|------------|---------|----------|
| **TS2344** | Type does not satisfy constraint | Thêm missing properties, hoặc nới constraint |
| **TS2345** | Argument of type X not assignable | Check argument types, thêm assertion (cẩn thận) |
| **TS2589** | Type instantiation is excessively deep | Giảm recursion depth, dùng interface thay type alias |
| **TS2456** | Type alias circularly references itself | Dùng interface (hoisted) thay type alias |
| **TS2322** | Type X is not assignable to type Y | Check structural compatibility |
### Scalability: Large codebase type-check time
**Vấn đề:** 100k+ LOC → `tsc` có thể mất 30s–2 phút.
**Strategies:**
1. **`skipLibCheck: true`** — skip checking `.d.ts` files (giảm 30–50% time)
2. **Interface thay type alias khi circular:**
   ```typescript
   // ❌ Type alias circular
   type A = { b: B };
   type B = { a: A };  // TS2456

   // ✅ Interface (hoisted)
   interface A { b: B }
   interface B { a: A }
   ```
3. **Project references:** Tách thành nhiều packages, mỗi package compile riêng.
4. **`--incremental`:** Cache kết quả, chỉ re-check changed files.
---
## PART 6 – Visual Explanation
### Diagram 1: Generic compilation flow
```mermaid
graph LR
    A[Source Code<br/>generic function] --> B[Parser]
    B --> C[Binder<br/>Symbol table]
    C --> D{Checker}
    D -->|Constraint check| E[T extends Entity?]
    D -->|Inference| F[Unify T from args]
    E --> G[Instantiate<br/>Box number]
    F --> G
    G --> H[Emit JavaScript<br/>Types ERASED]
    H --> I[Runtime JS<br/>No type info]

    style A fill:#e1f5fe
    style D fill:#fff3e0
    style H fill:#ffebee
    style I fill:#ffebee
```
**Giải thích:**
- **Source:** Viết generic function với type parameter `T`
- **Parser/Binder:** Tạo AST và symbol table, nhận diện `T` là type parameter
- **Checker:** Chạy constraint check (`T extends Entity?`) và inference (unify `T` từ arguments)
- **Instantiate:** Tạo concrete type (`Box<number>`)
- **Emit:** Loại bỏ mọi type annotation → JavaScript thuần
- **Runtime:** Không còn type info → erasure hoàn toàn
---
### Diagram 2: Variance annotations
```mermaid
classDiagram
    class Factory~out T~ {
        <<covariant>>
        +create() T
    }

    class Consumer~in T~ {
        <<contravariant>>
        +consume(value T) void
    }

    class Invariant~T~ {
        <<invariant>>
        +value T
        +setValue(v T) void
    }

    class Store~in out T~ {
        <<invariant explicit>>
        +get() T
        +set(v T) void
    }
```
**Giải thích:**
- **`out T` (covariant):** `T` chỉ xuất hiện ở output position (return type). `Factory<Dog>` assignable vào `Factory<Animal>` vì `Dog extends Animal`.
- **`in T` (contravariant):** `T` chỉ xuất hiện ở input position (parameter). `Consumer<Animal>` assignable vào `Consumer<Dog>` vì có thể consume bất kỳ `Animal` nào, bao gồm `Dog`.
- **`T` invariant:** `T` xuất hiện ở cả input và output. Không assignable cả hai chiều.
- **`in out T`:** Explicit invariant annotation.
**Liên hệ JVM:** `? extends T` ≈ `out T`, `? super T` ≈ `in T`.
---
### Diagram 3: Conditional type distribution
```mermaid
flowchart TD
    Start[T = string | number] --> Check{T extends any ?}
    Check -->|Distribution ON| Split[Phân rã từng nhánh]
    Split --> Branch1[ToArray string]
    Split --> Branch2[ToArray number]
    Branch1 --> Result1[string array]
    Branch2 --> Result2[number array]
    Result1 --> Union[string array | number array]
    Result2 --> Union

    Check -->|Distribution OFF<br/>e.g. T in T wrapped| NoSplit[Không phân rã]
    NoSplit --> WrongResult[union wrapped in array]

    style Union fill:#c8e6c9
    style WrongResult fill:#ffcdd2
```
**Giải thích:**
- **Distribution ON:** Khi `T` là naked type parameter → TypeScript phân rã union thành từng constituent, áp dụng conditional type riêng, rồi union kết quả.
- **Distribution OFF:** Khi `T` nằm trong wrapper (`[T]`, `Promise<T>`, etc.) → không phân rã, áp dụng conditional type cho cả union.
**Ví dụ:**
```typescript
type ToArray<T> = T extends any ? T[] : never;
type A = ToArray<string | number>;  // string[] | number[] (distribution ON)

type ToArray2<T> = T extends any ? [T] : never;
type B = ToArray2<string | number>;  // [string | number] (distribution OFF, T trong [T])
```
---
### Diagram 4: Result/Either data flow trong payment webhook
```mermaid
flowchart TD
    Webhook[Payment Webhook<br/>SePay-style] --> Parse[Parse payload]
    Parse --> Validate{Validate<br/>signature?}
    Validate -->|Invalid| Fail1[fail PaymentError<br/>INVALID_SIGNATURE]
    Validate -->|Valid| Charge[chargeCard]
    Charge -->|Success| Ok[ok Order]
    Charge -->|Declined| Fail2[fail PaymentError<br/>CARD_DECLINED]
    Charge -->|Network error| Fail3[fail PaymentError<br/>NETWORK_ERROR]

    Ok --> Handler{Process Result}
    Fail1 --> Handler
    Fail2 --> Handler
    Fail3 --> Handler

    Handler -->|ok=true| Fulfill[FulfillOrder<br/>Charge thanh cong]
    Handler -->|ok=false| Log[Log error<br/>Khong charge]

    Fulfill --> Response[Respond 200 OK]
    Log --> Response2[Respond 4xx/5xx<br/>De retry co kiem soat]

    style Ok fill:#c8e6c9
    style Fulfill fill:#c8e6c9
    style Fail1 fill:#ffcdd2
    style Fail2 fill:#ffcdd2
    style Fail3 fill:#ffcdd2
    style Log fill:#ffcdd2
```
**Giải thích:**
- **Webhook** từ SePay trả về kết quả payment
- **Result type** ép code xử lý cả hai nhánh (ok/fail) — không thể nuốt error
- **Exhaustive switch** đảm bảo không missing branch
- **Double-charge prevention:** Nếu fail, KHÔNG fulfill order, KHÔNG charge again — chỉ log và respond error để retry có kiểm soát
---
### HTML-CSS box: So sánh erasure strategies
```html
<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: 24px 0;">
  <div style="border: 2px solid #ef5350; border-radius: 8px; padding: 16px; background: #ffebee;">
    <h4 style="color: #c62828; margin-top: 0;">TypeScript (Erasure)</h4>
    <ul style="font-size: 14px;">
      <li>Types biến mất khi emit JS</li>
      <li>Không thể <code>new T()</code></li>
      <li>Không thể <code>instanceof T</code></li>
      <li>Runtime validation vẫn cần (zod)</li>
      <li>Zero runtime overhead</li>
    </ul>
    <div style="background: #fff; padding: 8px; border-radius: 4px; font-family: monospace; font-size: 12px;">
      <strong>Source:</strong><br/>
      function first&lt;T&gt;(arr: T[]): T | undefined<br/>
      <strong>Emit:</strong><br/>
      function first(arr) { return arr[0]; }
    </div>
  </div>

  <div style="border: 2px solid #42a5f5; border-radius: 8px; padding: 16px; background: #e3f2fd;">
    <h4 style="color: #1565c0; margin-top: 0;">Java (Erasure + Bridge)</h4>
    <ul style="font-size: 14px;">
      <li>Types biến mất trong bytecode</li>
      <li>Bridge methods được tạo</li>
      <li><code>Class&lt;T&gt;</code> token để giữ type</li>
      <li><code>List.class</code> thay vì <code>List&lt;String&gt;.class</code></li>
      <li>Có thể dùng reflection</li>
    </ul>
    <div style="background: #fff; padding: 8px; border-radius: 4px; font-family: monospace; font-size: 12px;">
      <strong>Source:</strong><br/>
      List&lt;String&gt; list = new ArrayList&lt;&gt;();<br/>
      <strong>Bytecode:</strong><br/>
      List list = new ArrayList(); // Erased
    </div>
  </div>

  <div style="border: 2px solid #66bb6a; border-radius: 8px; padding: 16px; background: #e8f5e9;">
    <h4 style="color: #2e7d32; margin-top: 0;">C#/Rust (Reified/Monomorphization)</h4>
    <ul style="font-size: 14px;">
      <li><strong>C#:</strong> Reified generics (type info còn runtime)</li>
      <li><strong>Rust:</strong> Monomorphization (copy code per type)</li>
      <li>Có thể <code>typeof(T)</code>, <code>new T()</code></li>
      <li>Binary size tăng theo số instantiation</li>
      <li>Zero-cost abstraction</li>
    </ul>
    <div style="background: #fff; padding: 8px; border-radius: 4px; font-family: monospace; font-size: 12px;">
      <strong>Rust:</strong><br/>
      fn first&lt;T&gt;(arr: &amp;[T]) -&gt; Option&lt;&amp;T&gt;<br/>
      <strong>Mono:</strong><br/>
      fn first_i32(...) // Copy per type
    </div>
  </div>
</div>
```
**Kết luận:** TypeScript chọn erasure để zero runtime overhead, nhưng代价 là mất runtime type info → cần runtime validation (zod, io-ts) ở system boundaries.
---
## PART 7 – Real-World Engineering
### 1. Payment Service (SePay-style webhook)
```typescript
// payment_service.ts

// ========== Types ==========
type PaymentError = 
  | { type: 'INVALID_SIGNATURE'; message: string }
  | { type: 'CARD_DECLINED'; code: string; message: string }
  | { type: 'NETWORK_ERROR'; message: string }
  | { type: 'INSUFFICIENT_FUNDS'; message: string };

type Result<T, E> = 
  | { ok: true; value: T }
  | { ok: false; error: E };

interface Order {
  id: string;
  amount: number;
  currency: string;
  customerId: string;
}

interface PaymentWebhook {
  transactionId: string;
  amount: number;
  signature: string;
  status: 'success' | 'failed';
}

// ========== Service ==========
class PaymentService {
  private secret: string;

  constructor(secret: string) {
    this.secret = secret;
  }

  async processWebhook(webhook: PaymentWebhook): Promise<Result<Order, PaymentError>> {
    // B1: Validate signature
    if (!this.validateSignature(webhook)) {
      return {
        ok: false,
        error: { type: 'INVALID_SIGNATURE', message: 'Invalid webhook signature' }
      };
    }

    // B2: Charge card
    const chargeResult = await this.chargeCard(webhook);
    if (!chargeResult.ok) {
      return chargeResult; // Propagate error
    }

    // B3: Create order
    const order: Order = {
      id: chargeResult.value.transactionId,
      amount: webhook.amount,
      currency: 'VND',
      customerId: chargeResult.value.customerId
    };

    return { ok: true, value: order };
  }

  private validateSignature(webhook: PaymentWebhook): boolean {
    // Mock: trong production dùng HMAC comparison
    return webhook.signature.length > 0;
  }

  private async chargeCard(
    webhook: PaymentWebhook
  ): Promise<Result<{ transactionId: string; customerId: string }, PaymentError>> {
    // Mock: trong production gọi payment gateway
    if (webhook.amount <= 0) {
      return {
        ok: false,
        error: { type: 'CARD_DECLINED', code: 'INVALID_AMOUNT', message: 'Amount must be positive' }
      };
    }

    // Simulate network delay
    await new Promise(resolve => setTimeout(resolve, 100));

    if (webhook.status === 'failed') {
      return {
        ok: false,
        error: { type: 'CARD_DECLINED', code: 'DECLINED', message: 'Card was declined' }
      };
    }

    return {
      ok: true,
      value: { transactionId: webhook.transactionId, customerId: 'cust_123' }
    };
  }
}

// ========== Exhaustive handler ==========
function handlePaymentResult(result: Result<Order, PaymentError>): void {
  if (result.ok) {
    console.log('✅ Payment successful:', result.value.id);
    fulfillOrder(result.value);
  } else {
    // Exhaustive: switch trên error.type
    switch (result.error.type) {
      case 'INVALID_SIGNATURE':
        console.log('❌ Invalid signature:', result.error.message);
        break;
      case 'CARD_DECLINED':
        console.log('❌ Card declined:', result.error.code, result.error.message);
        break;
      case 'NETWORK_ERROR':
        console.log('❌ Network error:', result.error.message);
        break;
      case 'INSUFFICIENT_FUNDS':
        console.log('❌ Insufficient funds:', result.error.message);
        break;
      // Nếu thêm error type mới mà không add case → lỗi compile
      // default: const _exhaustive: never = result.error;
    }
  }
}

function fulfillOrder(order: Order): void {
  console.log('📦 Fulfilling order:', order.id);
}

// ========== Test ==========
async function main() {
  const service = new PaymentService('secret_key');

  // Case 1: Success
  const successWebhook: PaymentWebhook = {
    transactionId: 'txn_001',
    amount: 100000,
    signature: 'valid_sig',
    status: 'success'
  };
  const result1 = await service.processWebhook(successWebhook);
  handlePaymentResult(result1);

  // Case 2: Failed
  const failedWebhook: PaymentWebhook = {
    transactionId: 'txn_002',
    amount: 100000,
    signature: 'valid_sig',
    status: 'failed'
  };
  const result2 = await service.processWebhook(failedWebhook);
  handlePaymentResult(result2);
}

main().catch(console.error);
```
**Trade-off thật:**
- **Không dùng `any` ở boundary:** Webhook data từ external source → parse và validate kỹ, trả `Result` thay vì throw. Client nhận được error typed, không cần try-catch đoán error type.
- **Exhaustive switch:** Khi thêm payment error mới, compiler ép add case mới → không thể missing.
---
### 2. E-commerce Repository (Generic ORM-lite)
```typescript
// repository.ts

// ========== Types ==========
interface Entity {
  id: string;
  createdAt: Date;
  updatedAt: Date;
}

interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface FindOptions<T> {
  where?: Partial<T>;
  orderBy?: keyof T;
  page?: number;
  pageSize?: number;
}

// ========== Generic Repository ==========
interface Repository<T extends Entity> {
  findById(id: string): Promise<T | null>;
  findMany(options?: FindOptions<T>): Promise<Paginated<T>>;
  create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>): Promise<T>;
  update(id: string, data: Partial<T>): Promise<T | null>;
  delete(id: string): Promise<boolean>;
}

// ========== Concrete implementations ==========
interface User extends Entity {
  name: string;
  email: string;
  role: 'admin' | 'user' | 'guest';
}

interface Product extends Entity {
  name: string;
  price: number;
  stock: number;
  category: string;
}

class InMemoryRepository<T extends Entity> implements Repository<T> {
  private store: Map<string, T> = new Map();

  async findById(id: string): Promise<T | null> {
    return this.store.get(id) ?? null;
  }

  async findMany(options: FindOptions<T> = {}): Promise<Paginated<T>> {
    let items = Array.from(this.store.values());

    // Filter
    if (options.where) {
      items = items.filter(item =>
        Object.entries(options.where!).every(([key, value]) =>
          (item as any)[key] === value
        )
      );
    }

    // Sort
    if (options.orderBy) {
      const key = options.orderBy;
      items.sort((a, b) => {
        const aVal = (a as any)[key];
        const bVal = (b as any)[key];
        return aVal < bVal ? -1 : aVal > bVal ? 1 : 0;
      });
    }

    // Paginate
    const page = options.page ?? 1;
    const pageSize = options.pageSize ?? 10;
    const start = (page - 1) * pageSize;
    const paginatedItems = items.slice(start, start + pageSize);

    return {
      items: paginatedItems,
      total: items.length,
      page,
      pageSize,
      totalPages: Math.ceil(items.length / pageSize)
    };
  }

  async create(data: Omit<T, 'id' | 'createdAt' | 'updatedAt'>): Promise<T> {
    const id = `id_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const now = new Date();
    const entity = {
      ...data,
      id,
      createdAt: now,
      updatedAt: now
    } as T;
    this.store.set(id, entity);
    return entity;
  }

  async update(id: string, data: Partial<T>): Promise<T | null> {
    const existing = this.store.get(id);
    if (!existing) return null;

    const updated = {
      ...existing,
      ...data,
      updatedAt: new Date()
    } as T;
    this.store.set(id, updated);
    return updated;
  }

  async delete(id: string): Promise<boolean> {
    return this.store.delete(id);
  }
}

// ========== Usage ==========
async function main() {
  const userRepo = new InMemoryRepository<User>();
  const productRepo = new InMemoryRepository<Product>();

  // Type-safe: create User
  const user = await userRepo.create({
    name: 'Alice',
    email: 'alice@example.com',
    role: 'admin'
  });
  console.log('Created user:', user.name);

  // Type-safe: create Product
  const product = await productRepo.create({
    name: 'Laptop',
    price: 15000000,
    stock: 10,
    category: 'electronics'
  });
  console.log('Created product:', product.name);

  // Type-safe: find with filter
  const adminUsers = await userRepo.findMany({
    where: { role: 'admin' }
  });
  console.log('Admin users:', adminUsers.items.length);

  // ❌ Type error: role must be 'admin' | 'user' | 'guest'
  // await userRepo.create({
  //   name: 'Bob',
  //   email: 'bob@example.com',
  //   role: 'superuser'  // ERROR!
  // });
}

main().catch(console.error);
```
**Trade-off:**
- **Generic base:** Reuse logic, nhưng error message có thể khó đọc khi sai type.
- **Không dùng `any`:** `Omit<T, 'id' | ...>` ép caller không truyền id/createdAt — type system enforce business rules.
---
### 3. High-traffic API: Typed Event Emitter
```typescript
// event_emitter.ts

// ========== Event Map ==========
interface EventMap {
  'order.created': { orderId: string; amount: number; customerId: string };
  'order.completed': { orderId: string; completedAt: Date };
  'order.cancelled': { orderId: string; reason: string };
  'payment.captured': { transactionId: string; amount: number };
  'payment.failed': { transactionId: string; errorCode: string };
  'user.registered': { userId: string; email: string };
}

// ========== Typed Event Emitter ==========
type EventHandler<T> = (payload: T) => void;

class TypedEventEmitter {
  private handlers: Map<string, Set<EventHandler<any>>> = new Map();

  // Typed emit: K phải là key của EventMap, payload phải match EventMap[K]
  emit<K extends keyof EventMap>(name: K, payload: EventMap[K]): void {
    const handlers = this.handlers.get(name as string);
    if (!handlers) return;

    for (const handler of handlers) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`Error in handler for ${String(name)}:`, error);
      }
    }
  }

  // Typed on: trả unsubscribe function
  on<K extends keyof EventMap>(
    name: K,
    handler: EventHandler<EventMap[K]>
  ): () => void {
    if (!this.handlers.has(name as string)) {
      this.handlers.set(name as string, new Set());
    }
    this.handlers.get(name as string)!.add(handler);

    // Return unsubscribe
    return () => {
      this.handlers.get(name as string)?.delete(handler);
    };
  }

  // Typed once: handler chỉ chạy 1 lần
  once<K extends keyof EventMap>(
    name: K,
    handler: EventHandler<EventMap[K]>
  ): () => void {
    const unsubscribe = this.on(name, (payload) => {
      unsubscribe();
      handler(payload);
    });
    return unsubscribe;
  }
}

// ========== Usage ==========
function main() {
  const emitter = new TypedEventEmitter();

  // Order service subscribe
  const unsubOrder = emitter.on('order.created', (payload) => {
    // payload được type = { orderId: string; amount: number; customerId: string }
    console.log('📦 New order:', payload.orderId, 'Amount:', payload.amount);
  });

  // Payment service subscribe
  emitter.on('payment.captured', (payload) => {
    console.log('💳 Payment captured:', payload.transactionId);
  });

  // Notification service: once
  emitter.once('user.registered', (payload) => {
    console.log('🎉 Welcome email sent to:', payload.email);
  });

  // Emit events (type-safe)
  emitter.emit('order.created', {
    orderId: 'ord_001',
    amount: 1500000,
    customerId: 'cust_123'
  });

  emitter.emit('payment.captured', {
    transactionId: 'txn_001',
    amount: 1500000
  });

  emitter.emit('user.registered', {
    userId: 'usr_001',
    email: 'alice@example.com'
  });

  // ❌ Type errors:
  // emitter.emit('order.created', { wrong: 'payload' });  // ERROR: missing fields
  // emitter.emit('nonexistent.event', {});  // ERROR: key not in EventMap
  // emitter.on('payment.captured', (p) => p.orderId);  // ERROR: no orderId in payload

  // Unsubscribe
  unsubOrder();
  emitter.emit('order.created', { orderId: 'ord_002', amount: 0, customerId: 'c' });
  // → Handler không chạy nữa
}

main();
```
**Trade-off:**
- **Typed emitter:** Compile-time safe, nhưng cần maintain EventMap interface khi thêm event mới.
- **Không dùng `any`:** `emit<K>` và `EventMap[K]` ép payload đúng shape — tránh "silent failure" khi emit sai topic.
---
## PART 8 – Failure Scenarios
### 1. Excessive type instantiation depth (TS2589)
**Vấn đề:** Recursive type không dừng → compiler depth limit.
```typescript
// ❌ VẤN ĐỀ: Type alias recursive quá sâu
type Json = 
  | string 
  | number 
  | boolean 
  | null 
  | Json[] 
  | { [key: string]: Json };

// Với object deeply nested, TS có thể báo:
// "Type instantiation is excessively deep and possibly infinite" (TS2589)

// ✅ FIX: Dùng interface (hoisted, không cần resolve ngay)
interface JsonArray extends Array<Json> {}
interface JsonObject { [key: string]: Json }
type Json2 = string | number | boolean | null | JsonArray | JsonObject;
```
**Cách phát hiện:** Lỗi TS2589 trong terminal/editor.
**Cách xử lý:**
1. Giảm recursion depth
2. Dùng `interface` thay `type` cho recursive types (interface được hoisted)
3. Thêm explicit type annotations để dừng inference sớm
---
### 2. Generic constraint quá lỏng → runtime undefined
**Vấn đề:** `T extends object` nhưng null lọt qua.
```typescript
// ❌ VẤN ĐỀ: Constraint quá lỏng
function getProperty<T extends object>(obj: T, key: keyof T): T[keyof T] {
  return obj[key];  // Có thể undefined nếu key không tồn tại
}

// null là object trong JS!
const result = getProperty(null as any, 'foo');  // Runtime error

// ✅ FIX: Thêm null check + brand types
type NonNullableLocal<T> = T extends null | undefined ? never : T;

function getPropertySafe<T extends object>(
  obj: NonNullableLocal<T>,
  key: keyof NonNullableLocal<T>
): NonNullableLocal<T>[keyof NonNullableLocal<T>] {
  if (obj === null || obj === undefined) {
    throw new Error('Object cannot be null/undefined');
  }
  return obj[key];
}

// Brand types để distinguish
type UserId = string & { readonly __brand: 'UserId' };
type OrderId = string & { readonly __brand: 'OrderId' };

interface User { id: UserId; name: string }
// getUser('some-string' as OrderId)  // ❌ ERROR: Brand mismatch
```
**Cách phát hiện:** Test với null/undefined input; dùng brand types cho domain IDs.
**Cách xử lý:** Runtime guards + brand types + strict null checks (`strictNullChecks: true`).
---
### 3. Bivariant method params "che" lỗi contravariance
**Vấn đề:** Mặc định, method params là bivariant → có thể gán sai chiều.
```typescript
// ❌ VẤN ĐỀ: Bivariance cho phép unsafe assignment
interface Animal { name: string }
interface Dog extends Animal { bark(): void }

interface Handler {
  handle(animal: Animal): void;
}

class DogHandler implements Handler {
  handle(dog: Dog): void {  // Thêm Dog thay vì Animal
    dog.bark();
  }
}

// Bivariant: OK (mặc định)
const handler: Handler = new DogHandler();

// Nhưng:
const animalHandler: Handler = {
  handle(animal: Animal) {
    // ...
  }
};

// ❌ Nếu dùng với strictFunctionTypes, DogHandler sẽ bị lỗi
// vì handle(Dog) không assignable vào handle(Animal) (contravariance)

// ✅ FIX: Bật strictFunctionTypes
// tsconfig.json: { "compilerOptions": { "strictFunctionTypes": true } }
```
**Cách phát hiện:** Bật `strictFunctionTypes: true` → sẽ thấy lỗi.
**Cách xử lý:** Bật strict mode; viết explicit parameter types; tránh method shorthand nếu cần contravariance.
---
### 4. Type assertion (`as`) phá invariant
**Vấn đề:** `as` bypass type check → runtime errors.
```typescript
// ❌ VẤN ĐỀ: as che lỗi
interface User { id: string; name: string; email: string }

const data = { id: '1', name: 'Alice' };  // Thiếu email

// as bypass check
const user = data as User;  // Compile OK, nhưng user.email = undefined!

console.log(user.email.toUpperCase());  // Runtime error: Cannot read property 'toUpperCase'

// ✅ FIX: Dùng satisfies (giữ literal type nhưng check)
const userData = {
  id: '1',
  name: 'Alice',
  email: 'alice@example.com'
} satisfies User;

// Hoặc dùng explicit annotation với đầy đủ fields
const user2: User = {
  id: '1',
  name: 'Alice',
  email: 'alice@example.com'
};

// Hoặc runtime validation (zod)
import { z } from 'zod';
const UserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email()
});
const user3 = UserSchema.parse(data);  // Throw nếu thiếu fields
```
**Cách phát hiện:** Code review policy: cấm `as` trừ khi necessary; dùng `satisfies` thay.
**Cách xử lý:** `satisfies` cho compile-time; zod/io-ts cho runtime validation.
---
### 5. Circular type alias lỗi TS2456
**Vấn đề:** Type alias tự reference → lỗi.
```typescript
// ❌ VẤN ĐỀ: Circular type alias
type A = { b: B };
type B = { a: A };  // TS2456: Type alias 'B' circularly references itself

// ✅ FIX: Dùng interface (hoisted)
interface A2 { b: B2 }
interface B2 { a: A2 }

// Hoặc dùng lazy evaluation với interface
interface TreeNode<T> {
  value: T;
  children: TreeNode<T>[];
}
```
**Cách phát hiện:** Lỗi TS2456.
**Cách xử lý:** Dùng `interface` thay `type` cho recursive definitions.
---
### 6. Exhaustiveness mất khi dùng `any` lan truyền
**Vấn đề:** `any` phá vỡ exhaustive checks.
```typescript
// ❌ VẤN ĐỀ: any propagation
type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

function handle(result: Result<number, string>): void {
  if (result.ok) {
    console.log(result.value);
  } else {
    console.log(result.error);
  }
}

// Nếu ai đó thêm:
const badResult: any = { ok: false, error: 'fail' };
handle(badResult);  // Compile OK vì any, nhưng mất exhaustiveness

// ✅ FIX: eslint no-explicit-any + type-level tests
// .eslintrc: { "rules": { "@typescript-eslint/no-explicit-any": "error" } }

// Type-level test với expectTypeOf (vitest)
import { expectTypeOf } from 'vitest';

test('Result type', () => {
  const ok: Result<number, string> = { ok: true, value: 42 };
  expectTypeOf(ok).toEqualTypeOf<{ ok: true; value: number }>();
});
```
**Cách phát hiện:** ESLint rule `no-explicit-any`; code review.
**Cách xử lý:** Bật lint rule; viết type-level tests; dùng `unknown` thay `any` khi cần.
---
### 7. Excess property check bị bypass khi spread/generic
**Vấn đề:** Object spread bypass excess property check.
```typescript
// ❌ VẤN ĐỀ: Spread bypass excess check
interface Config {
  theme: 'light' | 'dark';
  debug: boolean;
}

const defaults: Config = { theme: 'light', debug: false };
const extra = { timeout: 100 };  // Extra property

// Excess property check bị bypass với spread
const config = { ...defaults, ...extra };  // Compile OK!
// config.timeout = 100, nhưng Config không có timeout

// ✅ FIX: Explicit annotation + satisfies
const config2 = {
  ...defaults,
  ...extra
} satisfies Config & { timeout?: number };  // Optional timeout

// Hoặc dùng exactOptionalPropertyTypes
// tsconfig: { "compilerOptions": { "exactOptionalPropertyTypes": true } }
```
**Cách phát hiện:** Test với unexpected properties; bật `exactOptionalPropertyTypes`.
**Cách xử lý:** Explicit type annotations; `satisfies` với extended type; strict compiler options.
---
### 8. Resource: `tsc` OOM với project lớn
**Vấn đề:** Project lớn → `tsc` OutOfMemory.
```bash
# ❌ VẤN ĐỀ: Single large project
tsc --noEmit  # OOM với 500k+ LOC

# ✅ FIX 1: Tăng memory
NODE_OPTIONS="--max-old-space-size=8192" tsc --noEmit

# ✅ FIX 2: Project references (tách packages)
# tsconfig.json (root):
{
  "files": [],
  "references": [
    { "path": "./packages/core" },
    { "path": "./packages/api" },
    { "path": "./packages/web" }
  ]
}

# packages/core/tsconfig.json:
{
  "compilerOptions": {
    "composite": true,
    "declaration": true
  }
}

# ✅ FIX 3: skipLibCheck
{
  "compilerOptions": {
    "skipLibCheck": true
  }
}

# ✅ FIX 4: Incremental compilation
tsc --incremental --build
```
**Cách phát hiện:** OOM error, slow compile times (>60s).
**Cách xử lý:** Project references, skipLibCheck, incremental builds, increase Node memory.
---
### Cách phát hiện chung
1. **Lỗi compiler cụ thể:** TS2589, TS2456, TS2344, etc.
2. **`satisfies` CI check:** Thêm vào CI pipeline để catch type drift.
3. **Type-level unit tests:** Dùng `expectTypeOf` (vitest) hoặc `tsd` để test types.
4. **ESLint rules:** `no-explicit-any`, `strict-boolean-expressions`.
5. **Code review policy:** Cấm `as` trừ khi justified; yêu cầu `satisfies`.
---
## PART 9 – Engineering Trade-offs
| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|------------|---------------|------------|-------------|------------------|-------------|
| **Generic base vs concrete types** | Reuse logic, giảm code duplication | Error messages khó đọc khi sai; debugging khó hơn | Medium | Same runtime | Low | Library code, shared utilities |
| **`type` alias vs `interface`** | `type` expressive hơn (union, intersection, mapped); `interface` hoisted, declaration merging | `type` không merge được; `interface` chỉ object types | Low | Same | Low | `interface` cho objects cần extend/merge; `type` cho unions, computed types |
| **Discriminated union vs class hierarchy Result** | Exhaustiveness check; immutable; tree-shaking friendly | Less OOP ergonomics; không có methods | Medium | Same runtime | Low | Error handling, state machines, API responses |
| **`satisfies` vs explicit annotation vs `as`** | `satisfies` giữ literal type + check; `annotation` widens; `as` bypass | `satisfies` verbose hơn `as`; `annotation` mất literal | Low | Same | Low | `satisfies` cho config; `annotation` cho general; `as` cấm trừ khi necessary |
| **Conditional types vs overloads** | Conditional composable, dùng với generics | Overload errors rõ hơn; conditional phức tạp | High | Same compile-time | Medium | Library code cần flexibility; simple API dùng overloads |
| **Brand types vs primitive alias** | Brand prevent accidental mixing (UserId vs OrderId) | Boilerplate; cần conversion functions | Medium | Zero-cost (intersection) | Low | Domain-driven design, preventing primitive obsession |
| **`strict: true` vs gradual** | Catch more errors; better refactoring | Migration cost cho existing codebase | High | Same | Medium (training) | New projects; phased migration cho legacy |
| **Type-level programming (heavy) vs runtime validation (zod)** | Type-level: zero runtime cost; zod: runtime safety | Type-level: complex, slow compile; zod: runtime overhead | High vs Medium | Type-level faster runtime; zod slower | Type-level: compile time; zod: runtime CPU | Type-level cho internal; zod cho external boundaries |
---
## PART 10 – Hands-on Labs
### Lab 1 — Generic Result/Either cho error handling (cơ bản–trung cấp)
**Problem Statement:**
Thay callback error-first bằng `Result<T,E>` type-safe.
**Requirements:**
- Implement `ok`, `fail`, `map`, `mapErr`, `unwrapOr`
- Exhaustiveness check
- Promise-aware `AsyncResult` (extension)
**Starter Code:**
```typescript
// result_lab.ts

// ========== Types ==========
type Result<T, E> = 
  | { ok: true; value: T }
  | { ok: false; error: E };

// ========== TODO: Implement các functions ==========
function ok<T>(value: T): Result<T, never> {
  // TODO: Return success result
  return { ok: true, value };
}

function fail<E>(error: E): Result<never, E> {
  // TODO: Return failure result
  return { ok: false, error };
}

function map<T, U, E>(result: Result<T, E>, fn: (value: T) => U): Result<U, E> {
  // TODO: Apply fn nếu ok, propagate error nếu fail
  if (result.ok) {
    return { ok: true, value: fn(result.value) };
  }
  return result;
}

function mapErr<T, E, F>(result: Result<T, E>, fn: (error: E) => F): Result<T, F> {
  // TODO: Apply fn nếu fail, propagate value nếu ok
  if (!result.ok) {
    return { ok: false, error: fn(result.error) };
  }
  return result;
}

function unwrapOr<T, E>(result: Result<T, E>, defaultValue: T): T {
  // TODO: Return value nếu ok, defaultValue nếu fail
  return result.ok ? result.value : defaultValue;
}

// ========== Test cases ==========
function testResult() {
  // Test 1: ok + map
  const r1 = ok(10);
  const r2 = map(r1, x => x * 2);
  console.assert(r2.ok && r2.value === 20, 'Test 1 failed');
  
  // Test 2: fail + map (không unwrap sớm)
  const r3 = fail<string>('error');
  const r4 = map(r3, (x: number) => x * 2);
  console.assert(!r4.ok && r4.error === 'error', 'Test 2 failed');
  
  // Test 3: mapErr
  const r5 = mapErr(fail('err'), e => e.toUpperCase());
  console.assert(!r5.ok && r5.error === 'ERR', 'Test 3 failed');
  
  // Test 4: unwrapOr
  const r6 = unwrapOr(ok(42), 0);
  console.assert(r6 === 42, 'Test 4 failed');
  
  const r7 = unwrapOr(fail('err'), 0);
  console.assert(r7 === 0, 'Test 5 failed');
  
  console.log('✅ All tests passed!');
}

testResult();
```
**Tasks:**
1. Implement `ok`, `fail` (5 phút)
2. Implement `map` — không unwrap sớm (10 phút)
3. Implement `mapErr`, `unwrapOr` (10 phút)
4. Viết 5 test cases (10 phút)
5. Extension: Implement `AsyncResult<T, E>` = `Promise<Result<T, E>>` với `mapAsync`, `unwrapAsync` (15 phút)
**Expected Behavior:**
- `map(ok(1), x => x + 1)` → `ok(2)`
- `map(fail('err'), x => x + 1)` → `fail('err')` (không gọi fn)
- `unwrapOr(fail('err'), 0)` → `0`
**Test Cases:**
```typescript
// Test cases (chạy trong testResult)
const tests = [
  { input: [ok(10), (x: number) => x * 2], expected: { ok: true, value: 20 } },
  { input: [fail<string>('e'), (x: number) => x * 2], expected: { ok: false, error: 'e' } },
  { input: [ok(42), 0], expected: 42 },  // unwrapOr
  { input: [fail('e'), 0], expected: 0 },  // unwrapOr
];
```
**Hints:**
- `map`: Check `result.ok` trước, nếu true thì apply fn, nếu false thì return result as-is.
- `unwrapOr`: Tương tự, nhưng trả `defaultValue` nếu fail.
**Acceptance Criteria:**
- [ ] `tsc --noEmit` sạch
- [ ] Tất cả 5 test pass
- [ ] Không dùng `any`
- [ ] Extension `AsyncResult` chạy được
**Extension:**
```typescript
type AsyncResult<T, E> = Promise<Result<T, E>>;

async function mapAsync<T, U, E>(
  result: AsyncResult<T, E>,
  fn: (value: T) => U | Promise<U>
): AsyncResult<U, E> {
  const r = await result;
  if (r.ok) {
    return ok(await fn(r.value));
  }
  return r;
}
```
---
### Lab 2 — Typed Event System (gần production)
**Problem Statement:**
Pub/sub nhiều service, payload lệch nhầm topic → runtime errors.
**Requirements:**
- `EventMap` interface
- `emit/on/once` generic keys
- Unsubscribe typed
- Partial payload chỉ cho optional keys
**Starter Code:**
```typescript
// event_lab.ts

// ========== Event Map ==========
interface EventMap {
  'order.created': { orderId: string; amount: number };
  'order.completed': { orderId: string };
  'payment.captured': { transactionId: string; amount: number };
  'payment.failed': { transactionId: string; error: string };
}

// ========== TODO: Implement TypedEventEmitter ==========
class TypedEventEmitter {
  private handlers = new Map<string, Set<(payload: any) => void>>();

  emit<K extends keyof EventMap>(name: K, payload: EventMap[K]): void {
    // TODO: Gọi handlers với typed payload
    const handlers = this.handlers.get(name as string);
    if (!handlers) return;
    for (const handler of handlers) {
      handler(payload);
    }
  }

  on<K extends keyof EventMap>(
    name: K,
    handler: (payload: EventMap[K]) => void
  ): () => void {
    // TODO: Register handler, trả unsubscribe function
    if (!this.handlers.has(name as string)) {
      this.handlers.set(name as string, new Set());
    }
    this.handlers.get(name as string)!.add(handler);
    return () => {
      this.handlers.get(name as string)?.delete(handler);
    };
  }

  once<K extends keyof EventMap>(
    name: K,
    handler: (payload: EventMap[K]) => void
  ): () => void {
    // TODO: Handler chỉ chạy 1 lần
    const unsubscribe = this.on(name, (payload) => {
      unsubscribe();
      handler(payload);
    });
    return unsubscribe;
  }
}

// ========== Integration test ==========
function testEventSystem() {
  const emitter = new TypedEventEmitter();
  
  // Service 1: Order service
  const orderEvents: string[] = [];
  const unsub1 = emitter.on('order.created', (payload) => {
    orderEvents.push(`Order ${payload.orderId} created: ${payload.amount}`);
  });
  
  // Service 2: Payment service
  const paymentEvents: string[] = [];
  emitter.on('payment.captured', (payload) => {
    paymentEvents.push(`Payment ${payload.transactionId}: ${payload.amount}`);
  });
  
  // Service 3: Notification (once)
  let notified = false;
  emitter.once('order.completed', (payload) => {
    notified = true;
    console.log(`Order ${payload.orderId} completed!`);
  });
  
  // Emit events
  emitter.emit('order.created', { orderId: 'ord_1', amount: 100 });
  emitter.emit('payment.captured', { transactionId: 'txn_1', amount: 100 });
  emitter.emit('order.completed', { orderId: 'ord_1' });
  emitter.emit('order.completed', { orderId: 'ord_2' });  // once: không chạy
  
  // Assertions
  console.assert(orderEvents.length === 1, 'Order events should be 1');
  console.assert(paymentEvents.length === 1, 'Payment events should be 1');
  console.assert(notified === true, 'Once should have run');
  
  // Unsubscribe
  unsub1();
  emitter.emit('order.created', { orderId: 'ord_2', amount: 200 });
  console.assert(orderEvents.length === 1, 'After unsubscribe, no new events');
  
  console.log('✅ All event tests passed!');
  
  // ❌ Type errors (commented):
  // emitter.emit('order.created', { wrong: true });  // Missing fields
  // emitter.emit('nonexistent', {});  // Key not in EventMap
}

testEventSystem();
```
**Tasks:**
1. Implement `emit` (5 phút)
2. Implement `on` với unsubscribe (10 phút)
3. Implement `once` (10 phút)
4. Viết integration test mô phỏng 3 services (15 phút)
5. Extension: Wildcard subscribe `order.*` (20 phút)
**Expected Behavior:**
- `emit('order.created', { orderId, amount })` → gọi handlers
- `emit('order.created', { wrong: true })` → compile error
- `once` handler chỉ chạy 1 lần
- Unsubscribe function dừng handler
**Test Cases:**
```typescript
const testCases = [
  { event: 'order.created', payload: { orderId: '1', amount: 100 }, expectHandlers: 1 },
  { event: 'payment.captured', payload: { transactionId: 't1', amount: 50 }, expectHandlers: 1 },
  { event: 'order.completed', payload: { orderId: '1' }, expectOnce: true },
];
```
**Hints:**
- `emit<K extends keyof EventMap>` — K được inferred từ name argument.
- `handlers.get(name)` — dùng `Map<string, Set<Handler>>`.
- Unsubscribe: `handlers.get(name)?.delete(handler)`.
**Acceptance Criteria:**
- [ ] `tsc --noEmit` sạch
- [ ] Integration test pass
- [ ] Gõ sai tên event/key payload → lỗi compile
- [ ] Unsubscribe hoạt động đúng
**Extension: Wildcard subscribe**
```typescript
// Template literal types cho wildcard
type EventPattern = `${keyof EventMap & string}` | `${string}.*`;

onWildcard<K extends EventPattern>(
  pattern: K,
  handler: (payload: any) => void
): () => void {
  // Implement wildcard matching
  // 'order.*' match 'order.created', 'order.completed', etc.
  return () => {};
}
```
---
### Lab 3 — Deep: Typed SQL-lite / Query Builder (gần production)
**Problem Statement:**
Builder query schema-aware, tránh `SELECT` cột không tồn tại.
**Requirements:**
- `ColumnNames<T>` type
- Generic `select<T, C extends ColumnNames<T>>(cols: C[]): Query<T>`
- Template literal kết hợp `where` với operator types
- `RowOf<Q>` dùng `infer`
**Starter Code:**
```typescript
// query_builder_lab.ts

// ========== Schema ==========
interface UserRow {
  id: string;
  name: string;
  email: string;
  age: number;
  created_at: Date;
}

interface OrderRow {
  id: string;
  user_id: string;
  amount: number;
  status: 'pending' | 'paid' | 'cancelled';
  created_at: Date;
}

// ========== TODO: Implement type-level utilities ==========
type ColumnNames<T> = keyof T & string;  // Extract column names as string union

// Query builder types
interface Query<T> {
  select<C extends ColumnNames<T>>(cols: C[]): QueryWithSelect<T, C>;
  where<K extends ColumnNames<T>>(
    col: K,
    op: '=' | '>' | '<' | '>=',
    value: T[K]
  ): Query<T>;
}

interface QueryWithSelect<T, C extends ColumnNames<T>> {
  execute(): Promise<Pick<T, C>[]>;
}

// TODO: Implement RowOf using infer
type RowOf<Q> = Q extends QueryWithSelect<infer T, infer C> ? Pick<T, C> : never;

// ========== Query Builder ==========
class QueryBuilder<T> implements Query<T> {
  private table: string;
  private selectedCols: ColumnNames<T>[] = [];
  private conditions: string[] = [];

  constructor(table: string) {
    this.table = table;
  }

  select<C extends ColumnNames<T>>(cols: C[]): QueryWithSelect<T, C> {
    this.selectedCols = cols;
    return this as unknown as QueryWithSelect<T, C>;  // Simplified for demo
  }

  where<K extends ColumnNames<T>>(
    col: K,
    op: '=' | '>' | '<' | '>=',
    value: T[K]
  ): Query<T> {
    this.conditions.push(`${col} ${op} '${value}'`);
    return this;
  }

  // Debug: show SQL
  toSQL(): string {
    const cols = this.selectedCols.join(', ');
    const where = this.conditions.length > 0 
      ? ` WHERE ${this.conditions.join(' AND ')}` 
      : '';
    return `SELECT ${cols} FROM ${this.table}${where}`;
  }
}

// ========== Usage ==========
async function testQueryBuilder() {
  const userQuery = new QueryBuilder<UserRow>('users');
  
  // Type-safe: select valid columns
  const q1 = userQuery.select(['id', 'name', 'email']);
  console.log('Query 1:', userQuery.toSQL());
  // Expected: SELECT id, name, email FROM users
  
  // Type-safe: where với correct operator and value type
  const userQuery2 = new QueryBuilder<UserRow>('users');
  userQuery2.where('age', '>', 18);
  userQuery2.select(['id', 'name']);
  console.log('Query 2:', userQuery2.toSQL());
  // Expected: SELECT id, name FROM users WHERE age > '18'
  
  // ❌ Type errors:
  // userQuery.select(['nonexistent']);  // ERROR: 'nonexistent' not in ColumnNames<UserRow>
  // userQuery.where('name', '>', 18);  // ERROR: '>' not assignable for string (need '=' etc)
  // userQuery.where('age', '=', 'not_a_number');  // ERROR: value must be number
  
  // Type-level test: RowOf
  type SelectedRow = RowOf<QueryWithSelect<UserRow, 'id' | 'name'>>;
  const row: SelectedRow = { id: '1', name: 'Alice' };
  console.log('RowOf test:', row);
  
  console.log('✅ All query builder tests passed!');
}

testQueryBuilder();
```
**Tasks:**
1. Implement `ColumnNames<T>` (5 phút)
2. Implement `select` với constraint (10 phút)
3. Implement `where` với operator types (10 phút)
4. Viết type-level test với `expectTypeOf` (15 phút)
5. Extension: Join nhiều bảng với `infer` intersection (20 phút)
**Expected Behavior:**
- `select(['id', 'name'])` → compile OK
- `select(['nonexistent'])` → compile error TS2345
- `where('age', '>', 18)` → compile OK
- `where('age', '=', 'str')` → compile error
**Test Cases (type-level):**
```typescript
import { expectTypeOf } from 'vitest';

test('QueryBuilder types', () => {
  // ColumnNames extracts keys
  expectTypeOf<ColumnNames<UserRow>>().toEqualTypeOf<
    'id' | 'name' | 'email' | 'age' | 'created_at'
  >();
  
  // RowOf extracts picked row
  expectTypeOf<RowOf<QueryWithSelect<UserRow, 'id' | 'name'>>>()
    .toEqualTypeOf<{ id: string; name: string }>();
  
  // select với invalid column → error
  // @ts-expect-error
  new QueryBuilder<UserRow>('users').select(['wrong']);
});
```
**Hints:**
- `ColumnNames<T> = keyof T & string` — intersect với string để loại trừ symbol.
- `select<C extends ColumnNames<T>>` — constraint đảm bảo C là subset của column names.
- `RowOf<Q>` dùng `infer T` và `infer C` để extract từ QueryWithSelect.
**Acceptance Criteria:**
- [ ] `tsc --noEmit` sạch
- [ ] Type-level tests pass
- [ ] Truy vấn sai cột → TS2345
- [ ] Result type đúng shape
**Extension: Join với infer**
```typescript
interface JoinQuery<T, U> {
  on<K extends ColumnNames<T>, L extends ColumnNames<U>>(
    leftCol: K,
    rightCol: L
  ): Query<T & U>;  // Intersection
}

type JoinedRow = UserRow & OrderRow;
// SELECT u.*, o.* FROM users u JOIN orders o ON u.id = o.user_id
```
---
## PART 11 – Staff Engineer Perspective
### Senior cần gì?
- **Dùng đúng generic khi viết library internal:** Hiểu khi nào dùng `<T>` thay vì concrete types. Biết constraint (`extends`) để enforce requirements.
- **Đọc được lỗi TS:** Biết TS2344, TS2589, TS2456 nghĩa là gì và fix thế nào.
- **Tránh `any`:** Sử dụng `unknown` thay `any` khi cần; dùng type guards để narrow.
### Staff cần sâu hơn gì?
- **Thiết kế type API stable cho multi-team:** Versioning type surface — khi đổi type, cần backward compatibility hoặc migration guide.
- **Quyết định khi nào dùng type-level programming vs runtime schema:**
  - Type-level: internal code, hot path, cần zero runtime cost
  - Runtime schema (zod): external boundaries (API, database, user input)
- **Audit variance & bivariance trong shared packages:** Đảm bảo `strictFunctionTypes: true` cho packages dùng chung; viết explicit `in`/`out` annotations.
### Principal quan tâm chiến lược gì?
- **Type system như contract giữa frontend/backend:** OpenAPI codegen vs hand-written types — trade-off giữa consistency và flexibility.
- **Chi phí compile/CI tăng theo type complexity:** Type-level programming nặng → compile time tăng → CI pipeline chậm. Cần balance.
- **Standardization generic patterns across org:** Định nghĩa Result, Page, Event patterns dùng chung; training team; lint rules enforce.
### Quyết định kiến trúc
- **Chọn strictness level cho monorepo lớn:**
  - `strict: true` cho packages mới
  - Phased migration cho legacy: `strictNullChecks` → `strictFunctionTypes` → full `strict`
  - Project references để tách strictness levels
- **Trade-off tổ chức:**
  - Training: Invest vào workshops về advanced types
  - Lint rules: `no-explicit-any`, `no-unsafe-*` rules
  - Migration plan: Incremental, package-by-package
**Không gán checklist cứng:** Mỗi team có context riêng — quyết định dựa trên risk tolerance, team skill, và business requirements.
---
## PART 12 – Knowledge Assessment
**Lưu ý: KHÔNG hiện đáp án.**
### 5 câu hiểu biết
1. **Generic inference hoạt động thế nào khi argument là `as const` literal vs widened?**
2. **`T extends U ? X : Y` distribution occur khi nào, không occur khi nào?**
3. **Phân biệt `in`/`out` variance annotation và tại sao method params bivariant?**
4. **`satisfies` khác `as` và annotation như thế nào về safety?**
5. **Tại sao không thể viết `new T()` trong TS generic (erasure)?**
---
### 3 phân tích tình huống
**(a) Lỗi TS2589 trong type Recursive Menu:**
```typescript
type MenuItem = {
  label: string;
  children?: MenuItem[];  // Recursive
};

type DeepMenu = {
  level1: {
    level2: {
      level3: {
        // ... thêm depth
        items: MenuItem[];
      }
    }
  };
};

// Compiler báo: "Type instantiation is excessively deep"
```
**Q:** Giải thích tại sao xảy ra, và đề xuất 2 cách fix khác nhau.
---
**(b) Double-charge do unwrap nhầm Result:**
```typescript
function processPayment(result: Result<Order, PaymentError>): void {
  const order = result.unwrap();  // Trả any, error bị nuốt
  chargeCard(order);  // Charge lần 1
  
  // Webhook retry → processPayment chạy lại
  const order2 = result.unwrap();  // Vẫn trả order (hoặc throw)
  chargeCard(order2);  // Charge lần 2!
}
```
**Q:** Phân tích root cause, và thiết kế lại using typed Result với exhaustiveness.
---
**(c) Event payload lệch do `any` emitter:**
```typescript
class EventEmitter {
  emit(name: string, payload: any): void {  // any!
    // ...
  }
}

emitter.emit('order.created', { wrong: 'data' });  // Compile OK, runtime error
```
**Q:** So sánh với typed emitter, và giải thích tại sao `any` phá vỡ type safety.
---
### 2 thiết kế hệ thống
**(a) Design typed notification framework multi-channel:**
Yêu cầu:
- Hỗ trợ email, SMS, push, in-app
- Template-based content
- Type-safe payload per channel
- Retry logic với exponential backoff
- Priority queue
**Q:** Thiết kế type system cho framework này. Sử dụng generics, conditional types, mapped types.
---
**(b) Design generic repository + specification pattern cho microservice data layer:**
Yêu cầu:
- Generic CRUD operations
- Specification pattern cho complex queries
- Type-safe filtering, sorting, pagination
- Support multiple databases (PostgreSQL, MongoDB)
- Audit trail
**Q:** Thiết kế interface và types. Giải thích trade-offs giữa type-level và runtime validation.
---
### 1 bài tổng hợp
**Proposal: Migrate codebase callback hell → typed Result + generic pipeline**
Yêu cầu:
- Viết proposal 1–2 trang
- Gồm: current state analysis, migration plan, risk assessment, rollback strategy
- Sử dụng concepts từ lesson: Result, generics, exhaustiveness, satisfies
**Q:** Viết proposal chi tiết.
---
## PART 13 – Flashcards
### Card 1: Generic type parameter vs `any`
**Q:** Generic type parameter `T` khác `any` ở đâu?
**A:**
- `T`: Compile-time only, được inferred, constrained by `extends`, erased at runtime
- `any`: Bypasses all type checking, propagates unsafely, still erased at runtime
- `T` enforces type consistency; `any` disables it
---
### Card 2: Type erasure khi emit JS
**Q:** Type erasure xảy ra như thế nào khi TypeScript emit JavaScript?
**A:**
- TypeScript compiles to JavaScript, loại bỏ mọi type annotations
- `function f<T>(x: T): T` → `function f(x) { return x; }`
- Runtime không còn type info → không thể `new T()`, `instanceof T`
- Tương tự JVM type erasure nhưng ở compile-to-JS thay vì compile-to-bytecode
---
### Card 3: `type` vs `interface` với generics
**Q:** Phân biệt `type` và `interface` khi dùng generics?
**A:**
- `type`: Expressive hơn (union, intersection, mapped, conditional), không hoisted, không declaration merging
- `interface`: Hoisted (dùng trước khi khai báo), declaration merging, chỉ object types
- Với generics: Cả hai hoạt động tương tự; chọn theo use case
---
### Card 4: Conditional vs overloaded function
**Q:** Conditional types khác function overloads thế nào?
**A:**
- Conditional: `T extends U ? X : Y` — composables, dùng với generics, có thể distribute trên union
- Overloads: Nhiều signatures — errors rõ hơn, nhưng không composables
- Conditional phù hợp library code cần flexibility; overloads phù hợp simple API với few cases
---
### Card 5: Heavy type-level programming vs runtime validation
**Q:** Trade-off giữa heavy type-level programming và runtime validation (zod)?
**A:**
- Type-level: Zero runtime cost, compile-time safety, nhưng complex và slow compile
- Runtime (zod): Runtime overhead, nhưng catches runtime errors, better for external boundaries
- Strategy: Type-level cho internal; zod cho API/DB/user input boundaries
---
### Card 6: TS2589
**Q:** TS2589 nghĩa là gì, fix thế nào?
**A:**
- "Type instantiation is excessively deep and possibly infinite"
- Recursive type không dừng → compiler depth limit
- Fixes: Dùng `interface` thay `type` (hoisted), giảm recursion depth, thêm explicit annotations
---
### Card 7: `infer` keyword
**Q:** `infer` keyword dùng ở đâu, vị trí hợp lệ?
**A:**
- Chỉ trong conditional types: `T extends X<infer U> ? ... : ...`
- "Bắt" type từ position cụ thể (e.g., `Promise<infer U>` → U = resolved type)
- Có thể dùng nhiều lần, nhưng mỗi occurrence là inference site riêng
---
### Card 8: `satisfies` giữ literal type
**Q:** `satisfies` giữ literal type thế nào?
**A:**
- `satisfies` check compatibility nhưng KHÔNG widen type
- `const x = { theme: 'dark' } satisfies Config` → `x.theme` là `'dark'` (literal), không `string`
- Khác annotation (`: Config` sẽ widen) và `as` (bypass check hoàn toàn)
---
## PART 14 – Summary & Completion Criteria
### Core Concepts
1. **Generic identity & inference:** Generic là type-level function; inference dùng unification algorithm
2. **Constraint (`extends` + `keyof`/`typeof`):** Ép type phải thỏa requirements
3. **Conditional & distribution:** `T extends U ? X : Y`; distribution trên union khi T là naked parameter
4. **Mapped & modifiers:** `{ [K in keyof T]?: T[K] }` với `?`, `readonly`
5. **Template literal:** Kết hợp literal types với template string
6. **`infer`:** Extract type từ position cụ thể trong conditional types
7. **`satisfies`:** Check compatibility nhưng giữ literal type
8. **`const` type params:** `const T` để infer readonly tuples/literals
9. **Variance `in`/`out`:** Declaration-site variance annotations (TS 4.7+)
10. **Brand types:** `string & { __brand: 'UserId' }` để prevent primitive obsession
11. **Result/Either:** Discriminated union cho exhaustive error handling
12. **Type-level tests:** `expectTypeOf` (vitest), `tsd`
### Takeaways
- **Type là set:** Mọi type đại diện cho tập hợp values
- **Generic là hàm cấp type:** Nhận type, trả type
- **Erasure có nghĩa runtime validation vẫn cần:** Ở system boundaries (API, DB, user input), dùng zod/io-ts
- **Exhaustiveness là your friend:** Discriminated union + switch với `never` check
- **`satisfies` > `as`:** Giữ literal type nhưng vẫn check
### Checklist tự đánh giá
- [ ] **Viết được Result exhaustiveness:** Implement `Result<T,E>` với `ok/fail/map/mapErr/unwrapOr` và exhaustive switch
- [ ] **Implement typed emitter:** Viết `TypedEventEmitter` với `emit<K extends keyof EventMap>`
- [ ] **Giải thích được TS2589:** Biết tại sao recursive type depth limit và fix với interface
- [ ] **Dùng satisfies thay as:** Thay mọi `as` bằng `satisfies` hoặc explicit annotation
- [ ] **Biết khi nào dừng type-level programming:** Nhận diện khi type complexity quá cao → dùng runtime validation
### Ghi chú tài liệu tham khảo
**Official TypeScript Documentation:**
- [TypeScript Handbook – Generics](https://www.typescriptlang.org/docs/handbook/2/generics.html)
- [TypeScript Handbook – Conditional Types](https://www.typescriptlang.org/docs/handbook/2/conditional-types.html)
- [TypeScript Handbook – Mapped Types](https://www.typescriptlang.org/docs/handbook/2/mapped-types.html)
- [TypeScript Handbook – Template Literal Types](https://www.typescriptlang.org/docs/handbook/2/template-literal-types.html)
- [TypeScript 4.7 – Variance Annotations](https://devblogs.microsoft.com/typescript/announcing-typescript-4-7/#variance-annotations)
**Release Notes:**
- [TypeScript 4.9 – `satisfies` operator](https://devblogs.microsoft.com/typescript/announcing-typescript-4-9/)
- [TypeScript 5.0 – `const` type parameters](https://devblogs.microsoft.com/typescript/announcing-typescript-5-0/#const-type-parameters)
**Engineering Blogs & Repos:**
- [Type Challenges](https://github.com/type-challenges/type-challenges) — Practice advanced type challenges
- [ts-essentials](https://github.com/krzkaczor/ts-essentials) — Essential types collection
- [strictFunctionTypes deep dive](https://github.com/Microsoft/TypeScript-wiki/blob/master/Breaking-Changes.md#strict-function-types)
**Related Lessons:**
- **Lesson 08 (JVM Internals):** Generic type erasure ↔ JVM erasure; variance ↔ `? super`/`? extends`
- **Lesson 10 (Decorators):** `MethodDecorator<T>` dùng conditional/infer types
---
**End of Lesson 09: TypeScript Advanced Types and Generics**
> **Bài tiếp theo:** Lesson 10 – TypeScript Decorators and Metadata Reflection
> **Liên hệ:** Dùng advanced types (conditional, infer) để define decorator signatures type-safe.
