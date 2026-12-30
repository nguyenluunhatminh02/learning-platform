# Lesson 10 — TypeScript Decorators and Metadata Reflection: Kiến trúc khai báo trong thực tiễn production

> **Stage 02 | TypeScript Mastery | Bài 10**
> Bài trước: `stage-02/lesson_09.html` — Advanced Types & Generics
> Bài sau: `stage-03/lesson_11.html` — RESTful API Design Principles
> Ngôn ngữ code: **TypeScript 5.x** (chạy với `ts-node` / `tsc` + Node.js)

---

## PART 1 – Learning Objectives

**Tên bài:** "TypeScript Decorators and Metadata Reflection: Kiến trúc khai báo trong thực tiễn production"

**Module:** TypeScript Mastery (Stage 02 – Backend Engineering Foundations)

**Thời gian ước tính:** 60–75 phút (đọc 30' + lab 35' + assessment 10')

### Mục tiêu học tập (SMART)

Sau bài này, học viên có thể:

1. **Phân biệt** chính xác 4 loại decorator chính (class, method, property/accessor, parameter) và 3 loại phụ (class-extends, accessor getter/setter, parameter trên static/instance method).
2. **Viết được** method/class/property decorator sử dụng `experimentalDecorators` và giải thích được emit `__decorate(...)` của TypeScript.
3. **Phân biệt** Legacy decorator (TypeScript/Babel) với TC39 Stage-3 decorator (metadata, `context` object, thứ tự apply, `Symbol.metadata`).
4. **Sử dụng** `reflect-metadata` để đọc `design:type`, `design:paramtypes`, `design:returntype` — và giải thích tại sao interface bị erasure thành `Object`.
5. **Thiết kế** pipeline cross-cutting (validation / auth / log / rate-limit) kiểu NestJS: decorator ghi metadata → bootstrap scan → router/DI.
6. **Nhận diện** trade-off "magic vs explicit": khi nào decorator giảm boilerplate, khi nào nó trở thành liability cho junior, cold-start, debuggability.

### Prerequisites

- **Bài 09:** Advanced Types & Generics (generics, conditional/mapped types, keyof, infer).
- Closures, Higher-Order Functions, ES2022 class fields.
- Hiểu sơ về Dependency Injection (DI) — không cần biết NestJS, chỉ cần biết "object được tạo bởi container chứ không phải `new`".

### Liên hệ bài trước/sau

- **Bài 09** cho bạn type-level tool (generics, conditional types) → bài này dùng chúng để viết **type-safe decorator factory** (ví dụ `@Validate<T>()`).
- **Bài 11** (RESTful API Design) sẽ dùng `@Controller`, `@Get`, `@Body` của NestJS — tất cả đều xây trên nền decorator + metadata reflection của bài này. Hiểu bài 10 = hiểu *tại sao* NestJS viết được như vậy, thay vì chỉ copy paste.

---

## PART 2 – Problem First

### Tình huống production: 15 route Express và chuỗi incident

Team bạn có một Express API 15 route cho module thanh toán. Mỗi route đều phải:

1. Validate body (email, amount, currency).
2. Check JWT + role `admin`.
3. Log request/response + đo latency.
4. Ghi audit log xuống DB.

Code ban đầu trông như thế này:

```typescript
app.post("/payments/charge", async (req, res) => {
  const start = Date.now();
  try {
    if (!req.user) return res.status(401).json({ error: "Unauthorized" });
    if (req.user.role !== "admin") return res.status(403).json({ error: "Forbidden" });
    if (!req.body.email || typeof req.body.amount !== "number") {
      return res.status(400).json({ error: "Bad request" });
    }
    const result = await chargePayment(req.body);
    await auditLog.write({ action: "payment.charge", userId: req.user.id });
    logger.info("charge", { ms: Date.now() - start });
    res.json(result);
  } catch (err) {
    logger.error("charge failed", err);
    res.status(500).json({ error: "Internal error" });
  }
});
```

**Nhân 15 route** — bạn có 15 khối code gần giống hệt nhau. Và rồi incident xảy ra:

- **Incident #1:** Route `/payments/refund` quên check JWT → leak thông tin thẻ cho anonymous caller. Thời gian phát hiện: 6 giờ.
- **Incident #2:** Route `/payments/subscribe` thiếu validate `amount` → crash 500 khi client gửi `"amount": "one hundred"`. 200 user bị double-charge trước khi rollback.
- **Incident #3:** Audit log ghi ở 12/15 route — 3 route còn lại "quên" thêm vào. Compliance team audit phát hiện, phạt cảnh cáo.

### Câu hỏi Socratic

> "Bạn **không thể sửa thư viện Express**, chỉ có thể sửa code của team. Bạn **bọc** (wrap) handler bằng gì để **không thể nào** quên auth/validate/audit?"

Gợi ý hướng suy nghĩ:

- **Wrapper function:** `withAuth(withValidate(withAudit(handler)))` — hoạt động, nhưng mỗi route phải nhớ gọi đúng thứ tự, và signature wrapper phải khớp.
- **Middleware chain:** `router.post("/x", authMw, validateMw, auditMw, handler)` — tốt hơn, nhưng vẫn phải nhớ gắn middleware đúng cho từng route.
- **Khai báo gắn liền với handler:** `@RequireAuth() @ValidateBody() @Audit() handler()` — decorator. Metadata gắn vào chính method, không thể "quên" vì nó nằm ngay trên đầu hàm.

### Kết luận mở bài

Decorator = **"hàm nhận hàm, trả về hàm"** nhưng có **cú pháp riêng** và **được TypeScript compiler phát hiện ở mức class member**. Nó cho phép bạn chuyển từ **imperative** (gọi wrapper tay) sang **declarative** (khai báo intent ngay tại chỗ).

Liên hệ thực tế bạn đã thấy:

- **NestJS:** `@Controller`, `@Get`, `@Body`, `@UseGuards`.
- **TypeORM:** `@Entity`, `@Column`, `@PrimaryGeneratedColumn`.
- **class-validator:** `@IsEmail`, `@MinLength`, `@IsOptional`.
- **Angular:** `@Component`, `@Injectable`.

Tất cả đều xây trên **cùng một cơ chế**: decorator ghi metadata → framework đọc metadata ở bootstrap → sinh ra router / DI / validator.

---

## PART 3 – Runnable Code First

### Môi trường chạy

Tạo project nhỏ:

```bash
mkdir ts-decorators-10 && cd ts-decorators-10
npm init -y
npm i -D typescript ts-node @types/node
npm i reflect-metadata
npx tsc --init
```

`tsconfig.json` (bắt buộc cho legacy decorator):

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "commonjs",
    "strict": true,
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true,
    "esModuleInterop": true,
    "outDir": "dist"
  }
}
```

> **Quan trọng:** `experimentalDecorators: true` bật **legacy** decorator (TypeScript/Babel). Nếu tắt, TS sẽ dùng **TC39 Stage-3** decorator — semantics khác hoàn toàn, sẽ so sánh ở PART 9.

### Code 1 — Method decorator factory `@Log()`

**File:** `decorator-10-1.ts`

```typescript
import "reflect-metadata";

// Decorator FACTORY: nhận options, trả về decorator thật
function Log(options: { prefix?: string } = {}) {
  const prefix = options.prefix ?? "[LOG]";

  // Decorator thật: nhận (target, propertyKey, descriptor)
  return function (
    target: Object,
    propertyKey: string | symbol,
    descriptor: PropertyDescriptor
  ): PropertyDescriptor {
    const original = descriptor.value as Function;
    const paramTypes =
      Reflect.getMetadata("design:paramtypes", target, propertyKey) ?? [];

    descriptor.value = function (...args: unknown[]) {
      const start = performance.now();
      console.log(`${prefix} call ${String(propertyKey)} with`, args);
      console.log(`${prefix} paramTypes =`, paramTypes.map((t: any) => t?.name));
      try {
        const result = original.apply(this, args);
        // Nếu trả về Promise thì await để log cả latency async
        if (result && typeof (result as any).then === "function") {
          return (result as Promise<unknown>).then(
            (v) => {
              console.log(
                `${prefix}  -> ${String(propertyKey)} ok in ${(performance.now() - start).toFixed(2)}ms`
              );
              return v;
            },
            (err) => {
              console.log(`${prefix}  -> ${String(propertyKey)} threw`, err);
              throw err;
            }
          );
        }
        console.log(
          `${prefix}  -> ${String(propertyKey)} done in ${(performance.now() - start).toFixed(2)}ms`
        );
        return result;
      } catch (err) {
        console.log(`${prefix}  -> ${String(propertyKey)} threw`, err);
        throw err;
      }
    };
    return descriptor;
  };
}

