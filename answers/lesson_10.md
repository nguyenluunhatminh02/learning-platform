# Answer Key — Lesson 10: TypeScript Decorators and Metadata Reflection

> Nguồn: `lessons/stage-02/lesson_10.html`
> File này chỉ chứa đáp án / gợi ý chấm — không sửa HTML bài học.

---

## 1. Đáp án PART 12 — Knowledge Assessment

### 1.1 Năm câu hiểu biết

**U1. Vì sao property decorator không nhận giá trị instance, và cách bù?**

- **Trả lời:** Property decorator chạy ở **phase definition** (lúc module/class load), trước khi bất kỳ instance nào được `new` ra → chưa tồn tại giá trị để truyền vào. Nó chỉ nhận `target` (prototype của class) + `propertyKey`.
- **Cách bù:**
  1. **`design:type`** (nhờ `emitDecoratorMetadata`): đọc type đã khai báo (`email!: string` → `String`) — dùng cho biết *kiểu* chứ không biết *giá trị*.
  2. **Setter/accessor validation:** validate ngay khi giá trị được gán (nhưng cẩn thận với `useDefineForClassFields: true` — xem F4).
  3. **Class decorator `@Validate`:** đợi đến constructor/instance rồi đọc metadata rules (property decorator chỉ *ghi metadata*, class decorator *dùng metadata* khi có instance) — đây chính là cách Lab 1 làm.

**U2. Sắp xếp đúng thứ tự thực thi: `@A` (class), `@B` (method m1), `@C` (parameter), `@D` (property). Giải thích.**

- **Đáp án đúng (thứ tự thực thi):** `@D` (property) → `@C` (parameter, chạy trước method decorator, theo thứ tự phải → trái nếu nhiều param) → `@B` (method, bottom-up nếu xếp chồng) → `@A` (class, inner → outer).
- **Giải thích:**
  - Member decorators chạy theo **vị trí trong source** (property/method xen kẽ), không gom theo loại — property `@D` khai báo trước method nên chạy trước.
  - Với method có parameter decorator: **parameter chạy trước** method decorator.
  - Class decorator chạy **cuối cùng**, `@A @B` style: decorator gần class nhất (inner) chạy trước → với class decorator xếp chồng thì inner → outer.
  - Lưu ý: đừng nhầm "thứ tự đọc từ trên xuống" với "thứ tự chạy" — nhiều tài liệu cũ ghi sai (param trái→ phải, member gom theo nhóm).

**U3. Phân biệt `reflect-metadata` và `Symbol.metadata` (TC39) — cái nào cần polyfill?**

| | `reflect-metadata` (Legacy) | `Symbol.metadata` (TC39 Stage-3) |
|---|---|---|
| API | `Reflect.defineMetadata/getMetadata` — polyfill bởi thư viện bên ngoài | Object metadata gắn vào class, đọc qua `Symbol.metadata` trên constructor |
| Polyfill | **Cần** (`import "reflect-metadata"` 1 lần ở entry, ~4KB min+gzip) | **Không cần** (native, đi kèm proposal decorator metadata) |
| Flag TS | `experimentalDecorators` + `emitDecoratorMetadata` | Không cần flag (TS 5+, tắt experimentalDecorators) |
| Ecosystem | NestJS/TypeORM/class-validator (default 2026) | Chưa có framework lớn migrate |

**→ `reflect-metadata` cần polyfill; `Symbol.metadata` thì không.**

**U4. Tại sao inject interface fail còn inject class thì không?**

- Interface bị **erasure** hoàn toàn sau khi compile — không tồn tại ở runtime.
- Với `emitDecoratorMetadata: true`, TS ghi `design:paramtypes` bằng constructor của type annotation. Class có constructor thật → ghi đúng reference class. Interface không có → TS phải ghi **`Object`** (fallback).
- DI container (NestJS) đọc `design:paramtypes` = `[Object]` → không biết inject gì → throw "Cannot resolve dependency".
- **Fix:** dùng class token (empty class), string token (`@Inject("TOKEN")`), hoặc `Symbol` InjectionToken.

**U5. `@Sealed` trả về `Object.freeze(constructor)` — ảnh hưởng subclass thế nào, kiểm chứng ra sao?**

