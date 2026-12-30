# Answer Key – Lesson 59: gRPC and Protobuf – .proto, Codegen, Unary/Streaming, So sánh REST/GraphQL/gRPC

**Stage 3 | API Design | Lesson 59**
**Ngày tạo:** 2026-12-22
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment 11 câu) + PART 10 (3 labs) + self-check trong bài
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm `lessons/stage-03/lesson_59.html`.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Câu trắc nghiệm (5 câu, chọn 1)

#### Câu 1: gRPC dùng transport nào?

**Đáp án: B. HTTP/2**

**Giải thích:**
- gRPC **bắt buộc** HTTP/2: multiplexing nhiều RPC trên 1 TCP connection, HPACK header compression, binary frame, **trailing headers** mang gRPC status/message.
- A sai: HTTP/1.1 không multiplex → mất lợi thế chính của gRPC. C sai: WebSocket không phải transport của gRPC (dùng cho realtime custom protocol). D sai: raw TCP thiếu framing, HPACK, stream multiplex — gRPC không chạy trực tiếp trên TCP.

---

#### Câu 2: Field tag 1–15 chiếm bao nhiêu byte trên wire?

**Đáp án: A. 1 byte**

**Giải thích:**
- Wire format protobuf encode **field key = (tag number << 3) | wire type**. Tag 1–15 vừa 4 bit → field key gói gọn trong **1 byte** (xem PART 5.1).
- Tag 16–2047: 2 byte; tag lớn hơn: nhiều byte hơn → luôn ưu tiên tag nhỏ cho field frequently used.
- B (2 bytes) là tag 16–2047. C/D sai hoàn toàn (protobuf không dùng 4/8 byte cho field key).

---

#### Câu 3: RPC pattern nào phù hợp cho real-time feed?

**Đáp án: B. Server streaming**

**Giải thích:**
- Real-time feed = **1 request → N responses** (client subscribe 1 lần, server push event liên tục) = server streaming (PART 5.3, use case: real-time feed, live tracking, notifications).
- A (unary) chỉ 1 response. C (client streaming) là N→1 (bulk upload). D (bidi) cũng 2 chiều nhưng overkill cho feed 1 chiều server→client; feed classic chọn server streaming.

---

#### Câu 4: Thay đổi schema nào là breaking?

**Đáp án: B. Đổi field type**

**Giải thích:**
- Đổi type (ví dụ `string` → `int32`) → wire format khác → old client decode sai / fail (bảng PART 9, Schema evolution rules).
- A (thêm field mới): safe — old client ignore field lạ. C (rename field): safe — tên **không** xuất hiện trên wire, chỉ có tag. D (thêm enum value): safe nếu có default handling (value 0 = UNSPECIFIED).

---

#### Câu 5: Error code nào biểu thị timeout?

**Đáp án: C. DEADLINE_EXCEEDED**

**Giải thích:**
- `DEADLINE_EXCEEDED` (code 4) = operation vượt deadline/timeout client truyền qua context (PART 5.5, 5.6; Flashcard 6).
- A `INVALID_ARGUMENT`: input sai schema. B `NOT_FOUND`: resource không tồn tại. D `UNAVAILABLE`: service down / không kết nối được — **không** phải timeout (phân biệt với `DEADLINE_EXCEEDED`).

---

### B. Câu ngắn (3 câu — trả lời 3–5 dòng)

#### Câu 6: Giải thích deadline propagation và vì sao cần. Cho ví dụ cụ thể khi không có deadline propagation dẫn đến vấn đề gì.

**Đáp án:**

1. **Deadline propagation là gì:** Client set deadline (`withDeadlineAfter(2, SECONDS)`) → gRPC đẩy qua header `grpc-timeout` → server đọc deadline trong `Context.current().getDeadline()` → **child RPC kế thừa deadline còn lại của cha** (PART 5.5). Client cancel → server thấy `isCancelled()` / `ctx.Done()`.
2. **Vì sao cần:**
   - Chống **cascade failure** (slow service → mọi upstream timeout cùng lúc).
   - **Resource cleanup** (dừng xử lý khi client không còn chờ).
   - **Predictable latency** (bounded execution time).