class PaymentService {
  @Log({ prefix: "[PAYMENT]" })
  charge(email: string, amount: number): { ok: boolean } {
    return { ok: amount > 0 };
  }
}

const svc = new PaymentService();
console.log("--- sync ---");
svc.charge("a@b.com", 100);
console.log("--- negative ---");
svc.charge("a@b.com", -5);
```

**Chạy:**

```bash
npx ts-node decorator-10-1.ts
```

**Expected output:**

```
--- sync ---
[PAYMENT] call charge with [ 'a@b.com', 100 ]
[PAYMENT] paramTypes = [ String, Number ]
[PAYMENT]  -> charge done in 0.15ms
{ ok: true }
--- negative ---
[PAYMENT] call charge with [ 'a@b.com', -5 ]
[PAYMENT] paramTypes = [ String, Number ]
[PAYMENT]  -> charge done in 0.05ms
{ ok: false }
```

**Giải thích từng bước:**

1. `@Log({prefix: "[PAYMENT]"})` gọi **factory** → factory trả về decorator function.
2. TypeScript emit: `__decorate([Log({prefix: "[PAYMENT]"})], PaymentService.prototype, "charge", null)`.
3. Decorator nhận 3 tham số:
   - `target`: `PaymentService.prototype` (vì `charge` là instance method).
   - `propertyKey`: `"charge"`.
   - `descriptor`: `PropertyDescriptor` của method — chứa `.value` là hàm gốc.
4. Decorator **thay** `descriptor.value` bằng wrapper → khi gọi `svc.charge(...)`, thực ra đang gọi wrapper.
5. `Reflect.getMetadata("design:paramtypes", ...)` trả về `[String, Number]` nhờ `emitDecoratorMetadata: true` — TS đọc type annotation `email: string, amount: number` và ghi vào metadata lúc compile.

**Cách kiểm tra thêm:**

```typescript
console.log(Reflect.getMetadataKeys(PaymentService.prototype, "charge"));
// => [ 'design:type', 'design:paramtypes', 'design:returntype' ]
```

### Code 2 — Class decorator `@Sealed` + Property decorator `@Required`

**File:** `decorator-10-2.ts`

```typescript
import "reflect-metadata";

// Class decorator: nhận constructor, có thể trả về class mới
function Sealed<T extends { new (...args: any[]): any }>(ctor: T): T {
  Object.freeze(ctor);
  Object.freeze(ctor.prototype);
  return ctor;
}

// Property decorator: ghi tên field cần validate vào metadata của class
const REQUIRED_KEYS = Symbol("requiredKeys");

function Required(target: Object, propertyKey: string | symbol): void {
  const existing: (string | symbol)[] =
    Reflect.getMetadata(REQUIRED_KEYS, target.constructor) ?? [];
  existing.push(propertyKey);
  Reflect.defineMetadata(REQUIRED_KEYS, existing, target.constructor);
}

// Class decorator thứ 2: gắn validator vào constructor
function Validate<T extends { new (...args: any[]): {} }>(ctor: T): T {
  return class extends ctor {
    constructor(...args: any[]) {
      super(...args);
      const keys: (string | symbol)[] =
        Reflect.getMetadata(REQUIRED_KEYS, ctor) ?? [];
      for (const k of keys) {
        if ((this as any)[k] === undefined || (this as any)[k] === null) {
          throw new TypeError(`Field '${String(k)}' is required`);
        }
      }
    }
  } as T;
}

@Sealed
@Validate
class User {
  @Required email!: string;
  @Required name!: string;
  age?: number;

  constructor(data: Partial<User>) {
    Object.assign(this, data);
  }
}

console.log("--- ok ---");
const u = new User({ email: "a@b.com", name: "An" });
console.log(u);

console.log("--- missing name ---");
try {
  new User({ email: "a@b.com" } as any);
} catch (e) {
  console.log("caught:", (e as Error).message);
}

console.log("--- sealed check ---");
try {
  (User as any).prototype.hack = 1;
} catch (e) {
  console.log("frozen:", (e as Error).message);
}
```

**Expected output:**

```
--- ok ---
User { email: 'a@b.com', name: 'An' }
--- missing name ---
caught: Field 'name' is required
--- sealed check ---
frozen: Cannot add property hack, object is not extensible
```

**Điểm quan trọng:**

- **Property decorator KHÔNG nhận giá trị instance** — nó chạy lúc class definition, chưa có object nào được tạo. Nó chỉ nhận `target` (prototype) + `propertyKey`. Muốn validate giá trị, phải đợi đến khi có instance (trong class decorator `@Validate` trên).
- **Thứ tự class decorator:** `@Sealed @Validate` → `Validate` chạy trước (inner), `Sealed` chạy sau (outer). Nếu `Sealed` freeze trước khi `Validate` trả về class mới thì sẽ lỗi — đây là lý do `Sealed` phải chạy **cuối**.

### Code 3 — Method decorator `@Retry(times, delay)` cho async

**File:** `decorator-10-3.ts`

```typescript
import "reflect-metadata";

