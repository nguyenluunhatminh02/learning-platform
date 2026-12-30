# Lesson 59 — gRPC & Protobuf Lab

Starter repo cho 3 lab trong **PART 10 — Hands-on Labs** của `lesson_59.html`.

## Cấu trúc

```
lesson_59/
├── README.md           # file này
├── proto/
│   ├── orders.proto    # Lab 1 + 3 — đầy đủ 4 RPC patterns (OrderService)
│   └── shipment.proto  # Lab 1 — ShipmentService (learner triển khai)
├── java/               # Lab 1 — Gradle + Java 17
│   ├── build.gradle
│   ├── settings.gradle
│   └── src/main/java/com/logifast/orders/
│       ├── GrpcServer.java          (TODO)
│       ├── GrpcClient.java          (TODO)
│       └── ShipmentServiceImpl.java (TODO)
├── node/               # Lab 2 — Node.js client
│   ├── package.json
│   ├── client.js         (TODO: unary)
│   ├── client_stream.js  (TODO: server streaming)
│   └── tests/client.test.js (TODO)
└── scripts/
    └── verify.sh       # chạy lint proto + build java + test node
```

## Yêu cầu môi trường

- **Java 17+** (đã test trên OpenJDK 21)
- **Gradle 8.x** (hoặc dùng wrapper: `cd java && gradle wrapper --gradle-version 8.7`)
- **Node.js 20+**
- **protoc** KHÔNG cần cài global — Gradle plugin tự tải `com.google.protobuf:protoc:3.25.1`.

## Cách chạy từng lab

### Lab 1 — gRPC Java (45-60 phút)

```bash
cd java
gradle wrapper --gradle-version 8.7   # chỉ chạy 1 lần
./gradlew generateProto               # sinh code từ ../proto/*.proto
# TODO: implement ShipmentServiceImpl, GrpcServer, GrpcClient
./gradlew run -PmainClass=com.logifast.orders.GrpcServer   # terminal 1
./gradlew run -PmainClass=com.logifast.orders.GrpcClient   # terminal 2
```

### Lab 2 — Node.js client (30-40 phút)

```bash
cd node
npm install
# TODO: implement client.js, client_stream.js
node client.js          # unary
node client_stream.js   # server streaming
npm test
```

### Lab 3 — Schema evolution + buf breaking (20-30 phút)

```bash
# Install buf (1 lần)
brew install buf   # macOS
# hoặc: curl -sSL https://github.com/bufbuild/buf/releases/download/v1.28.1/buf-$(uname -s)-$(uname -m) -o /usr/local/bin/buf && chmod +x /usr/local/bin/buf

# Thử breaking change: sửa shipment.proto (đổi type field 1 string → int32), rồi:
buf breaking --against .git#branch=main proto/shipment.proto
```

## Verify script

```bash
bash scripts/verify.sh          # full: proto + java + node
bash scripts/verify.sh proto    # chỉ lint .proto
bash scripts/verify.sh java     # chỉ build Java
bash scripts/verify.sh node     # chỉ install + test Node
```

Script trả về `RESULT: PASS` (exit 0) hoặc `RESULT: FAIL` (exit 1) — dùng được trong CI.

## Acceptance criteria (tổng hợp từ lesson)

- [ ] 4 RPC patterns chạy đúng (unary, server streaming, client streaming, bidirectional)
- [ ] Cross-language call OK (Node.js → Java)
- [ ] Client cancel → server dừng (deadline propagation)
- [ ] Payload protobuf < 50% kích thước JSON
- [ ] Latency unary < 50ms (local)
- [ ] Server streaming nhận đủ 10 events
- [ ] Error code mapping đúng (INVALID_ARGUMENT → BAD_REQUEST)
- [ ] `buf breaking` detect được breaking change