3. **Ví dụ khi KHÔNG có:** A → B → C, A set 2s rồi bỏ đi sau 2s. B không propagate deadline → B vẫn gọi C với timeout mặc định (hoặc infinite) 30s. Hệ quả: B giữ DB connection + CPU 28s nữa; A retry 3 lần → **retry storm**; C vẫn xử lý việc đã vô ích → OOM/overload cả chain (liên hệ PART 8.1 Deadline cascade).

---

#### Câu 7: So sánh gRPC streaming với WebSocket. Khi nào chọn cái nào? Cho ví dụ use case cụ thể.

**Đáp án:**

| Khía cạnh | gRPC streaming | WebSocket |
|-----------|----------------|-----------|
| Transport | HTTP/2 (bắt buộc) | HTTP/1.1 upgrade (hoặc HTTP/2 không đầy đủ) |
| Payload | Protobuf binary + `.proto` contract | Text/JSON hoặc binary tùy ứng dụng — **không có contract chuẩn** |
| Semantic | RPC có deadline, status code, interceptor | Custom protocol tự định nghĩa message |
| Codegen | protoc / buf → typed stub | Không bắt buộc |
| Browser | Cần gRPC-Web proxy | Native (fetch/WebSocket API) |

**Khi chọn:**
- **gRPC streaming:** service-to-service realtime, đã có gRPC infra, cần contract + deadline + typed clients → shipment tracking server-streaming 10k client nội bộ, chat internal, sync engine (PART 7 Cases 2–3).
- **WebSocket:** client trình duyệt gọi trực tiếp, pub-sub đơn giản, không muốn thêm gRPC-Web/Envoy → live notification cho web app, ticker giá, collaborative editing public.

**Ví dụ cụ thể:** LogiFast push `LocationUpdate` cho 10k mobile client qua BFF → BFF dùng gRPC server-streaming với backend; browser dashboard nhận cùng feed qua WebSocket do browser không gọi gRPC trực tiếp (PART 7 Case 5).

---

#### Câu 8: Tại sao browser không thể gọi gRPC trực tiếp? Giải thích kỹ thuật và giải pháp (gRPC-Web).

**Đáp án:**

1. **Giới kỹ thuật:**
   - Browser JS (fetch/XHR) **không expose** đủ HTTP/2 features gRPC cần: **trailing headers** (mang gRPC status), content-type `application/grpc+proto`, framing HTTP/2 DATA frame tùy ý.
   - gRPC bắt buộc HTTP/2 với stream semantics mà browser API không cho phép control thô.
   - CORS + proxy/firewall thường chặn hoặc làm hỏng trailing headers.
2. **Giải pháp gRPC-Web (PART 7 Case 5):**
   - gRPC-Web = **subset** của gRPC chạy qua HTTP/1.1/HTTP/2 dùng fetch được.
   - **Giới hạn:** không có bidirectional streaming; server streaming hạn chế; unary đầy đủ.
   - Cần **Envoy proxy**: nhận gRPC-Web từ browser → transcode sang gRPC backend (`envoy.filters.http.grpc_web` + `grpc_json_transcoder` nếu cần).
3. **Khi nào dùng gRPC-Web:** internal dashboard, đã có gRPC backend, cần performance. **Không dùng** cho public API (partner quen REST/JSON), simple CRUD.

---

### C. Câu mở (2 câu) + Câu Staff (1 câu)

#### Câu 9: Thiết kế migration plan từ REST → gRPC cho 20 service, zero-downtime (phases, backward compatibility, rollback, monitoring).

**Đáp án mẫu (Staff level):**