function Retry(times: number, delayMs: number) {
  return function (
    _target: Object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor
  ): PropertyDescriptor {
    const original = descriptor.value as Function;
    descriptor.value = async function (...args: unknown[]) {
      let lastErr: unknown;
      for (let attempt = 1; attempt <= times; attempt++) {
        try {
          const result = await original.apply(this, args);
          if (attempt > 1) console.log(`  attempt ${attempt} ok`);
          return result;
        } catch (err) {
          lastErr = err;
          console.log(`  attempt ${attempt} failed: ${(err as Error).message}`);
          if (attempt < times) {
            await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }
      throw lastErr;
    };
    return descriptor;
  };
}

class ExternalGateway {
  private calls = 0;

  @Retry(3, 100)
  async callRemote(payload: string): string {
    this.calls++;
    if (this.calls < 3) throw new Error(`transient failure #${this.calls}`);
    return `ok:${payload}`;
  }
}

(async () => {
  const gw = new ExternalGateway();
  const r = await gw.callRemote("hello");
  console.log("result =", r);
})();
```

**Expected output:**

```
  attempt 1 failed: transient failure #1
  attempt 2 failed: transient failure #2
  attempt 3 ok
result = ok:hello
```

**Điểm quan trọng:**

- Wrapper là `async function` → tự động trả về Promise. Nếu method gốc đã async, `await original.apply(...)` hoạt động đúng; nếu method gốc sync, `await` vẫn OK (wrap non-Promise thành Promise).
- **Bẫy phổ biến:** nếu bạn viết `descriptor.value = function(...)` (không async) và method gốc trả Promise mà bạn không `return`, caller sẽ nhận `undefined` → **unhandled rejection**.

### So sánh nhanh: Legacy vs TC39 Stage-3

**Legacy (experimentalDecorators):**

```typescript
function Log(target: any, key: string, desc: PropertyDescriptor) {
  const orig = desc.value;
  desc.value = function (...args: any[]) {
    console.log("call", key);
    return orig.apply(this, args);
  };
  return desc;
}
class A {
  @Log foo() {}
}
```

**TC39 Stage-3 (TS 5.0+, không cần flag):**

```typescript
function Log<T extends (this: any, ...args: any[]) => any>(
  original: T,
  context: ClassMethodDecoratorContext
) {
  return function (this: any, ...args: any[]) {
    console.log("call", String(context.name));
    return original.apply(this, args);
  } as T;
}
class A {
  @Log foo() {}
}
```

Khác biệt cốt lõi:

- Legacy nhận `(target, key, descriptor)` → trả về descriptor mới.
- TC39 nhận `(original, context)` → trả về **hàm thay thế** (hoặc void). `context` chứa `kind`, `name`, `static`, `private`, `access`, `addInitializer()`, `metadata`.
- TC39 **không có parameter decorator** theo kiểu legacy — phải dùng `context.addInitializer` hoặc accessor.
- TC39 dùng `Symbol.metadata` (ES2023) thay vì `reflect-metadata` polyfill.

---

## PART 4 – First Principles Explanation

### Bản chất: Decorator là syntactic sugar của HOF trên class member

Khi bạn viết:

```typescript
@Log()
@Validate()
class User { ... }
```

TypeScript compiler (với `experimentalDecorators: true`) emit ra:

```javascript
let User = class User {};
User = __decorate([Log(), Validate()], User);
```

Helper `__decorate` (do TS sinh ra, nằm đầu mỗi file) làm đúng 1 việc: **gọi từng decorator theo thứ tự**, truyền vào target/property/descriptor, gom kết quả trả về.

Với method có metadata:

```javascript
__decorate([
  Log(),
  __metadata("design:type", Function),
  __metadata("design:paramtypes", [String, Number]),
  __metadata("design:returntype", Object)
], User.prototype, "charge", null);
```

`__metadata` là helper gọi `Reflect.metadata(key, value)` — đây chính là cơ chế `emitDecoratorMetadata` ghi type information vào runtime.

### Lifecycle và thứ tự thực thi

Thứ tự **cố định** (theo spec legacy):

1. **Parameter decorators** (của method, theo thứ tự trái → phải).
2. **Method / accessor decorators** (theo thứ tự khai báo trong source, trái → phải nếu cùng dòng).
3. **Property decorators** (theo thứ tự khai báo).
4. **Class decorators** (cuối cùng, theo thứ tự `@A @B` → B chạy trước, A chạy sau — inner → outer).

Với cùng 1 member có nhiều decorator: áp dụng **từ dưới lên** (gần member nhất chạy trước).

```typescript
@A           // chạy SAU
@B           // chạy TRƯỚC
class X {
  @C           // chạy SAU
  @D           // chạy TRƯỚC
  method(
    @E param1,   // parameter decorators chạy ĐẦU TIÊN
    @F param2
  ) {}
}
```

Thứ tự thực thi thực tế: `E`, `F` → `D`, `C` → `B`, `A`.

### Data flow của metadata

- `Reflect.defineMetadata(key, value, target)` — gắn metadata vào `target` (class constructor hoặc prototype).
- `Reflect.getMetadata(key, target)` — đọc lại.
- Keys chuẩn do TS tự ghi (khi `emitDecoratorMetadata: true`):
  - `design:type` — type của property (String/Number/Boolean/Function/custom class).
  - `design:paramtypes` — mảng type của tham số constructor (method thì dùng key riêng trên prototype+propertyKey).
  - `design:returntype` — type trả về của method.
- **Class-level** metadata lưu trên **constructor** (`target` của class decorator).
- **Member-level** metadata lưu trên **prototype** (instance method) hoặc **constructor** (static method).

### Assumptions và giới hạn

1. **Chạy ở runtime.** Metadata không tồn tại trong type system — bạn không thể `type T = typeof Reflect.getMetadata(...)`.
2. **Interface / type alias bị erasure.** `design:paramtypes` của `constructor(svc: IUser)` sẽ là `[Object]`, không phải `IUser`, vì interface không tồn tại sau compile.
3. **Metadata không cross-realm.** Nếu bạn có 2 bản sao `reflect-metadata` (do bundle duplication), metadata ghi ở bản sao A không đọc được ở B.
4. **Bắt buộc `import "reflect-metadata"` MỘT LẦN ở entry.** Nếu quên, `Reflect.getMetadata` là undefined → crash.
5. **Reference types chỉ resolve được class.** `Date`, `Set`, custom class → OK. Primitive `string` → `String`. Union `string | number` → `Object`.

### Memory / performance

- Mỗi decorator instantiation tạo 1 closure → chi phí nhỏ nhưng nhân lên.
- Benchmark nhanh (Node 20, M2): 1000 decorator factory call + apply ≈ **2–5ms**.
- **Startup cost** là thật: NestJS app với 200 controller + 1500 route, bootstrap scan mất **30–80ms** (tuỳ độ sâu metadata scan).
- **Không dùng decorator cho hot loop.** Decorator chạy 1 lần lúc class load, nhưng wrapper nó sinh ra chạy mỗi lần gọi method → overhead closure + try/catch + metadata read có thể cộng lại.

---

## PART 5 – Deep Technical Exploration

### Kiến trúc register-then-process

Hầu hết framework dùng decorator theo pattern:

1. **Register phase** (lúc module load): decorator gọi `Reflect.defineMetadata(...)` hoặc push vào registry global.
2. **Bootstrap phase** (app khởi động): framework quét toàn bộ class đã đăng ký, đọc metadata, dựng router / DI container / validator.

Ví dụ NestJS:

```typescript
// NestFactory.create(AppModule)
// 1. Import AppModule → import tất controller → decorator @Controller chạy → ghi metadata routes
// 2. MetadataScanner quét prototype, đọc PATH_METADATA, METHOD_METADATA
// 3. RouterExplorer mount vào Express/Fastify
// 4. DI container resolve dependencies qua constructor paramtypes
```

### Data structures

- Metadata storage: thực chất là **2-level Map** `WeakMap<object, Map<string|symbol, any>>` — key là target (constructor/prototype), value là map các metadata key. `reflect-metadata` dùng chính xác cấu trúc này.
- TC39 Stage-3 dùng `context.metadata` — là `Map` gắn vào class, accessible qua `Symbol.metadata` trên constructor.
- Composition `@A @B @C method` = `A(B(C(original)))` — inner chạy trước, outer bọc ngoài. Giống function composition.

### Concurrency và circular import

Decorator chạy **đồng bộ** khi module load. Nhưng:

- **Circular import:** `A.ts` import `B.ts`, `B.ts` import `A.ts`. Khi `A.ts` load, nó import `B.ts` → `B.ts` thấy `A` chưa export xong → nhận `undefined`. Nếu `B.ts` có `@Inject(A)` thì `design:paramtypes` sẽ chứa `undefined` → DI fail.
- **Fix:**
  - `forwardRef(() => A)` — NestJS pattern, delay resolution.
  - Restructure: tách interface/token ra file riêng không circular.
  - Dùng string token `@Inject("A_TOKEN")` thay vì class reference.

### Failure handling

1. **`descriptor.value` undefined** khi `useDefineForClassFields: true` (mặc định TS 5 với target ES2022+) kết hợp legacy property decorator. Nguyên nhân: class field dùng `Object.defineProperty` thay vì assignment → property decorator thấy descriptor rỗng, wrapper ghi lên nhưng sau đó class field overwrite lại → mất validation.
   - **Fix:** set `useDefineForClassFields: false`, hoặc dùng accessor, hoặc chuyển sang TC39 decorator.
2. **Wrapper nuốt lỗi gốc:** nếu catch mà không rethrow, stack trace mất. Luôn `throw err` hoặc wrap với `Error.cause`.
3. **`fn.name` bị mất:** khi replace `descriptor.value` bằng arrow function, `fn.name` thành empty. Fix: gán `Object.defineProperty(wrapper, "name", { value: original.name })`.

### Scalability

- 200+ route: bootstrap scan O(n), nhưng mỗi route có thể có 5–10 decorator → 1000–2000 metadata read. Vẫn < 100ms.
- **Tree-shaking khó:** vì decorator có side-effect lúc module load, bundler không thể biết class có được dùng hay không → toàn bộ file phải include. Giải pháp: chuyển sang "annotation-as-data" (registry JSON/codegen) hoặc dùng TC39 decorator với `context.addInitializer` để delay side-effect.

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Từ source TS đến router được mount

```mermaid
flowchart LR
    A[Source TS<br/>@Controller @Get] --> B[tsc compile<br/>experimentalDecorators]
    B --> C[JS emit<br/>__decorate helpers]
    C --> D[Module load<br/>decorator fns chạy]
    D --> E[Reflect.defineMetadata<br/>ghi route/param info]
    E --> F[NestFactory.create<br/>scan modules]
    F --> G[MetadataScanner<br/>đọc PATH/METHOD]
    G --> H[RouterExplorer<br/>mount Express routes]
```

**Đọc gì từ sơ đồ này:**

- Decorator chỉ là **phase 1** (register). Framework chỉ thực sự "hiểu" metadata ở **phase 2** (bootstrap).
- Nếu bạn skip `import "reflect-metadata"`, phase 4 crash → phase 5–8 không chạy.
- Side-effect xảy ra ở phase 3 (module load) — đây là lý do tree-shaking khó.

### Sơ đồ 2 — Thứ tự thực thi decorator

```mermaid
sequenceDiagram
    participant TS as tsc compiler
    participant RT as Runtime
    participant P as Property dec
    participant M as Method dec
    participant C as Class dec
    participant I as Instance

    TS->>RT: emit __decorate calls
    RT->>P: 1. Property decorators (khai báo trước → chạy trước)
    P->>RT: ghi metadata REQUIRED_KEYS
    RT->>M: 2. Method decorators (left→right)
    M->>RT: wrap descriptor.value
    RT->>C: 3. Class decorators (inner→outer)
    C->>RT: trả về constructor mới (hoặc mutate)
    Note over RT,I: Sau đó, khi new User()...
    I->>RT: constructor chạy
    RT->>I: inject paramtypes (đọc design:paramtypes)
```

**Đọc gì từ sơ đồ này:**

- Property decorator chạy **trước** method và class — nhưng chưa có instance, nên chỉ ghi metadata, không validate giá trị.
- Class decorator có thể **trả về class mới** (thay thế constructor) — đây là cách `@Validate` gắn validation hook.
- DI injection xảy ra **sau** tất cả decorator, khi instance được tạo.

### Sơ đồ 3 — Legacy vs TC39 Stage-3

```mermaid
flowchart TD
    subgraph Legacy[Legacy - experimentalDecorators]
        L1[TS emit __decorate] --> L2[reflect-metadata polyfill]
        L2 --> L3[design:type / paramtypes / returntype]
        L3 --> L4[NestJS / TypeORM / class-validator]
        L4 --> L5[Bootstrap scan metadata]
    end

    subgraph TC39[TC39 Stage 3 - native]
        T1[No flag needed] --> T2[context object<br/>kind/name/static/addInitializer]
        T2 --> T3[Symbol.metadata<br/>ES2023 standard]
        T3 --> T4[Framework mới<br/>không cần polyfill]
    end

    Legacy -.- TC39 : khác semantics<br/>không tương thích
```

**Đọc gì từ sơ đồ này:**

- Legacy **phụ thuộc polyfill** (`reflect-metadata`) và TS-specific emit.
- TC39 **native** — không cần flag, không cần polyfill, nhưng ecosystem (NestJS, TypeORM) chưa migrate.
- **Không trộn 2 chế độ** trong 1 project — semantics khác nhau, decorator cùng tên sẽ nhận tham số khác nhau.

### Sơ đồ 4 — Pipeline request với cross-cutting decorators

```mermaid
flowchart TD
    REQ[HTTP POST /payments/charge] --> GW[API Gateway]
    GW --> CTRL[Controller method<br/>@Post @RequireAuth @ValidateBody @RateLimit @Audit]

    subgraph Pipeline[Middleware chain theo thứ tự decorator]
        direction TB
        D1[@RequireAuth<br/>check JWT + role]
        D2[@ValidateBody<br/>schema validation]
        D3[@RateLimit 100/1m<br/>Redis counter]
        D4[@Audit<br/>pre-handler log]
        D5[Handler<br/>chargePayment]
        D6[@Audit<br/>post-handler log]
    end

    CTRL --> D1
    D1 -->|pass| D2
    D2 -->|pass| D3
    D3 -->|pass| D4
    D4 --> D5
    D5 --> D6
    D6 --> RES[HTTP 200]

    D1 -->|fail| E401[401]
    D2 -->|fail| E400[400]
    D3 -->|fail| E429[429]
    D5 -->|throw| E500[500]
```

**Đọc gì từ sơ đồ này:**

- Thứ tự decorator **quyết định thứ tự middleware** — `@RequireAuth` phải nằm ngoài (áp dụng trước) `@ValidateBody` để không validate request chưa authenticated (tránh leak info qua error message).
- Audit log bao quanh handler (pre + post) → ghi được cả latency và status.
- Mỗi decorator là 1 guard/middleware — framework đọc metadata và dựng chain tự động.

---

## PART 7 – Real-World Engineering

### Case chính: Payment service Node/TS

**File:** `payments.controller.ts`

```typescript
import "reflect-metadata";
import { Controller, Post, Body } from "@nestjs/common";
import { RequireAuth } from "./guards/require-auth.decorator";
import { ValidateBody } from "./pipes/validate-body.decorator";
import { RateLimit } from "./guards/rate-limit.decorator";
import { AuditLog } from "./interceptors/audit-log.decorator";
import { ChargeDto } from "./dto/charge.dto";

@Controller("payments")
export class PaymentsController {
  @Post("charge")
  @RequireAuth({ roles: ["admin"] })
  @ValidateBody(ChargeDto)
  @RateLimit({ max: 100, window: "1m" })
  @AuditLog("payment.charge")
  async charge(@Body() dto: ChargeDto) {
    return this.paymentService.charge(dto);
  }
}
```

**Mỗi decorator ghi gì vào metadata:**

| Decorator | Metadata key | Value | Dùng khi nào |
|---|---|---|---|
| `@Controller("payments")` | `PATH_METADATA` | `"/payments"` | Bootstrap dựng route prefix |
| `@Post("charge")` | `METHOD_METADATA` + `PATH_METADATA` | `POST`, `"/charge"` | RouterExplorer mount `POST /payments/charge` |
| `@RequireAuth({roles})` | `GUARDS_METADATA` | `[RequireAuthGuard]` | Router tạo middleware chain, guard chạy đầu |
| `@ValidateBody(ChargeDto)` | `PIPE_METADATA` | `[ValidationPipe]` | Pipe chạy sau guard, trước handler |
| `@RateLimit` | `GUARDS_METADATA` | `[RateLimitGuard]` | Guard đọc Redis counter |
| `@AuditLog` | `INTERCEPTORS_METADATA` | `[AuditInterceptor]` | Interceptor bọc handler (pre + post) |

**Data flow 1 request:**

1. HTTP `POST /payments/charge` → Express router → NestJS dispatcher.
2. **RequireAuthGuard** đọc `request.headers.authorization`, verify JWT, check `role ∈ ["admin"]`. Fail → 401/403, không vào handler.
3. **ValidationPipe** đọc `design:paramtypes` của method, biết param 0 là `ChargeDto`. Dùng `class-validator` validate `dto`. Fail → 400 kèm danh sách lỗi.
4. **RateLimitGuard** đọc Redis `rate:userId:minute`, nếu > 100 → 429.
5. **AuditInterceptor** before: ghi `{action: "payment.charge.start", userId, ts}`.
6. Handler chạy → gọi payment gateway → trả kết quả.
7. **AuditInterceptor** after: ghi `{action: "payment.charge.done", status, latencyMs}`.

### Case phụ 1: E-commerce high-traffic

```typescript
@Post("checkout")
@CacheTTL(30)              // Redis cache response 30s cho idempotent GET
@IdempotencyKey("x-idem")  // chống double-charge: check key trước khi chạy
@ValidateBody(CheckoutDto)
async checkout(@Body() dto: CheckoutDto) { ... }
```

- `@CacheTTL` ghi `CACHE_TTL_METADATA = 30` → interceptor check Redis cache trước, hit → trả ngay không vào handler.
- `@IdempotencyKey` đọc header `x-idem-key`, check Redis `idem:<key>` → nếu có → trả kết quả cũ, không chạy lại handler. Liên hệ bài 11 (REST idempotency).

### Case phụ 2: ORM mapping mini (giống TypeORM)

```typescript
@Entity("users")
class User {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 255 })
  email!: string;

  @Column({ default: 0 })
  balance!: number;
}
```

- `@Entity` ghi `ENTITY_METADATA = { tableName: "users" }` lên constructor.
- `@Column` ghi `COLUMN_METADATA` lên prototype, key = propertyKey, value = options.
- Bootstrap: `RepositoryFactory` đọc metadata → sinh SQL `CREATE TABLE users (id SERIAL PRIMARY KEY, email VARCHAR(255), balance INT DEFAULT 0)`.

### Production concerns

- **Cold start serverless:** scan 200 controller mất 30–80ms → với Lambda 128MB, cold start tổng có thể lên 400–800ms. Giải pháp: precompute metadata ở build time (codegen), hoặc dùng `@nestjs/core` lazy-module loading.
- **Thứ tự cross-cutting:** auth trước validate trước rate-limit trước audit. Sai thứ tự → leak thông tin qua error message (validate trước auth → attacker biết field nào sai dù chưa login).

---

## PART 8 – Failure Scenarios

### 1. Quên bật `experimentalDecorators`

**Triệu chứng:** TS báo lỗi `Decorators are not valid here` hoặc emit ra code TC39-style mà framework không đọc được.

**Root cause:** `tsconfig.json` thiếu `"experimentalDecorators": true`.

**Phát hiện:** CI nên có test `tsc --noEmit` + check flag. Hoặc đơn giản: grep tsconfig trong pre-commit hook.

**Xử lý:**

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

### 2. Thiếu `emitDecoratorMetadata` → NestJS "Cannot resolve dependency"

**Triệu chứng:** `NestFactory.create` throw `ERROR [ExceptionHandler] Nest can't resolve dependencies of AuthService (?). Please make sure that the argument at index [0] is available in the current context.`