- `Object.freeze(ctor)` + `freeze(ctor.prototype)`: subclass **vẫn kế thừa được** (freeze không chặn `extends`), nhưng:
  - Không thêm method/property mới lên constructor và prototype của class đã freeze.
  - Subclass mới của class bị freeze vẫn có thể nhận method mới trên prototype của *chính nó* (prototype của subclass không bị freeze).
  - Nếu class decorator trả về class mới (như `@Validate`), thứ tự quan trọng: `@Sealed @Validate` → `Validate` chạy trước (inner), trả về class wrapper; `Sealed` chạy sau phải freeze đúng object cuối cùng.
- **Kiểm chứng:**
  ```typescript
  // Frozen prototype → không thêm được property
  try { (User as any).prototype.hack = 1; }
  catch (e) { /* TypeError: Cannot add property hack, object is not extensible */ }

  // Subclass vẫn extends được
  class SubUser extends User { extra() {} }
  new SubUser({ email: "a@b.com", name: "An" }).extra(); // OK

  // Kiểm tra: Object.isFrozen(User) && Object.isFrozen(User.prototype) === true
  ```

### 1.2 Ba câu phân tích tình huống

**A1. Upgrade TS 5 → bật `useDefineForClassFields` → property accessor bị instance field shadow.**

- **Root cause:** Với target ES2022+ và `useDefineForClassFields: true` (mặc định), mỗi class field được emit thành *own property trên instance* (Define semantics qua `Object.defineProperty`), khởi tạo = `undefined`. Own property này **shadow** getter/setter hoặc default value mà property decorator đã đặt trên **prototype**. Decorator vẫn chạy đúng lúc definition, nhưng kết quả bị instance field ghi đè khi `new`.
  - *Lưu ý:* metadata-based decorators (như `@Required` ghi metadata lên **constructor**) KHÔNG bị ảnh hưởng — metadata không nằm trên prototype property descriptor.
- **3 phương án fix + rủi ro:**
  1. **Set `"useDefineForClassFields": false`** — quick fix, field dùng assignment semantics. *Rủi ro:* đổi hành vi emit toàn project, có thể ảnh hưởng các field riêng khác (đặc biệt class đã viết theo semantics mới); cần test lại toàn bộ.
  2. **Dùng `accessor` keyword (auto-accessor) hoặc getter/setter tường minh** thay vì property decorator thao tác prototype. *Rủi ro:* phải refactor chỗ dùng decorator, tăng boilerplate; cần TS 5+ / target phù hợp.
  3. **Chuyển sang TC39 Stage-3 decorator** — semantics rõ ràng với class fields. *Rủi ro:* mất parameter decorator (NestJS `@Inject`/`@Body` chưa migrate được), ecosystem chưa support, phải tắt `experimentalDecorators` → không trộn được 2 chế độ.

**A2. Cold start 800ms sau khi thêm 30 route decorator — bottleneck, cách đo, tối ưu.**

- **Bottleneck:** Bootstrap scan (register → scan metadata → mount router/DI) chạy đồng bộ lúc module load. 30 route × nhiều decorator/route → hàng nghìn `Reflect.getMetadata` + closure instantiation; cộng thêm time load module, class definition, có thể cả require của `reflect-metadata`. Lesson nêu: 200 controller + 1500 route ≈ 30–80ms scan; với Lambda 128MB cold start tổng có thể 400–800ms — 800ms sau thêm 30 route có thể do scan + module graph + init khác nhân lên (cần đo để biết share thật).
- **Cách đo:**
  - `node --cpu-prof` → mở `.cpuprofile` xem hotspot trong phase bootstrap (nhãn `__decorate`, `Reflect.*`, `MetadataScanner`…).
  - `clinic.js` (`clinic doctor`) để flamegraph startup.
  - Log timestamp quanh `NestFactory.create` / `bootstrap()` để tách: module load vs scan vs listen.
- **Tối ưu:**
  1. **Precompute metadata ở build time** (codegen / annotation-as-data) — loại bỏ runtime scan.
  2. **Lazy module loading** (`lazy: true` / dynamic import controller theo route).
  3. **Giảm decorator per route** — gộp guard chung bằng middleware global cho các policy giống nhau.
  4. Serverless: provisioned concurrency hoặc pre-warm; tách cold start scan khỏi critical path.
  5. Đặt performance budget: bootstrap < 200ms cho 500 route (Staff-level SLA trong bài).