**1. Phases + thời gian (~3 tháng cho 20 service):**

| Phase | Thời gian | Nội dung |
|-------|-----------|----------|
| **Phase 0 – Foundation** | Tuần 1–2 | Proto registry (central repo), buf lint + buf breaking trong CI, Envoy cluster sẵn sàng, pilot 2 service easy (stateless, ít dependency) |
| **Phase 1 – Dual-run** | Tuần 3–6 | 5 service critical path migrate: **gRPC inter-service + REST public giữ nguyên**. Envoy gRPC-JSON transcoding cho backward compat (PART 11 Staff — Phase 1–2). Canary 5% traffic 1 giờ |
| **Phase 2 – Broad rollout** | Tuần 7–10 | 10 service tiếp theo; checklist per service (proto reviewed 2 người, buf pass, load test P99 < 100ms, error < 0.1%, rollback plan) |
| **Phase 3 – Harden** | Tuần 11–12 | 3 service còn lại + deprecate REST endpoints nội bộ (không public), observability full (OpenTelemetry), training wave 2 |

**2. Backward compatibility:**
- Public API **vẫn REST** (hoặc Envoy transcoding gRPC→JSON cho partner) — không break client ngoài (PART 11).
- **Contract-first:** `.proto` owned by domain team; change = PR + `buf breaking --against .git#branch=main`.
- Schema evolution: thêm field OK, xóa → `reserved tag`, breaking → version package `orders.v1` → `orders.v2` song song (không đổi in-place).
- Dual-serve ≥ 1 sprint cho mọi consumer trước khi gỡ REST internal.

**3. Rollback plan:**
- Mỗi service có **feature flag / Envoy route weight**: 100% gRPC → 90/10 → revert về REST trong < 5 phút.
- Proto không tương thích ngược → revert code deploy, **không** force client mới nói chuyện với server cũ (đúng hướng backward-compatible thì cả 2 chiều OK).
- Canary gate: error rate tăng > 0.1% hoặc P99 > 100ms → auto rollback.

**4. Monitoring metrics:**
- **RED:** rate, error (by gRPC code), duration histogram p50/p95/p99 per method.
- `grpc_server_handled_total{grpc_code}` — spike DEADLINE_EXCEEDED/UNAVAILABLE?
- Payload size trước/sau (mong đợi −60–70% — PART 11 Staff kết quả).
- Connection count, CPU/serialization time.
- Migration KPI: % service đã migrate, % traffic nội bộ qua gRPC, incident count sau migrate.

---

#### Câu 10: Phân tích case: P99 gRPC latency 500ms (expected < 100ms) — debug, 5 nguyên nhân, bằng chứng, fix.

**Đáp án mẫu (phân tích theo tầng):**

**1. Cách debug (tools):**
- Metrics: histogram p50/p95/p99 per RPC method (`grpc_server_handling_seconds`, `grpc_client_attempt_duration`).
- Tracing: OpenTelemetry / Jaeger — so span server vs client vs downstream DB.
- `grpcurl -plaintext -v` để thấy headers, status, duration thô.
- Logs structured (method, duration, deadline remaining).
- System: `ss -ti` (retrans, cwnd), GC logs, thread pool saturation.

**2. 5 nguyên nhân khả dĩ + bằng chứng + fix:**