**Root cause:** `design:paramtypes` không được ghi → NestJS đọc constructor paramtypes thấy `[]` → không biết inject gì.

**Phát hiện:** `console.log(Reflect.getMetadata("design:paramtypes", AuthService))` → `undefined`.

**Xử lý:** Bật `emitDecoratorMetadata: true`. Nếu vẫn fail, check xem class có bị bundle thành minified name không (production build đôi khi mất class name → paramtypes thành `Object`).

### 3. Inject interface → paramtypes = Object → DI fail

**Triệu chứng:**

```typescript
class AuthService {
  constructor(private repo: IUserRepository) {}  // IUserRepository là interface
}
```

NestJS throw: "Cannot resolve dependencies of AuthService".

**Root cause:** Interface bị erasure khi compile → `design:paramtypes` = `[Object]`. NestJS không biết inject class nào cho `Object`.

**Phát hiện:** `Reflect.getMetadata("design:paramtypes", AuthService)` → `[Object]`.

**Xử lý (3 cách):**

- **Dùng class thay vì interface** cho token: `class IUserRepository {}` (empty class) + `@Injectable()`.
- **Dùng string token:** `@Inject("IUserRepository")` + `providers: [{ provide: "IUserRepository", useClass: SqlUserRepo }]`.
- **Dùng InjectionToken** (NestJS): `const IUserRepository = Symbol("IUserRepository")`.