**A3. Incident payment bypass auth do `@RequireAuth` đặt sai relative `@Public`.**

- **Phân tích thứ tự guard:**
  - Nếu pipeline theo *thứ tự source/outer* (custom wrapper): decorator ngoài chạy trước. Đặt `@Public` ngoài cùng sẽ cho request đi qua "public" trước → bypass `@RequireAuth` bên trong.
  - Nếu dùng NestJS: Guards chạy trước Interceptors/Pipes; thứ tự *trong* Guards_metadata theo khai báo — `@Public` phải được guard resolve *trước* `@RequireAuth` (ví dụ PublicGuard skip nếu route marked public, và không chạy RequireAuthGuard nữa — hoặc RequireAuthGuard tự check metadata PUBLIC_KEY). Sai relative → RequireAuthGuard chạy trước và reject, hoặc ngược lại Public mở toang cho mọi route.
  - Quy ước an toàn: **auth mặc định là deny-by-default**; `@Public` là *exception* được resolve trước và phải là decorator "narrow" (chỉ bật cho đúng route), không phải wrapper chung chung.
- **Test chống regression:**
  1. Integration test: request tới route payment **không có** JWT → luôn 401 (kể cả body sai — không bao giờ 400 trước 401 cho request chưa auth).
  2. Test route có `@Public` (nếu có route public thật) → chỉ các route được đánh dấu explicit mới 200 khi không JWT.
  3. Metadata unit test: đọc `IS_PUBLIC_KEY` / `GUARDS_METADATA` của payment handler → khẳng định không bị public; assert thứ tự guards = [AuthGuard, ...].
  4. Test "negatives": cố gắng set `@Public` nhầm trên handler sensitive → test suite fail (kiểm tra bằng convention/ESLint rule `no-decorator-order` + allowlist route public).

### 1.3 Hai bài thiết kế hệ thống

**D1. Library internal "audit + rate limit" cho 10 microservice Node/TS.**

Đề xuất đáp án (mỗi điểm = 1 ý cần có):

1. **API decorator:**
   - `@Audit(action: string, opts?: { sampleRate?: number })` — method/class decorator.
   - `@RateLimit({ max: number, window: string, by?: "user" | "ip" })`.
   - Có thể `@CrossCutting({ audit, rateLimit })` gộp. Signature type-safe, options readonly.
2. **Registry:** `WeakMap<target, Map<propertyKey, Map<MetadataKey, value>>>` (giống reflect-metadata) hoặc registry trung tâm `Map<string, RoutePolicy>` với key = `${Controller.name}.${method}`. Data-only, không side-effect ngoài `defineMetadata` (đúng tinh thần ESLint rule trong bài).
3. **Config per-service:** env/config file override (`RATE_LIMIT_MAX`, `AUDIT_ENDPOINT`) đọc lúc bootstrap; decorator options = default, config = override theo service/deploy env.
4. **Rollout gradual:** feature flag (`AUDIT_ENABLED=true/false`, percentage flag) — decorator luôn ghi metadata, *executor* check flag trước khi enforce; cho phép "shadow mode" (log nhưng không chặn) trước khi enforce rate-limit.
5. **Metrics per decorator (Prometheus):** `crosscut_requests_total{decorator,route,outcome}`, `crosscut_duration_seconds`, `crosscut_rejected_total{reason}`, `registry_size`. Alert: spike 429, error rate decorator, double-register (registry size tăng sau reload).
6. **Chống double-register HMR:** registry idempotent — `Map.set` thay vì `Array.push`; hoặc `Set` với composite key; hoặc clear-before-rescan. Test: import 2 lần → registry size không đổi (Lab 2 test case 6).

**D2. Kế hoạch migrate legacy → TC39 (hoặc wrapper explicit).**