| # | Nguyên nhân | Bằng chứng thu thập | Fix |
|---|-------------|----------------------|-----|
| 1 | **Head-of-line blocking / packet loss** (HTTP/2 trên TCP) | P99 spike nhưng P50 OK; tcpdump thấy retrans; loss rate 1–2% (PART 8.3) | Giảm stream/connection, connection pooling, cân nhắc HTTP/3/QUIC |
| 2 | **Retry storm / downstream slow** | Spike DEADLINE_EXCEEDED; CPU 100% khi retry đồng loạt; `grpc_server_handled_total` error (PART 8.9) | Exponential backoff + jitter, retry budget 10%, circuit breaker |
| 3 | **LB không hiểu gRPC** (L4 round-robin + connection reuse) | 1 server CPU 100%, server khác 5%; connection count dồn 1 host (PART 8.5) | L7 LB Envoy per-RPC, hoặc client-side `round_robin` / xDS |
| 4 | **Metadata / payload quá lớn** | Network 20% metadata; HPACK hit rate < 50%; payload bytes cao (PART 8.6) | JWT ngắn (lookup server-side), cache token, nén payload |
| 5 | **Thread pool / GC / serialization CPU** | JVM GC pause 500ms→2s; thread pool queue length tăng; CPU nóng ở codec | Tăng pool + non-blocking stub, optimize proto (tag nhỏ, tránh map lớn), GC tuning |

**3. Fix strategy chung:** đo trước bằng trace (biết span nào chậm), fix theo bằng chứng — không tune mò. Nếu p50 OK mà p99 cao → nghi ngờ loss/retry/intermittent LB; nếu p50 cũng cao → nghi ngờ payload/CPU/downstream systemic.

---

#### Câu 11 (Staff): 100 service, 500 engineer, REST inter-service → thiết kế chiến lược gRPC adoption (90-day plan, schema evolution, training, metrics, risk).

**Đáp án mẫu (Staff/Principal level):**

**1. 90-day plan (3 phase):**

| Phase | Days | Deliverables |
|-------|------|--------------|
| **Phase 1 – Pilot** | 1–30 | 5 pilot services (high QPS, low coupling); proto registry + buf CI; Envoy/xDS baseline; 50 engineer trained; mTLS baseline nếu chưa có |
| **Phase 2 – Scale** | 31–60 | +30 services (theo dependency graph: leaf trước, gateway sau); dual-serve REST public; 200 engineer trained; golden path template (proto → codegen → CI → deploy) |
| **Phase 3 – Standard** | 61–90 | +40 services; deprecate REST **nội bộ** (public REST giữ); 500 engineer trained; SLO gRPC (p99 < 100ms, error < 0.1%); cost-benefit review |

**2. Schema evolution strategy:**
- Package versioning: `service.v1` → `service.v2` cho breaking; **không** đổi package in-place.
- Message evolution: thêm field (tag mới) an toàn; xóa → `reserved 2, 15, 9 to 11;` + `reserved "old_name";` — **không bao giờ reuse tag**.
- `buf breaking --against .git#branch=main` trong CI — block PR breaking (PART 5.2, Lab 3).
- Deprecation workflow: mark `[deprecated = true]` → dual-serve ≥ 6 tháng (partner SLA) → monitor version qua interceptor metadata → remove khi < 5% client cũ.

**3. Training plan (đúc kết PART 11 Principal — 3 tháng):**
- Month 1: protobuf wire format, 4 RPC patterns, deadline/error/interceptor (50 + 100 người).
- Month 2: LB (client-side vs xDS), TLS/mTLS, observability, buf breaking CI.
- Month 3: gRPC-JSON transcoding, multi-region, performance tuning, migration case study.
- Golden path repo + office hours; mỗi service migrate có 1 champion review.

**4. Success metrics:**
- % inter-service traffic qua gRPC (target: 70% sau 90 ngày cho internal).
- P99 latency inter-service: −50–60% (benchmark PART 11: 380ms → 120ms).
- Payload size: −60–70%.
- Breaking change production: **0** (giống Square Case 1).
- Training coverage: 500/500 engineer; incident count post-migrate.

**5. Risk mitigation:**
- **Big-bang risk:** rollout theo dependency graph + canary 5% + auto rollback (Envoy route weight).
- **Skill gap:** golden path + pair programming + buf lint chặn sai từ đầu.
- **Dual-protocol drift:** contract-first `.proto` là single source of truth; REST chỉ là facade (transcoding), không viết tay 2 contract.
- **Public break:** không bao giờ gỡ public REST trong 90 ngày đầu; partner có deprecation notice 6 tháng.
- **Operational:** SLO + alert theo gRPC code; drill rollback mỗi phase.

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 1 — gRPC Java với 4 RPC patterns (45–60 phút)