### 4. `useDefineForClassFields: true` + legacy property decorator → mất validation

**Triệu chứng:** `@Required` decorator không chạy, field thiếu vẫn pass.

**Root cause:** TS 5 với target ES2022+ mặc định `useDefineForClassFields: true`. Class field `email!: string` được define bằng `Object.defineProperty` SAU khi property decorator chạy → decorator ghi metadata bị overwrite.

**Phát hiện:** check `tsconfig.json`, hoặc debug: log trong property decorator thấy chạy, nhưng metadata bị mất khi đọc lại ở class decorator.

**Xử lý (3 phương án):**

- Set `"useDefineForClassFields": false` trong tsconfig (quick fix).
- Dùng **accessor decorator** (`@Required` trên getter/setter) thay vì property.
- Chuyển sang **TC39 Stage-3 decorator** (native, không bị vấn đề này).

### 5. Circular import → metadata chưa ghi xong

**Triệu chứng:** `design:paramtypes` chứa `undefined` thay vì class reference.

**Root cause:** `A.ts` import `B.ts`, `B.ts` import `A.ts`. Khi `A.ts` decorator chạy, `B` chưa export → nhận `undefined`.

**Phát hiện:** `console.log(Reflect.getMetadata("design:paramtypes", A))` → `[undefined]`.

**Xử lý:**

- `forwardRef(() => B)` trong `@Inject`.
- Tách interface/token ra file `tokens.ts` không circular.
- Restructure module dependency graph (DDD: dependency rule → inner không import outer).

### 6. Double-register khi HMR / module reload

**Triệu chứng:** Route `/payments/charge` bị register 2 lần → Express warning "Cannot set headers after they are sent" hoặc duplicate audit log.

**Root cause:** HMR (hot module replacement) re-import module → decorator chạy lại → push vào registry global 1 lần nữa.

**Phát hiện:** log registry size sau mỗi reload → tăng dần.

**Xử lý:** Registry phải idempotent — dùng `Set` hoặc `Map.set(key, value)` thay vì `Array.push`. Hoặc clear registry trước khi re-scan.

### 7. Security: sai thứ tự decorator → auth bypass

**Triệu chứng:** Route `/admin/users` trả về data dù không có JWT.

**Root cause:** Developer viết `@ValidateBody() @RequireAuth()` — validate chạy trước, fail với 400 trước khi auth check. Attacker gửi body sai → nhận 400 (không cần auth). Nhưng nếu validate pass với body rỗng, handler chạy mà chưa check auth.

**Phát hiện:** Audit log thấy request không có userId nhưng vẫn vào handler.

**Xử lý:**

- Quy ước team: **auth LUÔN nằm ngoài cùng** (viết trước, áp dụng cuối cùng theo thứ tự inner→outer, nhưng framework NestJS đọc theo thứ tự reverse nên thực tế auth chạy trước).
- Viết ESLint rule `no-decorator-order` enforce thứ tự.
- Integration test: request không có JWT → 401, KHÔNG phải 400/500.

### 8. Async wrapper không await → unhandled rejection

**Triệu chứng:** Process crash với `UnhandledPromiseRejection`, nhưng test pass.

**Root cause:** Decorator trả về wrapper sync, method gốc async, wrapper gọi `original.apply(this, args)` nhưng không `return` → Promise gốc không ai catch.

**Phát hiện:** chạy với `node --unhandled-rejections=strict`.

**Xử lý:**

```typescript
descriptor.value = async function (...args: any[]) {
  return await original.apply(this, args);  // LUÔN return + await
};
```

Hoặc nếu muốn giữ sync khi method sync:

```typescript
descriptor.value = function (...args: any[]) {
  const result = original.apply(this, args);
  if (result instanceof Promise) {
    return result.catch((err) => { /* handle */ throw err; });
  }
  return result;
};
```

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — 5 cách xử lý cross-cutting concerns

| Solution | Ưu điểm | Nhược điểm | Complexity | Performance | Operational cost | Khi nào dùng |
|---|---|---|---|---|---|---|
| **(A) Decorator + reflect-metadata** (NestJS-style) | Declarative, gắn liền với member, framework tự dựng pipeline | Magic, khó debug, startup cost, phụ thuộc TS flags | Medium-High | Startup +30–80ms, per-request +0.1ms | Cần docs + lint rule | App lớn, team senior, dùng NestJS/TypeORM |
| **(B) Explicit wrapper/HOF** (`withAuth(withValidate(handler))`) | Dễ debug, không magic, không phụ thuộc TS | Boilerplate, dễ quên wrapper, signature phức tạp | Low | Không startup cost, per-request tương đương | Low | App nhỏ, team junior, cần debug nhanh |
| **(C) Config-as-data** (registry JSON / codegen) | Explicit, tree-shakeable, test được | Tách biệt code và config, sync risk | Medium | Không startup cost (precomputed) | Cần codegen step | Microservice, serverless cold-start nhạy cảm |
| **(D) TC39 Stage-3 native decorators** | Chuẩn ES tương lai, không cần polyfill, semantics sạch | Ecosystem chưa support (NestJS/TypeORM vẫn legacy) | Medium | Tương đương legacy | Cần TS 5+, migrate cost | Lib mới, không phụ thuộc framework legacy |
| **(E) Compile-time codegen** (babel plugin, ts-patch, tsc-alias) | Zero runtime cost, tree-shakeable | Phức tạp build, khó debug, phụ thuộc toolchain | High | Không runtime overhead | High (maintain plugin) | Extreme perf, large monorepo |