1. **Inventory:** script đếm `experimentalDecorators` usage — số file, số decorator theo loại (class/method/property/param), số chỗ dùng `design:*` metadata, số chỗ cần **parameter decorator** (tử chí blocker: TC39 không có param decorator → NestJS `@Inject`/`@Body` phải redesign). Output: spreadsheet risk theo package.
2. **Codemod:** `ts-morph` ưu tiên (hiểu type system, AST TS) hoặc `jscodeshift` cho volume lớn. Chia phase: (a) codemod signature `(target,key,desc)` → `(original, context)` cho method decorator đơn giản; (b) xử lý tay cho class decorator trả về; (c) param decorator → `context.addInitializer` hoặc redesign API. Mỗi batch mở PR nhỏ.
3. **Dual-run period:** chạy 2 pipeline song song (legacy emit + TC39 emit trên 2 build target hoặc 2 environment), so sánh behavior qua integration test suite; metric parity: 100% test pass 2 chế độ trước khi flip flag.
4. **Test parity:** snapshot integration test trước/sau (status code, body, metadata keys); unit test đọc metadata (legacy `Reflect.getMetadata` vs TC39 `Symbol.metadata`); benchmark bootstrap time.
5. **Risk matrix:** (i) param decorator không có → high; (ii) NestJS/TypeORM chưa support → high nếu vẫn dùng framework; (iii) subtle order semantics khác → medium; (iv) bundle/reflect-metadata bỏ được → benefit; (v) nửa vời trộn 2 chế độ → critical, cấm. Mitigation: per-package migration, fallback branch, kill-switch flag.

### 1.4 Bài tổng hợp — Đề xuất kiến trúc cho 15 route Express (PART 2)

**Danh sách decorator cần thiết:**

| Decorator | Signature | Metadata ghi gì |
|---|---|---|
| `@Controller(prefix)` | class decorator | `PATH_METADATA = prefix` |
| `@Post(path)` / `@Get(path)` | method decorator | `METHOD_METADATA`, `PATH_METADATA` |
| `@RequireAuth({ roles })` | method decorator | `GUARDS_METADATA += RequireAuthGuard` |
| `@ValidateBody(DtoClass)` | method decorator | `PIPE_METADATA += ValidationPipe(Dto)` — đọc `design:paramtypes` |
| `@RateLimit({ max, window })` | method decorator | `GUARDS_METADATA += RateLimitGuard` |
| `@Audit(action)` | method decorator | `INTERCEPTORS_METADATA += AuditInterceptor` |
| `@Body()` / `@Param(key)` | **parameter decorator** | `PARAM_METADATA[index] = { type: "body"/"param", key }` |

**Pipeline thực thi (thứ tự chuẩn):**
`Guards (RequireAuth → RateLimit) → Interceptors (Audit pre) → Pipes (ValidateBody) → Handler → Interceptors (Audit post) → response`.
- Error handling: guard throw → 401/403/429; pipe throw → 400 kèm list lỗi; handler throw → 500 + log; interceptor luôn ghi latency cả success/fail; audit log fail-open (không block payment nếu log DB down) nhưng có alert.
- Với custom wrapper (không NestJS): enforce auth là **outermost** — quy ước + ESLint `no-decorator-order`.

**Test strategy:**
- **Unit test metadata:** đọc `Reflect.getMetadata` sau khi import class — assert đúng route/guard/pipe keys (metadata là data, test được).
- **Integration test pipeline:** supertest — không JWT → 401 (kể cả body sai); JWT + body sai → 400; vượt rate → 429; happy path → 200; audit log được ghi pre+post.
- **E2E test route:** chạy app thật, test 15 route theo matrix auth × valid × rate.

**Monitoring:**
- Metrics: `http_request_duration_ms{route}`, `auth_fail_total`, `validation_fail_total`, `rate_limited_total`, `audit_write_fail_total`, `bootstrap_duration_ms`.
- Alerts: P99 latency tăng, spike 401/400 bất thường (probing attack), audit gap (route không có log), bootstrap > SLA.

**Trade-off vs `withAuth(withValidate(handler))`:**
- **Decorator:** declarative, gắn liền với handler, khó quên (nằm ngay trên hàm), framework tự dựng pipeline — trả giá bằng magic, startup scan, phụ thuộc tsconfig flags, barrier cho junior.
- **Wrapper explicit:** dễ debug, không phụ thuộc TS, nhưng dễ quên xếp thứ tự wrapper, boilerplate ×15 route — đúng loại bug incident #1–#3 trong PART 2.
- **Kết luận:** với 15 route + cross-cutting thống nhất + team đã trained → decorator (giảm loại bỏ incident "quên"); giữ wrapper cho app nhỏ/junior team. Kết hợp: decorator ghi metadata, nhưng test metadata + integration test để chống regression.