**Mục tiêu:** Tự viết `shipment.proto`, chạy codegen, triển khai 4 RPC patterns, đo latency và payload.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — File `shipment.proto` (khớp HTML):**
```protobuf
syntax = "proto3";
package logifast.shipment;
option java_package = "com.logifast.shipment";

message Shipment {
  string shipment_id = 1;
  string origin = 2;
  string destination = 3;
  double weight = 4;
}

message TrackRequest {
  string shipment_id = 1;
}

message LocationUpdate {
  double latitude = 1;
  double longitude = 2;
  string timestamp = 3;
}

message ImportRequest {
  Shipment shipment = 1;
}

message ImportResponse {
  int32 success_count = 1;
  int32 failure_count = 2;
}

message ValidateRequest {
  Shipment shipment = 1;
}

message ValidateResponse {
  bool is_valid = 1;
  repeated string errors = 2;
}

service ShipmentService {
  rpc GetShipment(Shipment) returns (Shipment);                              // unary
  rpc TrackLocation(TrackRequest) returns (stream LocationUpdate);           // server stream
  rpc ImportShipments(stream ImportRequest) returns (ImportResponse);        // client stream
  rpc ValidateShipments(stream ValidateRequest) returns (stream ValidateResponse); // bidi
}
```

**Bước 2 — Codegen:**
```bash
./gradlew generateProto
# Output: build/generated/source/proto/main/java/ + grpc/
```

**Bước 3 — Implement server (4 patterns, theo Code A PART 3):**
- **Unary** `getShipment`: `onNext(response); onCompleted();`
- **Server stream** `trackLocation`: loop `onNext(event)` cho đủ **10 events**, check `isCancelled()` sau mỗi event, rồi `onCompleted()`.
- **Client stream** `importShipments`: trả `StreamObserver<ImportRequest>` — `onNext` đếm success/failure, `onCompleted` gửi `ImportResponse` rồi `onCompleted()`.
- **Bidi** `validateShipments`: mỗi `onNext(request)` → validate → `onImmediate onNext(response)`.

**Bước 4 — Interceptor + cancel:**
```java
Server server = ServerBuilder.forPort(50051)
    .intercept(new DeadlineInterceptor())
    .intercept(new LoggingInterceptor())
    .addService(new ShipmentServiceImpl())
    .build();
```
Client set deadline ngắn → cancel → server `isCancelled()` → dừng push stream.

**Bước 5 — Đo latency + payload:**
```java
long start = System.currentTimeMillis();
stub.getShipment(request);
long latency = System.currentTimeMillis() - start;

byte[] protobuf = shipment.toByteArray();
String json = objectMapper.writeValueAsString(shipment);
// mong đợi: protobuf < 50% JSON (thường ~2.8x nhỏ hơn — Code C PART 3)
```

**Acceptance criteria (checklist):**
- [x] (a) 4 RPC chạy đúng (unary, server streaming, client streaming, bidirectional)
- [x] (b) Client cancel → server dừng (deadline propagation / isCancelled)
- [x] (c) Payload protobuf < 50% kích thước JSON
- [x] (d) Latency unary < 50ms (local)
- [x] (e) Server streaming nhận đủ 10 events

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | 4 RPC đúng, cancel dừng stream, đủ 10 events |
| **Performance** | 25% | Payload protobuf < 50% JSON; unary < 50ms local |
| **Code quality** | 25% | `.proto` clean (package versioned, tag 1–n), codegen Gradle chạy, isCancelled/EOF handling đúng |