### Bảng 2 — Legacy vs TC39 Stage-3 chi tiết

| Tiêu chí | Legacy (`experimentalDecorators`) | TC39 Stage-3 (native) |
|---|---|---|
| **Metadata API** | `reflect-metadata` polyfill, `Reflect.defineMetadata` | `context.metadata` (Map), `Symbol.metadata` |
| **Thứ tự apply** | Inner → outer (gần member nhất chạy trước) | Tương tự, nhưng với `addInitializer` có thể delay |
| **Parameter decorator** | Có, nhận `(target, key, index)` | Có với `context.kind === "parameter"` nhưng semantics khác |
| **Class decorator return** | Có thể trả về class mới thay thế | Cũng trả về class mới, nhưng qua `context.addInitializer` |
| **Tương thích NestJS/TypeORM** | ✅ Default | ❌ Chưa support (2026) |
| **Bundle size** | +2KB (`reflect-metadata`) | 0 (native) |
| **TS flag** | `experimentalDecorators: true` | Không cần flag (TS 5+) |
| **Property decorator với class fields** | Broken với `useDefineForClassFields: true` | Hoạt động đúng |
| **Tương lai ES** | Không thành chuẩn | Sẽ thành ES standard |

### Khuyến nghị 2026

- **Production dùng NestJS/TypeORM:** vẫn legacy. Không migrate sang TC39 cho đến khi framework upgrade.
- **Lib mới, không phụ thuộc framework:** cân nhắc TC39 để future-proof.
- **KHÔNG trộn 2 chế độ** trong 1 project — semantics khác nhau, decorator cùng tên sẽ nhận tham số khác nhau.
- **App serverless cold-start nhạy cảm:** cân nhắc config-as-data (C) hoặc codegen (E) để loại startup scan.

---

## PART 10 – Hands-on Labs

### Lab 1 (medium) — Mini Validation Framework bằng Decorator

**Problem:** Thay vì validate thủ công `if (!email) throw`, bạn muốn viết:

```typescript
class User {
  @IsEmail
  email!: string;

  @MinLength(3)
  name!: string;

  @IsOptional
  @IsString
  nickname?: string;
}

const u = validate(new User({ email: "abc" }));  // throw ValidationError
```

**Requirements:**

- Property decorator `@IsEmail`, `@MinLength(n)`, `@IsString`, `@IsOptional`.
- Class decorator `@Validate` gắn validator vào constructor (throw `ValidationError` với mảng errors khi `new`).
- Custom message optional: `@MinLength(3, { message: "too short" })`.
- Gom lỗi nhiều field (không fail-fast).

**Starter code:** `lab1-starter.ts`

```typescript
import "reflect-metadata";

const VALIDATION_RULES = Symbol("validationRules");

type Rule = {
  propertyKey: string;
  kind: "email" | "minLength" | "string";
  args?: any;
  message?: string;
};

// TODO 1: Property decorator factories
export function IsEmail(target: any, propertyKey: string | symbol): void {
  // TODO: push rule { kind: "email" } vào metadata VALIDATION_RULES
}

export function MinLength(n: number, opts?: { message?: string }) {
  return function (target: any, propertyKey: string | symbol): void {
    // TODO: push rule { kind: "minLength", args: n, message }
  };
}

export function IsString(target: any, propertyKey: string | symbol): void {
  // TODO: push rule { kind: "string" }
}

export function IsOptional(target: any, propertyKey: string | symbol): void {
  // TODO: mark propertyKey as optional trong metadata
}

// TODO 2: Class decorator @Validate
class ValidationError extends Error {
  constructor(public errors: string[]) {
    super(errors.join("; "));
  }
}

export function Validate<T extends { new (...args: any[]): {} }>(ctor: T): T {
  // TODO: trả về class extends ctor, trong constructor:
  // 1. Đọc VALIDATION_RULES từ metadata
  // 2. Iterate rules, check value trên this
  // 3. Nếu có lỗi, throw ValidationError với tất cả errors
  return class extends ctor {
    constructor(...args: any[]) {
      super(...args);
      // TODO implement
    }
  } as T;
}

// Test cases
@Validate
class User {
  @IsEmail
  email!: string;

  @MinLength(3)
  name!: string;

  @IsOptional
  @IsString
  nickname?: string;

  constructor(data: Partial<User>) {
    Object.assign(this, data);
  }
}

// Case 1: pass
console.log(new User({ email: "a@b.com", name: "An" }));

// Case 2: fail email
try {
  new User({ email: "abc", name: "An" } as any);
} catch (e) {
  console.log("case 2:", (e as ValidationError).errors);
}

// Case 3: fail type (name = 123)
try {
  new User({ email: "a@b.com", name: 123 } as any);
} catch (e) {
  console.log("case 3:", (e as ValidationError).errors);
}

// Case 4: optional missing → pass
console.log(new User({ email: "a@b.com", name: "An" }));

// Case 5: multiple errors
try {
  new User({ email: "abc", name: "A" } as any);
} catch (e) {
  console.log("case 5:", (e as ValidationError).errors);
}
```

**Expected output:**

```
User { email: 'a@b.com', name: 'An' }
case 2: [ 'email is not valid' ]
case 3: [ 'name must be a string' ]
User { email: 'a@b.com', name: 'An' }
case 5: [ 'email is not valid', 'name must be at least 3 characters' ]
```

**Acceptance criteria:**

- [ ] 5 test cases trên pass.
- [ ] Không dùng `any` trong implementation (chỉ dùng trong test data).
- [ ] `ValidationError.errors` là mảng, không fail-fast.
- [ ] Extension (optional): thêm `@IsArray`, `@ValidateNested` cho property là class khác.

---

### Lab 2 (hard, production-like) — Route Pipeline mini-NestJS

**Problem:** Xây dựng mini-framework:

```typescript
@Controller("/users")
class UserController {
  @Get("/:id")
  @Use(AuthGuard)
  getUser(@Param("id") id: string) {
    return { id, name: "An" };
  }

  @Post("/")
  @Use(AuthGuard)
  @Use(BodyValidator)
  createUser(@Body() body: any) {
    return { created: true, ...body };
  }
}

// Bootstrap
const app = bootstrap([UserController]);
app.listen(3000);
```

**Requirements:**

- `@Controller(prefix)`, `@Get(path)`, `@Post(path)`, `@Use(guard)`, `@Param(key)`, `@Body()`.
- `bootstrap(controllers)` scan metadata, tạo Express router thật.
- Thứ tự middleware: AuthGuard chạy trước BodyValidator.
- Error handler tập trung (401/400/500).
- Không double-register khi import module 2 lần.

**Starter code:** `lab2-starter.ts`