---

## 2. Gợi ý / đáp án chi tiết các lab PART 10 + Rubric

### Lab 1 (medium) — Mini Validation Framework bằng Decorator

**Ước lượng thời gian: 45–60 phút** (đọc starter 5', property decorators 15', class decorator 20', debug test cases 10–20').

**Gợi ý / đáp án chi tiết:**

1. **Property decorator factories** — mỗi cái push rule vào metadata `VALIDATION_RULES` trên **constructor** (`target.constructor`) vì property decorator chỉ nhận prototype:
   ```typescript
   export function IsEmail(target: object, propertyKey: string | symbol): void {
     pushRule(target, { propertyKey: String(propertyKey), kind: "email" });
   }
   export function MinLength(n: number, opts?: { message?: string }) {
     return function (target: object, propertyKey: string | symbol): void {
       pushRule(target, { propertyKey: String(propertyKey), kind: "minLength", args: n, message: opts?.message });
     };
   }
   // IsString tương tự kind: "string"
   // IsOptional: đánh dấu propertyKey vào set OPTIONAL_KEYS (metadata riêng)
   ```
   `pushRule`: đọc mảng hiện có từ `Reflect.getMetadata(VALIDATION_RULES, target.constructor) ?? []`, push, `Reflect.defineMetadata` lại.

2. **Class decorator `@Validate`** — trả về `class extends ctor`:
   ```typescript
   export function Validate<T extends { new (...args: any[]): {} }>(ctor: T): T {
     return class extends ctor {
       constructor(...args: any[]) {
         super(...args);
         const rules: Rule[] = Reflect.getMetadata(VALIDATION_RULES, ctor) ?? [];
         const optional: Set<string> = Reflect.getMetadata(OPTIONAL_KEYS, ctor) ?? new Set();
         const errors: string[] = [];
         for (const r of rules) {
           const v = (this as any)[r.propertyKey];
           if (v === undefined || v === null) {
             if (optional.has(r.propertyKey)) continue;
             errors.push(`${r.propertyKey} is required`); // hoặc message riêng
             continue;
           }
           if (r.kind === "string" && typeof v !== "string")
             errors.push(`${r.propertyKey} must be a string`);
           if (r.kind === "email" && (typeof v !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)))
             errors.push(r.message ?? "email is not valid");
           if (r.kind === "minLength" && (typeof v !== "string" || v.length < r.args))
             errors.push(r.message ?? `${r.propertyKey} must be at least ${r.args} characters`);
         }
         if (errors.length) throw new ValidationError(errors); // gom hết, không fail-fast
       }
     } as T;
   }
   ```

3. **Expected output khớp lesson:**
   - Case 1/4: in object, `nickname: undefined` (hành vi đúng với `useDefineForClassFields: true`).
   - Case 2: `['email is not valid']`.
   - Case 3: `['name must be a string']`.
   - Case 5: `['email is not valid', 'name must be at least 3 characters']` — thứ tự theo thứ tự rules được push (theo thứ tự khai báo property trong class: email trước name).

4. **Bẫy hay gặp:**
   - Quên đọc metadata trên `target.constructor` thay vì `target` (prototype) — nếu ghi/đọc lệch chỗ thì rules rỗng, validation "pass" hết → sai case 2/3.
   - `IsOptional` phải được xử lý *trước* khi push lỗi required — và optional vẫn validate type nếu giá trị *có* (vd: nickname = 123 vẫn fail `@IsString` — tùy spec, lesson không test case này; chấp nhận cả 2 nhưng nên ghi rõ).
   - `ValidationError.errors` phải là mảng; `message` join bằng `"; "`.
   - Không dùng `any` trong implementation (chỉ test data).