**Điểm chi tiết:**
- **Functional (50%):**
  - 15%: Unary GetShipment trả đúng Shipment
  - 15%: Server stream TrackLocation đủ 10 events, không buffer gộp 1 lần
  - 10%: Client stream ImportShipments đếm success/failure đúng
  - 10%: Bidi ValidateShipments trả response ngay mỗi request; cancel dừng server
- **Performance (25%):**
  - 15%: Đo được protobuf bytes < 50% JSON bytes (in ra 2 số)
  - 10%: Unary latency local < 50ms (ghi số đo)
- **Code quality (25%):**
  - 10%: `shipment.proto` có `package logifast.shipment`, tag sequential, codegen `./gradlew generateProto` pass
  - 8%: Check `isCancelled()` trong loop stream (không push vô hạn sau client disconnect — liên hệ PART 8.4)
  - 7%: Deadline/Logging interceptor attach đúng builder; code không hardcode protobuf path

---

### Lab 2 — Client Node.js/TypeScript gọi server Java (30–40 phút)

**Mục tiêu:** Cross-language call, server streaming với event handlers, error code mapping.

**Gợi ý đáp án:**

**Bước 1 — Setup:**
```bash
npm init -y
npm install @grpc/grpc-js @grpc/proto-loader
```

**Bước 2 — Client (khớp HTML Lab 2):**
```javascript
const packageDef = protoLoader.loadSync('shipment.proto', {
  keepCase: true, longs: String, enums: String, defaults: true, oneofs: true
});
const proto = grpc.loadPackageDefinition(packageDef).logifast.shipment;
const client = new proto.ShipmentService('localhost:50051',
    grpc.credentials.createInsecure());

// Unary + error code
client.getShipment(shipment, (err, response) => {
  if (err) {
    const errorType = mapErrorCode(err.code);
    console.error('Error type:', errorType, err.code, err.details);
    return;
  }
  console.log('Shipment:', response);
});

// Server streaming
const call = client.trackLocation({ shipment_id: 'ship_123' });
call.on('data', (update) => console.log('Location:', update.latitude, update.longitude));
call.on('end', () => console.log('Stream ended'));
call.on('error', (err) => console.error('Stream error:', err.code, err.details));
```

**Bước 3 — Error mapping:**
```javascript
function mapErrorCode(code) {
  switch (code) {
    case grpc.status.OK: return 'SUCCESS';
    case grpc.status.INVALID_ARGUMENT: return 'BAD_REQUEST';
    case grpc.status.NOT_FOUND: return 'NOT_FOUND';
    case grpc.status.DEADLINE_EXCEEDED: return 'TIMEOUT';
    case grpc.status.UNAVAILABLE: return 'SERVICE_DOWN';
    default: return 'UNKNOWN';
  }
}
```

**Bước 4 — Graceful disconnect:** gọi `call.cancel()` hoặc đóng client → server nhận cancel; handle `err.code === grpc.status.CANCELLED` không crash.

**Acceptance criteria (checklist):**
- [x] (a) Cross-language call OK (Node.js → Java)
- [x] (b) Server streaming nhận đủ 10 events
- [x] (c) Error code mapping đúng (INVALID_ARGUMENT → BAD_REQUEST, DEADLINE_EXCEEDED → TIMEOUT)
- [x] (d) Client handle disconnect gracefully (không unhandled exception)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Node→Java unary + stream 10 events + mapping code đúng |
| **Performance** | 20% | Stream không buffer all; cancel/disconnect không treo client |
| **Code quality** | 30% | proto-loader options đúng, error handling đủ (err + CANCELLED), README cách chạy |

**Điểm chi tiết:**
- **Functional (50%):** 20% unary OK; 15% stream đủ 10 events; 15% map ≥4 error code đúng.
- **Performance (20%):** 10% nhận từng event khi server gửi (không chờ end rồi in); 10% cancel/disconnect clean.
- **Code quality (30%):** 10% `loadSync` với keepCase/oneofs đúng; 10% handle `error`/`end`/`CANCELLED`; 10% không hardcode path sai, chạy được theo hướng dẫn.