```typescript
import "reflect-metadata";
import express, { Request, Response, NextFunction } from "express";

// Metadata keys
const CTRL_PREFIX = Symbol("ctrl:prefix");
const ROUTES = Symbol("routes");
const GUARDS = Symbol("guards");

type RouteDef = {
  method: "get" | "post";
  path: string;
  propertyKey: string;
};

// TODO 1: Decorators
export function Controller(prefix: string) {
  return function (target: any) {
    Reflect.defineMetadata(CTRL_PREFIX, prefix, target);
  };
}

export function Get(path: string) {
  return function (target: any, propertyKey: string) {
    // TODO: push { method: "get", path, propertyKey } vào ROUTES metadata
  };
}

export function Post(path: string) {
  return function (target: any, propertyKey: string) {
    // TODO: push { method: "post", path, propertyKey }
  };
}

type Guard = (req: Request) => Promise<void> | void;  // throw để reject

export function Use(guard: Guard) {
  return function (target: any, propertyKey: string) {
    // TODO: push guard vào GUARDS metadata của method
  };
}

// TODO 2: Bootstrap
export function bootstrap(controllers: any[]): express.Express {
  const app = express();
  app.use(express.json());

  for (const Ctrl of controllers) {
    const prefix: string = Reflect.getMetadata(CTRL_PREFIX, Ctrl);
    const routes: RouteDef[] = Reflect.getMetadata(ROUTES, Ctrl.prototype) ?? [];
    const instance = new Ctrl();

    for (const route of routes) {
      const guards: Guard[] = Reflect.getMetadata(GUARDS, Ctrl.prototype, route.propertyKey) ?? [];
      const fullPath = prefix + route.path;

      // TODO: mount route vào app[route.method](fullPath, ...)
      // Handler: chạy guards theo thứ tự, nếu pass thì gọi instance[route.propertyKey]
      // Catch guard throw → 401/400 tương ứng
      // Catch handler throw → 500
    }
  }

  return app;
}

// Test
@Controller("/users")
class UserController {
  @Get("/:id")
  @Use(async (req) => {
    if (!req.headers.authorization) throw Object.assign(new Error("Unauthorized"), { status: 401 });
  })
  getUser(req: Request) {
    return { id: req.params.id, name: "An" };
  }

  @Post("/")
  @Use(async (req) => {
    if (!req.headers.authorization) throw Object.assign(new Error("Unauthorized"), { status: 401 });
  })
  @Use(async (req) => {
    if (!req.body.email) throw Object.assign(new Error("email required"), { status: 400 });
  })
  createUser(req: Request) {
    return { created: true, ...req.body };
  }
}

const app = bootstrap([UserController]);
app.listen(3000, () => console.log("listening on 3000"));
```

**Test cases (dùng `curl` hoặc `supertest`):**

1. `GET /users/42` không có header → 401.
2. `GET /users/42` với `Authorization: Bearer x` → 200 `{"id":"42","name":"An"}`.
3. `POST /users` không auth → 401.
4. `POST /users` có auth, body rỗng → 400.
5. `POST /users` có auth, body `{"email":"a@b.com"}` → 200 `{"created":true,"email":"a@b.com"}`.
6. Import `UserController` 2 lần → chỉ register 1 lần (không duplicate route).

**Acceptance criteria:**

- [ ] 6 test cases trên pass.
- [ ] `npm test` (dùng supertest) pass.
- [ ] Boot < 50ms cho 50 route (benchmark).
- [ ] Extension (optional): thêm `@HttpCode(201)`, `@Throttle(10, "1m")`.

---

### Lab 3 (medium) — Debug production: fix 3 decorator bug có sẵn

**Problem:** File `buggy.ts` có 3 bug decorator. Bạn phải:

1. Reproduce mỗi bug bằng test.
2. Fix.
3. Viết postmortem ngắn (root cause + cách phòng ngừa).

**Bug 1:** Thiếu `emitDecoratorMetadata` → NestJS-style DI fail.

**Bug 2:** Property decorator mất giá trị do `useDefineForClassFields: true`.

**Bug 3:** Circular import → `design:paramtypes` chứa `undefined`.

**Starter code:** `lab3-buggy.ts` (3 file circular: `a.ts`, `b.ts`, `main.ts`)

```typescript
// a.ts
import { B } from "./b";
import { Injectable } from "./di";

@Injectable
export class A {
  constructor(public b: B) {}
}

// b.ts
import { A } from "./a";
import { Injectable } from "./di";

@Injectable
export class B {
  constructor(public a: A) {}
}

// main.ts
import "reflect-metadata";
import { A } from "./a";
import { B } from "./b";

console.log(Reflect.getMetadata("design:paramtypes", A));
// Expected: [B]
// Actual: [undefined]  ← BUG 3
```

**Tasks:**

1. Chạy `npx ts-node main.ts` → reproduce bug 3.
2. Fix bằng `forwardRef`.
3. Viết postmortem 3–5 câu cho mỗi bug.

**Acceptance criteria:**

- [ ] 3 test pass sau fix.
- [ ] Postmortem cho mỗi bug: root cause (1 câu), fix (1 câu), phòng ngừa (1 câu).

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer

- Viết đúng semantics decorator, đọc được emit của tsc (`__decorate`, `__metadata`).
- Fix được metadata bug (thiếu flag, circular import, interface erasure).
- Dùng decorator trong 1 module nhỏ (validation, logging).
- **Biết khi nào KHÔNG dùng:** hot path, team junior chưa trained, app nhỏ không cần framework.

### Staff Engineer

- **Design pipeline có thứ tự deterministic:** quy ước team về thứ tự decorator (auth → validate → rate-limit → audit), enforce bằng ESLint custom rule.
- **Chọn legacy vs TC39 cho codebase lớn:** đánh giá migration cost, dual-run period, test parity. Lên kế hoạch 6–12 tháng nếu cần migrate.
- **Performance budget cold-start:** đo bootstrap time, set SLA (ví dụ < 200ms cho 500 route), tối ưu bằng lazy-module hoặc codegen nếu vượt.
- **Metadata-as-data:** coi metadata là data có thể test được — viết unit test đọc metadata keys, không chỉ integration test.
- **Eslint-plugin cấm side-effect ngoài registry:** decorator chỉ được gọi `Reflect.defineMetadata`, không được gọi DB/network.

### Principal Engineer

- **Decorator là framework contract:** dùng NestJS nghĩa là accept NestJS way — ảnh hưởng hiring (candidate phải biết NestJS), lock-in (migrate sang Fastify khó), risk khi upgrade TS major (NestJS có thể lag sau TC39 transition).
- **Chuẩn nội bộ (naming convention):** `@Xxx` cho decorator, metadata keys đặt ở đâu (trong decorator file hay central `metadata-keys.ts`), testing policy (mỗi decorator phải có unit test đọc metadata).
- **Trade-off "magic" vs "explicit":** decorator giảm boilerplate nhưng tăng barrier cho junior. Onboarding docs phải giải thích "decorator X làm gì, ghi metadata nào, framework đọc ở đâu".
- **Build vs buy internal framework:** nếu team có 10+ microservice cùng cần pipeline giống nhau, build internal lib (wrapper quanh NestJS hoặc custom). Nếu chỉ 1–2 service, dùng NestJS trực tiếp.
- **Ảnh hưởng đa-team:** platform team cấp decorator lib, product team consume. Versioning + changelog phải rõ: breaking change trong decorator = breaking change cho 10 team.
- **Quyết định chiến lược:** "Chúng ta có nên dùng decorator cho tất cả cross-cutting không?" — câu trả lời phụ thuộc vào: quy mô team, thời gian training, cold-start SLA, chiến lược upgrade TS.

### Câu hỏi ra quyết định (không có checklist cứng)

- **Velocity ngắn hạn vs maintainability dài hạn:** decorator cho bạn ship nhanh hôm nay, nhưng nợ kỹ thuật mai sau. Team có discipline để trả nợ không?
- **Magic vượt kiểm soát:** khi nào decorator trở thành "black box" mà không ai trong team hiểu? Nếu câu trả lời là "6 tháng sau khi author nghỉ việc", đó là risk.
- **Framework lock-in:** NestJS decorator không dùng được ở Fastify/Hono. Bạn có chấp nhận điều này không?

---

## PART 12 – Knowledge Assessment

> **Không hiện đáp án.** Tự trả lời, sau đó đối chiếu với nguồn tham khảo hoặc thảo luận với mentor.

### 5 câu hiểu biết

1. Vì sao property decorator không nhận giá trị instance, và cách bù (dùng `design:type` vs setter validation)?
2. Sắp xếp đúng thứ tự thực thi: `@A` (class), `@B` (method m1), `@C` (parameter), `@D` (property). Giải thích.
3. Phân biệt `reflect-metadata` và `Symbol.metadata` (TC39) — cái nào cần polyfill?
4. Tại sao inject interface fail còn inject class thì không (type erasure → paramtypes = Object)?
5. `@Sealed` trả về `Object.freeze(constructor)` — ảnh hưởng subclass thế nào, kiểm chứng ra sao?