**Rubric Lab 1:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** | 6/6 | 5 test case đúng output; `ValidationError.errors` là mảng; optional missing pass; không fail-fast (case 5 gom 2 lỗi) |
| **Performance** | 1/1 | Validation chạy O(rules) mỗi `new` — không deadlock/quadratic; 1000 lần `new User` hợp lệ < 100ms (tham khảo) |
| **Code quality** | 3/1 | Không `any` trong implementation (1); metadata read/write nhất quán constructor (1); có thể mở rộng `@IsArray`/`@ValidateNested` mà không sửa Validate core (1) |
| **Tổng** | **10** | ≥ 7 đạt, ≥ 9 xuất sắc |

### Lab 2 (hard) — Route Pipeline mini-NestJS

**Ước lượng thời gian: 75–100 phút** (decorators 20', bootstrap mount 25', guards order + error handler 20', test 15', benchmark/idempotent 10–20').

**Gợi ý / đáp án chi tiết:**

1. **`@Get`/`@Post`:** push `{ method, path, propertyKey }` vào `ROUTES` metadata trên `target.prototype`:
   ```typescript
   export function Get(path: string) {
     return function (target: object, propertyKey: string) {
       const routes: RouteDef[] = Reflect.getMetadata(ROUTES, target) ?? [];
       routes.push({ method: "get", path, propertyKey });
       Reflect.defineMetadata(ROUTES, routes, target);
     };
   }
   ```
   `Post` tương tự `method: "post"`.

2. **`@Use(guard)`:** push guard vào `GUARDS` metadata trên `(target.prototype, propertyKey)` — metadata key gắn theo method, không theo class:
   ```typescript
   export function Use(guard: Guard) {
     return function (target: object, propertyKey: string) {
       const guards: Guard[] = Reflect.getMetadata(GUARDS, target, propertyKey) ?? [];
       guards.push(guard);
       Reflect.defineMetadata(GUARDS, guards, target, propertyKey);
     };
   }
   ```
   **Thứ tự guard:** `guards.push` theo thứ tự decorator *bottom-up*? — với stacked `@Use(A) @Use(B)`: legacy áp dụng từ dưới lên → **B chạy trước, A chạy sau**. Test case của lab: `createUser` khai báo `@Use(Auth)` (trên) rồi `@Use(BodyValidator)` (dưới) → BodyValidator chạy trước theo bottom-up?! **Nhưng requirement nói AuthGuard phải chạy trước BodyValidator.**
   - **Giải pháp đáp án:** (a) push vào *đầu* mảng (`unshift`) thay vì `push` để decorator khai báo trước (outer) thành guard đầu tiên; hoặc (b) sắp xếp lại starter: yêu cầu auth outer → ghi chú cách apply bottom-up và chọn `unshift` để test case 3/4 pass đúng (auth trước body check); hoặc (c) sắp xếp guards theo metadata một cách deterministic và ghi test khẳng định Auth chạy trước BodyValidator. **Đáp án chấm:** thứ tự middleware Auth → BodyValidator phải đúng trong test case 3 (không auth, body rỗng → **401**, không phải 400).

3. **`bootstrap`:**
   ```typescript
   for (const route of routes) {
     const guards = Reflect.getMetadata(GUARDS, Ctrl.prototype, route.propertyKey) ?? [];
     // sắp xếp: Auth trước — đảm bảo bằng unshift hoặc sắp xếp theo yêu cầu
     app[route.method](prefix + route.path, async (req, res) => {
       try {
         for (const g of guards) await g(req); // throw → rơi catch
         const result = instance[route.propertyKey](req, res);
         res.json(result);
       } catch (err: any) {
         const status = err.status ?? 500;
         res.status(status).json({ error: err.message ?? "Internal error" });
       }
     });
   }
   ```
   - Handler sync/async: nên `await Promise.resolve(result)` hoặc check thenable để hỗ trợ async handler.
   - **Không double-register:** guard bằng `Map`/`Set` key theo `Ctrl.name + method` — hoặc idempotent registry: nếu route key đã tồn tại thì skip. Test case 6: import 2 lần → chỉ 1 route (Express sẽ throw "Cannot set headers" hoặc duplicate nếu push array 2 lần — dùng `Map.set(key, def)` thay vì `push`).

4. **Test cases kỳ vọng:**
   1. GET không auth → 401.
   2. GET có `Authorization` → 200 `{"id":"42","name":"An"}`.
   3. POST không auth → **401** (auth trước validate).
   4. POST auth + body rỗng → 400 `"email required"`.
   5. POST auth + email → 200 `{"created":true,"email":"a@b.com"}`.
   6. Import 2 lần → không duplicate route.

5. **Benchmark boot < 50ms cho 50 route:** đếm bằng `performance.now()` quanh `bootstrap(...)` — 50 route × ~2 decorator là trivial; đạt nếu không có I/O đồng bộ nặng trong loop.

**Rubric Lab 2:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** | 6/6 | 6 test cases pass đúng status/body; auth luôn trước validate (test 3 = 401); không duplicate route (test 6) |
| **Performance** | 2/2 | Boot 50 route < 50ms (1); per-request overhead hợp lý — không scan lại metadata mỗi request (1) |
| **Code quality** | 2/2 | Metadata keys nhất quán, registry idempotent (1); error handler tập trung 401/400/500, không nuốt lỗi gốc (1) |
| **Tổng** | **10** | ≥ 7 đạt; ≥ 9 xuất sắc. **Blocker:** sai thứ tự auth/validate (test 3 fail) → không đạt Functional cơ bản |

### Lab 3 (medium) — Debug 3 decorator bug

**Ước lượng thời gian: 40–55 phút** (reproduce 10', fix 3 bug 20', postmortem 10–15').

**Gợi ý / đáp án:**

1. **Bug 1 — thiếu `emitDecoratorMetadata`:**
   - **Reproduce:** `Reflect.getMetadata("design:paramtypes", AuthService)` → `undefined`; DI throw "Cannot resolve dependencies".
   - **Fix:** bật `"emitDecoratorMetadata": true` trong tsconfig (+ `experimentalDecorators: true`); check class name không bị minify mất (hoặc giữ `keepNames`).
   - **Postmortem:** Root cause = thiếu flag tsconfig nên TS không emit `__metadata("design:paramtypes", ...)`; Fix = bật flag + test `tsc --noEmit`/metadata unit test trong CI; Phòng ngừa = tsconfig là contract — thêm lint/CI check 3 flag (`experimentalDecorators`, `emitDecoratorMetadata`, `useDefineForClassFields`).

2. **Bug 2 — `useDefineForClassFields: true` + accessor trên prototype bị shadow:**
   - **Reproduce:** property decorator set getter/setter trên prototype; instance có own property `undefined`; setter không chạy.
   - **Fix (chọn 1):** `"useDefineForClassFields": false`; hoặc dùng `accessor x` / getter-setter tường minh; hoặc chuyển TC39 decorator. (Metadata-based `@Required` không cần fix — ghi rõ trong postmortem.)
   - **Postmortem:** Root cause = class field emit Define semantics tạo own property shadow prototype accessor; Fix = tắt flag hoặc chuyển accessor/TC39; Phòng önlem = viết test `Object.getOwnPropertyDescriptor(instance, key)` khi review property decorator.

3. **Bug 3 — circular import → `design:paramtypes` chứa `undefined`:**
   - **Reproduce:** `npx ts-node main.ts` → `A` → `[B]` (đúng), `B` → `[undefined]` (B load thứ hai khi A chưa export xong).
   - **Fix:** `forwardRef(() => A)` trong `@Inject` / paramtypes resolution (pattern NestJS); hoặc tách token ra `tokens.ts` không circular; hoặc restructure dependency graph.
   - **Postmortem:** Root cause = class B được evaluate trong lúc module A chưa hoàn tất export → reference `undefined` được ghi vào metadata vĩnh viễn; Fix = `forwardRef` delay resolution; Phòng önlem = cấm circular import (ESLint `import/no-cycle`), tách interface/token khỏi implementation.

**Rubric Lab 3:**

| Tiêu chí | Điểm | Đạt khi |
|---|---|---|
| **Functional** | 6/6 | 3 test reproduce pass trước fix; 3 test pass sau fix (paramtypes đúng, setter chạy, B nhận `[A]`) |
| **Performance** | — | Không áp dụng (hoặc: fix không làm chậm runtime — bonus 0) |
| **Code quality** | 4/4 | Postmortem mỗi bug đúng 3 ý: root cause (1 câu) + fix (1 câu) + phòng ngừa (1 câu) × 3 bug (3); fix đúng cách, không hack kiểu hardcode (1) |
| **Tổng** | **10** | ≥ 7 đạt |

---

## 3. Bảng ước lượng thời gian các lab (tổng hợp)

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| Lab 1 — Mini validation framework | Medium | **45–60 phút** | Phần lớn thời gian: gom errors + optional semantics |
| Lab 2 — Route pipeline mini-NestJS | Hard | **75–100 phút** | Blocker hay gặp: thứ tự guard + double-register |
| Lab 3 — Debug 3 decorator bug | Medium | **40–55 phút** | Bug 3 cần tạo file circular đúng cách để reproduce |
| **Tổng PART 10** | — | **~3 giờ (160–215 phút)** | Khớp định hướng bài: lab ~35' ×N (bài viết tổng 60–75' cho cả lesson → làm đầy đủ 3 lab cần 1 buổi riêng) |

Ước lượng tham chiếu cả bài (PART 1): đọc 30' + lab 35' + assessment 10' — với 3 lab đầy đủ thì thực tế là ~3 giờ; nếu chỉ làm Lab 1 + Lab 2 (checklist PART 14 yêu cầu) → **~2–2.5 giờ**.

---

## 4. Đáp án nhanh — Tự kiểm trong bài (Flashcards PART 13)

| Q | Đáp án nhanh |
|---|---|
| **Q1** Factory khác decorator thường? | Factory nhận options → trả decorator thật (`@Log()`); decorator thường là hàm trực tiếp (`@Sealed`). |
| **Q2** Signature method decorator? | `(target, propertyKey: string \| symbol, descriptor: PropertyDescriptor) => PropertyDescriptor \| void` |
| **Q3** `design:paramtypes` chứa gì? | Mảng constructor của params. Interface → `Object`; primitive `string` → `String`; union → `Object`. |
| **Q4** `@A @B` cùng method? | **B chạy trước (inner), A chạy sau (outer)** → kết quả `A(B(original))`. |
| **Q5** Class decorator trả class mới, giữ DI? | Copy metadata từ class cũ sang mới (`Reflect.defineMetadata`) + `Object.setPrototypeOf` giữ inheritance. |
| **Q6** `reflect-metadata` làm gì? | Polyfill `Reflect.defineMetadata/getMetadata`; import **1 lần** ở entry; ~4KB min+gzip. |
| **Q7** TC39 có parameter decorator? | **Không.** → NestJS `@Inject()`/`@Body()` chưa migrate được; phải dùng `context.addInitializer` hoặc accessor. |
| **Q8** Vì sao không side-effect tuỳ ý lúc module load? | Circular import, tree-shaking khó, khó test, thứ tự không deterministic — decorator chỉ nên ghi metadata. |
| **Q9** Khi nào chọn wrapper explicit? | Team junior, codebase nhỏ, cần debug nhanh, compose linh hoạt, không muốn phụ thuộc tsconfig flags. |
| **Q10** Failure kinh điển async decorator? | Wrapper sync không `return` Promise gốc → unhandled rejection / mất stack. Fix: `async` wrapper + `return await original.apply(this, args)`. |

**Checklist tự đánh giá (PART 14) — đáp án đối chiếu:**

- [ ] Chạy 3 code sample PART 3: `decorator-10-1.ts` → in paramTypes `[String, Number]`; `decorator-10-2.ts` → `caught: Field 'name' is required` + `frozen: ...`; `decorator-10-3.ts` → 2 fail 1 ok, `result = ok:hello`.
- [ ] Lab 1 & 2 end-to-end: xem rubric §2.
- [ ] Giải thích 1 failure scenario PART 8 bằng lỗi tự gặp: chọn F1 (quên `experimentalDecorators` → TS1241/TS1270) hoặc F8 (async wrapper → unhandled rejection) — dễ reproduce nhất.
- [ ] 2 trade-off PART 9: ví dụ (A) vs (B) — NestJS-style startup +30–80ms / magic vs wrapper không có startup cost nhưng dễ quên; hoặc (A) vs (C) serverless cold-start.
- [ ] Flashcard ≥ 8/10: dùng bảng trên.
- [ ] Đọc file emit JS, chỉ ra `__decorate`: `tsc` → mở `dist/*.js`, tìm `__decorate([...], Class.prototype, "method", null)` ở cuối class definition.