---

### Lab 3 — Schema evolution + buf breaking (20–30 phút)

**Mục tiêu:** Hiểu compatibility rules, dùng `buf breaking` detect breaking change, integrate vào CI.

**Gợi ý đáp án:**

**Bước 1 — Install buf:**
```bash
brew install buf
# hoặc curl release binary từ github.com/bufbuild/buf
```

**Bước 2 — Proto v1 (commit vào git):**
```protobuf
syntax = "proto3";
package logifast.shipment;

message Shipment {
  string shipment_id = 1;
  string origin = 2;
  string destination = 3;
}
```

**Bước 3 — Proto v2 breaking (đổi type):**
```protobuf
message Shipment {
  int32 shipment_id = 1;  // BREAKING: string → int32
  string origin = 2;
  string destination = 3;
  string status = 4;      // Safe: thêm field
}
```
```bash
buf breaking --against .git#branch=main shipment_v2.proto
# Expected: Field "1" on message "Shipment" changed type from "string" to "int32".
```

**Bước 4 — Fix + verify:**
```protobuf
message Shipment {
  string shipment_id = 1;  // giữ type
  string origin = 2;
  string destination = 3;
  string status = 4;        // safe
}
# buf breaking → no output = pass
```

**Bước 5 — CI (GitHub Actions):**
```yaml
name: Proto Check
on: [pull_request]
jobs:
  breaking:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      - uses: bufbuild/buf-setup-action@v1
      - run: buf breaking --against .git#branch=main
```

**Acceptance criteria (checklist):**
- [x] (a) buf breaking detect 3 loại breaking change (đổi type, đổi tag, reuse tag)
- [x] (b) CI block PR có breaking change
- [x] (c) Safe change (thêm field) pass buf breaking
- [x] (d) Hiểu được khi nào cần versioning (v1, v2 service)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | buf detect đúng 3 breaking; safe change pass |
| **Performance** | 20% | CI config đúng trigger PR; runtime job hợp lý |
| **Code quality** | 30% | Fix bằng reserved/tag đúng; giải thích versioning khi breaking thật |

**Điểm chi tiết:**
- **Functional (50%):** 20% detect đổi type; 15% detect đổi tag / reuse tag; 15% thêm field → pass (không false positive).
- **Performance (20%):** 10% workflow `on: [pull_request]` + buf-setup-action chạy được; 10% so sánh `--against .git#branch=main` đúng baseline.
- **Code quality (30%):** 10% sau fix dùng `reserved` cho tag đã xóa (không reuse); 10% phân biệt safe vs breaking bằng lời; 10% nêu khi nào bump package `v1→v2` thay vì sửa in-place.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** ~3–4,5 giờ
- Lý thuyết/đọc PART 1–9, 11–14: **120–150 phút** (theo meta Estimated time trong HTML)
- Labs PART 10: **95–130 phút**

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First LogiFast):** 15 phút
- **PART 3 (Runnable Code First — Java + Node + Python benchmark):** 30–40 phút
- **PART 4–5 (First Principles + Deep Technical — wire format, 4 patterns, deadline, interceptors, LB):** 60–75 phút
- **PART 6–9 (Visual + Real-World + Failure + Trade-offs):** 45 phút
- **PART 10 (Labs):** 95–130 phút
- **PART 11–12 (Staff + Assessment):** 45–60 phút
- **PART 13–14 (Flashcards + Summary):** 20 phút

**Chi tiết Labs:**
- **Lab 1 (gRPC Java 4 patterns):** 45–60 phút *(phần lớn: viết proto + Gradle codegen + 4 method + đo payload)*
- **Lab 2 (Node.js client):** 30–40 phút *(dựa trên server Lab 1; thêm error mapping + streaming)*
- **Lab 3 (buf breaking):** 20–30 phút *(install buf + 1 breaking demo + CI snippet)*