### 3 câu phân tích tình huống

1. **Upgrade TS 5, bật `useDefineForClassFields`** → `@Required` không chạy. Root cause + 3 phương án fix kèm rủi ro mỗi phương án.
2. **Cold start 800ms** sau khi thêm 30 route decorator. Bottleneck là gì? Cách đo (clinic.js / `--cpu-prof`) và tối ưu.
3. **Incident payment bypass auth** do `@RequireAuth` đặt sai relative `@Public`. Phân tích thứ tự guard, viết test chống regression.

### 2 bài thiết kế hệ thống

1. **Library internal "audit + rate limit" cross-cutting** cho 10 microservice Node/TS. Thiết kế:
   - API decorator (signature, options).
   - Registry (cấu trúc data, nơi lưu).
   - Config (per-service override).
   - Rollout gradual (feature flag).
   - Metrics per decorator (Prometheus).
   - Chống double-register khi HMR.
2. **Kế hoạch migrate codebase từ legacy sang TC39** (hoặc wrapper explicit):
   - Inventory (bao nhiêu file, bao nhiêu decorator).
   - Codemod (dùng jscodeshift hay ts-morph).
   - Dual-run period (chạy 2 hệ song song).
   - Test parity (integration test trước/sau).
   - Risk matrix (what could go wrong).

### 1 bài tổng hợp

Từ problem PART 2 (15 route Express với auth/validate/audit), viết đề xuất kiến trúc hoàn chỉnh:

- Danh sách decorator cần thiết (tên, signature, metadata ghi gì).
- Pipeline thực thi (thứ tự, error handling).
- Test strategy (unit test metadata, integration test pipeline, E2E test route).
- Monitoring (metrics gì, alert gì).
- Lập luận trade-off so với wrapper explicit (`withAuth(withValidate(handler))`).

**Tiêu chí chấm:**

- Đúng semantics decorator (không nhầm legacy/TC39).
- Có test strategy cụ thể (không chỉ "viết test").
- Có rollout plan (không big-bang).
- Có failure handling (timeout, circuit breaker, fallback).

---

## PART 13 – Flashcards

**Q1. Decorator factory khác decorator thường?**
A1. Factory nhận options, trả về hàm decorator thật. Ví dụ: `@Log()` (factory) vs `@Sealed` (decorator thường).

**Q2. Signature của method decorator?**
A2. `(target: Object, propertyKey: string | symbol, descriptor: PropertyDescriptor) => PropertyDescriptor | void`.

**Q3. `design:paramtypes` chứa gì?**
A3. Mảng constructor tham số (class reference). Interface → `Object`. Primitive → wrapper class (`String`, `Number`).

**Q4. `@A @B` cùng method, thứ tự thực thi?**
A4. `B` chạy trước (inner), `A` chạy sau (outer). Kết quả: `A(B(original))`.

**Q5. Class decorator trả về constructor mới, điều kiện giữ DI?**
A5. Copy metadata (`Reflect.defineMetadata` từ class cũ sang mới) + `setPrototypeOf` để giữ inheritance chain.

**Q6. `reflect-metadata` làm gì?**
A6. Polyfill `Reflect.defineMetadata/getMetadata` API. Import 1 lần ở entry file.

**Q7. TC39 có parameter decorator?**
A7. Có, với `context.kind === "parameter"`, nhưng semantics khác legacy `@Inject`. Không tương thích NestJS.

**Q8. Vì sao không side-effect tuỳ ý khi module load?**
A8. Circular import, tree-shaking khó, khó test, thứ tự không deterministic. Decorator chỉ nên ghi metadata.

**Q9. Khi nào chọn wrapper explicit thay vì decorator?**
A9. Team junior, codebase nhỏ, cần debug dễ, cần compose linh hoạt, không muốn phụ thuộc TS flags.

**Q10. Failure kinh điển async decorator bọc sai?**
A10. Trả Promise không await → unhandled rejection / mất stack. Fix: wrapper async phải `return await original.apply(this, args)`.

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Decorator = HOF sugar** trên class member, có cú pháp riêng và được TS compiler phát hiện.
- **4+3 loại:** class, method, property/accessor, parameter (+ class-extends, accessor, static/instance variant).
- **Emit helpers:** `__decorate`, `__metadata`, `__param` — hiểu emit = hiểu bug.
- **reflect-metadata & design:\* keys:** `design:type`, `design:paramtypes`, `design:returntype`.
- **Lifecycle/thứ tự:** parameter → method/property → class (inner → outer).
- **Legacy vs TC39:** khác semantics, không tương thích, không trộn.
- **Registry pattern:** register (decorator) → bootstrap scan (framework) → router/DI/validator.
- **Pipeline cross-cutting:** auth → validate → rate-limit → audit → handler.

### Takeaways

1. **Hiểu emit = hiểu bug.** Khi decorator không chạy, 90% do tsconfig flag hoặc class field define order.
2. **Metadata là data, test được.** Viết unit test đọc metadata keys, không chỉ integration test.
3. **Interface bị erasure.** Inject interface = inject `Object` → DI fail. Dùng class token hoặc string token.
4. **tsconfig flags là contract.** `experimentalDecorators` + `emitDecoratorMetadata` + `useDefineForClassFields` — thay đổi 1 trong 3 = break app.
5. **Decorator là API surface của framework.** Dùng NestJS = accept NestJS way. Hiểu điều này để đánh giá lock-in risk.
6. **Magic vượt kiểm soát = liability.** Nếu không ai trong team hiểu decorator làm gì, đó là bug chờ xảy ra.
7. **Chuẩn bị cho TC39.** Legacy vẫn default 2026, nhưng TC39 sẽ thành ES standard. Lib mới cân nhắc TC39 để future-proof.

### Checklist tự đánh giá

- [ ] Chạy được 3 code sample (PART 3) không lỗi.
- [ ] Hoàn thành Lab 1 & Lab 2 end-to-end.
- [ ] Giải thích được 1 failure scenario (PART 8) bằng lỗi mình tự gặp.
- [ ] Chỉ ra được 2 trade-off trong bảng PART 9 cho tình huống cụ thể.
- [ ] Trả lời flashcard ≥ 8/10 không nhìn bài.
- [ ] Đọc được file emit JS và chỉ ra chỗ `__decorate`.

### Liên hệ bài trước / bài sau

- **Bài 09 (Advanced Types & Generics):** bạn đã có type-level tool → bài này dùng generics để viết type-safe decorator factory (ví dụ `@Validate<T>()` với `T` là DTO class).
- **Bài 11 (RESTful API Design Principles):** sẽ dùng `@Controller`, `@Get`, `@Body` của NestJS thật — tất cả xây trên nền decorator + metadata reflection của bài này. Hiểu bài 10 = hiểu *tại sao* NestJS viết được như vậy, và khi nào nên viết custom decorator thay vì dùng sẵn.

### Nguồn tham khảo (official)

- TypeScript Handbook — [Decorators](https://www.typescriptlang.org/docs/handbook/decorators.html)
- TypeScript tsconfig docs — `experimentalDecorators`, `emitDecoratorMetadata`, `useDefineForClassFields`
- TC39 [proposal-decorators](https://github.com/tc39/proposal-decorators) README (Stage 3)
- TypeScript 5.0 release notes — [Native decorators](https://devblogs.microsoft.com/typescript/announcing-typescript-5-0/#decorators)
- NestJS docs — [Decorators](https://docs.nestjs.com/custom-decorators), [Middleware](https://docs.nestjs.com/middleware), [Guards](https://docs.nestjs.com/guards)
- [reflect-metadata](https://github.com/rbuckton/reflect-metadata) README
- TypeORM docs — [Decorators reference](https://typeorm.io/decorator-reference)
- class-validator — [Decorators reference](https://github.com/typestack/class-validator#validation-decorators)