**Recommendation:** Làm **Lab 1 + Lab 2** (75–100 phút) là đạt completion criteria cốt lõi (4 RPC + cross-language); Lab 3 làm nếu muốn hiểu schema evolution + CI (quan trọng cho Staff track, liên hệ Câu 9/11).

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm tra riêng ngoài PART 12** — 11 câu assessment (5 trắc nghiệm + 3 ngắn + 2 mở + 1 Staff) cover toàn bộ kiến thức cần thiết.

**Flashcards (PART 13) — 8 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | gRPC = gì? | HTTP/2 + Protocol Buffers + codegen-first contract — không phải "REST nhanh hơn", mà paradigm khác |
| 2 | 4 RPC patterns và use case? | Unary: CRUD/query; Server stream: real-time feed/tracking (1→N); Client stream: bulk upload (N→1); Bidi: chat/sync (N↔N) |
| 3 | Field tag 1–15 vs 16–2047, wire types? | Tag 1–15: 1 byte header; 16–2047: 2 bytes; wire: 0=VARINT, 1=64-bit, 2=LENGTH_DELIMITED, 5=32-bit |
| 4 | Schema evolution: thêm field OK? Đổi type? | Thêm field: OK (old ignore); đổi type/tag: BREAKING; rename: OK (tên không trên wire) |
| 5 | Deadline propagation + cancel hoạt động thế nào? | Client set deadline → header `grpc-timeout` → server `Context.current()`; child RPC kế thừa; cancel → `isCancelled()` |
| 6 | DEADLINE_EXCEEDED vs UNAVAILABLE? | DEADLINE_EXCEEDED: timeout; UNAVAILABLE: service down — retry: loại trước tăng timeout, loại sau backoff |
| 7 | Client-side vs server-side LB khi nào chọn? | Client-side (round_robin/pick_first): stateless, simple; Server-side (Envoy/xDS): complex routing, rate limit, transcoding |
| 8 | gRPC-Web là gì, khi nào dùng? | Subset gRPC cho browser qua Envoy proxy; unary + server-stream hạn chế; dùng cho internal dashboard đã có gRPC backend — không cho public API |

**Completion Criteria (PART 14) — self-check:**
- [ ] Viết được `.proto` với message, enum, oneof, map, repeated, service
- [ ] Chạy được codegen cho Java 17 và TypeScript/Node.js
- [ ] Triển khai được 4 RPC patterns (unary, server streaming, client streaming, bidirectional)
- [ ] So sánh được REST/GraphQL/gRPC bằng bảng 15 tiêu chí
- [ ] Debug được gRPC call bằng grpcurl, grpcui
- [ ] Thiết kế được schema evolution strategy với buf breaking trong CI
- [ ] Hiểu được deadline propagation, error model (16 codes), interceptors
- [ ] Giải thích được khi nào chọn client-side vs server-side load balancing

**Benchmark tự chấm:** ≥8/11 câu PART 12 + ≥6/8 flashcard + Lab 1 (a–e) & Lab 2 (a–d) pass = hoàn thành bài. Lab 3 pass = đạt mức Staff cho schema evolution.

---

## GHI CHÚ CUỐI

**Về file HTML:** Đáp án PART 12 bám đúng `lessons/stage-03/lesson_59.html` (5 trắc nghiệm: B/A/B/B/C; 3 ngắn: deadline, streaming vs WebSocket, gRPC-Web; 2 mở: migration 20 service, debug P99 500ms; 1 Staff: adoption 100 service/500 engineer). PART 10 có đúng 3 lab (45–60 + 30–40 + 20–30 phút) với acceptance criteria khớp HTML.

**Về flashcards:** PART 13 có đúng 8 cards — đáp án bảng trên dùng để tự chấm.

**Không sửa HTML** — file này chỉ là answer key đi kèm.
