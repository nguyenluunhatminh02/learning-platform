# Lesson 59 — gRPC and Protobuf: .proto, Codegen, Unary/Streaming, So sánh REST/GraphQL/gRPC

**Stage 3 — API Design | Bài trước: lesson_58 (OS/Linux Process Model) | Bài sau: lesson_60 (TCP/TLS/DNS Internals)**

> *"Contract-first không phải là constraint, mà là freedom — freedom để thay đổi mà không break 50 service."*

---

## PART 1 — Learning Objectives

Sau bài này,︇ học viên sẽ:

1. Hiểu bản chất gRPC: HTTP/2 + Protocol Buffers + codegen-first contract — không phải "REST nhanh hơn", mà là paradigm khác.︄
2. Viết được file `.proto`,︅ chạy `protoc` codegen cho Java 17 và TypeScript/Node.js.
3. Triển khai 4 pattern RPC: unary, server-streaming, client-streaming, bidirectional-streaming.
4. So sánh có chiều sâu REST vs GraphQL vs gRPC theo 10+ tiêu chí engineering (latency, payload size, contract evolution, browser support, debugging, tooling).
5. Đọc được wire format binary protobuf: field tags, wire types, backward/forward compatibility rules.︄
6. Thiết kế gRPC service production-grade: deadline/timeout, retry, interceptors, error model (google.rpc.Code), load balancing, TLS/mTLS.

**Completion criteria:** học viên viết được `.proto` với 4 RPC types,︂ chạy codegen Java + Node.︊js, đo được payload protobuf nhỏ hơn JSON ~3x,︃ giải thích được deadline propagation, và thiết kế được schema evolution strategy với buf breaking trong CI.︈

---

## PART 2 — Problem First (mở đầu bằng tình huống)

### Tình huống: LogiFast — 12 microservice, 200 engineer

LogiFast là logistics platform: 12 microservice (Java 17 + Node.︎js), 200 engineer, giao tiếp bằng REST/JSON. Mỗi lần thêm field mới vào `Order` message:

- 3 service break vì field missing
- Client cũ crash vì `NullPointerException`
- Payloаd tracking thực tế 5ΚB nhưng JSON serіаlize ra 22ΚВ (field name lặp,︎ whitespace, UTF-8 overhead)
- Р99 latеnсy 380mѕ chо 1 hоp (serіаlіzation + deserializаtiοn + nеtwοrk)

**Υêu cầu business:**
- Giảm ≥60% latency inter-service
- Cоntrасt không baо giờ brеаk clіеnt cũ
- 200 enginееr рhảі agrее trên 1 source of truth

### Сâu hỏі Sοcratic

"Nếu JSON là ngôn ngữ chung, tại sao Google, Square, Netflix lại chọn binary format? Contract-first khác gì code-first khi bạn có 50 service và 200 engineer?"

### 3 case study xuyên suốt

1. **Payment → Risk service**: unary + deadline 2s,︈ retry 3 lần với exponential backoff
2. **Real-time shipment tracking**: server streaming, 5 events/giây cho 10k client đồng thời
3. **Order bulk import**: client streaming + bidirectional streaming cho validation progress

---

## PART 3 — Runnable Code First

### Code A — Java 17 + Gradle: gRPC server với 4 RPC patterns

**File: `build.gradle`**

```gradle
plugins {
    id 'java'
    id 'com.google.protobuf' version '0.9.4'
}

group = 'com.logifast'
version = '1.0.0'
sourceCompatibility = '17'

repositories {
    mavenCentral()
}

dependencies {
    implementation 'io.grpc:grpc-netty-shaded:1.59.0'
    implementation 'io.grpc:grpc-protobuf:1.59.0'
    implementation 'io.grpc:grpc-stub:1.59.0'
    implementation 'com.google.protobuf:protobuf-java:3.25.1'
    implementation 'javax.annotation:javax.annotation-api:1.3.2'
}

protobuf {
    protoc {
        artifact = 'com.google.protobuf:protoc:3.25.1'
    }
    plugins {
        grpc {
            artifact = 'io.grpc:protoc-gen-grpc-java:1.59.0'
        }
    }
    generateProtoTasks {
        all()*.plugins {
            grpc {}
        }
    }
}
```

**File: `src/main/proto/orders.proto`**

```protobuf
syntax = "proto3";

package logifast.orders;

option java_package = "com.logifast.orders";
option java_multiple_files = true;

import "google/protobuf/timestamp.proto";

// Enum phải có giá trị 0
enum OrderStatus {
  ORDER_STATUS_UNSPECIFIED = 0;
  ORDER_STATUS_PENDING = 1;
  ORDER_STATUS_PROCESSING = 2;
  ORDER_STATUS_SHIPPED = 3;
  ORDER_STATUS_DELIVERED = 4;
  ORDER_STATUS_CANCELLED = 5;
}

message Order {
  string order_id = 1;           // tag 1-15 = 1 byte header
  string customer_id = 2;
  OrderStatus status = 3;
  google.protobuf.Timestamp created_at = 4;
  repeated OrderItem items = 5;  // repeated = packed mặc định
  map<string, string> metadata = 6;
  
  // oneof: chỉ 1 field được set
  oneof payment_info {
    CreditCardPayment credit_card = 7;
    BankTransferPayment bank_transfer = 8;
  }
}

message OrderItem {
  string product_id = 1;
  int32 quantity = 2;
  double price = 3;
}

message CreditCardPayment {
  string card_number = 1;
  string expiry = 2;
  string cvv = 3;
}

message BankTransferPayment {
  string bank_code = 1;
  string account_number = 2;
}

// Requests & Responses
message GetOrderRequest {
  string order_id = 1;
}

message ListOrdersRequest {
  string customer_id = 1;
  int32 page_size = 2;
  string page_token = 3;
}

message ListOrdersResponse {
  repeated Order orders = 1;
  string next_page_token = 2;
}

message TrackShipmentRequest {
  string order_id = 1;
}

message ShipmentEvent {
  google.protobuf.Timestamp timestamp = 1;
  string location = 2;
  string status = 3;
}

message ImportOrdersRequest {
  Order order = 1;
}

message ImportOrdersResponse {
  int32 success_count = 1;
  int32 failure_count = 2;
  repeated string errors = 3;
}

message ValidateOrderRequest {
  Order order = 1;
}

message ValidateOrderResponse {
  bool is_valid = 1;
  repeated string validation_errors = 2;
}

// Service với 4 RPC patterns
service OrderService {
  // 1. Unary: request-response đơn giản
  rpc GetOrder(GetOrderRequest) returns (Order);
  
  // 2. Server streaming: 1 request → N responses (real-time tracking)
  rpc TrackShipment(TrackShipmentRequest) returns (stream ShipmentEvent);
  
  // 3. Client streaming: N requests → 1 response (bulk import)
  rpc ImportOrders(stream ImportOrdersRequest) returns (ImportOrdersResponse);
  
  // 4. Bidirectional streaming: 2-way communication (validation progress)
  rpc ValidateOrders(stream ValidateOrderRequest) returns (stream ValidateOrderResponse);
}
```

**Chạy codegen:**

```bash
./gradlew generateProto
# Output: build/generated/source/proto/main/java/
#         build/generated/source/proto/main/grpc/
```

**File: `src/main/java/com/logifast/orders/OrderServiceImpl.java`**

```java
package com.logifast.orders;

import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import java.util.concurrent.TimeUnit;

public class OrderServiceImpl extends OrderServiceGrpc.OrderServiceImplBase {
  
  // 1. Unary RPC
  @Override
  public void getOrder(GetOrderRequest request, StreamObserver<Order> responseObserver) {
    String orderId = request.getOrderId();
    
    // Simulate database lookup
    Order order = Order.newBuilder()
        .setOrderId(orderId)
        .setCustomerId("cust_123")
        .setStatus(OrderStatus.ORDER_STATUS_PROCESSING)
        .build();
    
    responseObserver.onNext(order);
    responseObserver.onCompleted();
  }
  
  // 2. Server streaming
  @Override
  public void trackShipment(TrackShipmentRequest request, 
                            StreamObserver<ShipmentEvent> responseObserver) {
    String orderId = request.getOrderId();
    
    // Check if client cancelled
    if (responseObserver.isCancelled()) {
      return;
    }
    
    // Stream 5 events
    for (int i = 0; i < 5; i++) {
      ShipmentEvent event = ShipmentEvent.newBuilder()
          .setLocation("Warehouse " + (i + 1))
          .setStatus(i < 4 ? "IN_TRANSIT" : "DELIVERED")
          .build();
      
      responseObserver.onNext(event);
      
      // Simulate processing time
      try {
        Thread.sleep(1000);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        break;
      }
      
      // Check cancellation after each event
      if (responseObserver.isCancelled()) {
        return;
      }
    }
    
    responseObserver.onCompleted();
  }
  
  // 3. Client streaming
  @Override
  public StreamObserver<ImportOrdersRequest> importOrders(
      StreamObserver<ImportOrdersResponse> responseObserver) {
    
    return new StreamObserver<ImportOrdersRequest>() {
      int successCount = 0;
      int failureCount = 0;
      
      @Override
      public void onNext(ImportOrdersRequest request) {
        // Validate and process each order
        if (request.getOrder().getOrderId().isEmpty()) {
          failureCount++;
        } else {
          successCount++;
        }
      }
      
      @Override
      public void onError(Throwable t) {
        responseObserver.onError(
            Status.INTERNAL.withDescription("Import failed").asException()
        );
      }
      
      @Override
      public void onCompleted() {
        ImportOrdersResponse response = ImportOrdersResponse.newBuilder()
            .setSuccessCount(successCount)
            .setFailureCount(failureCount)
            .build();
        
        responseObserver.onNext(response);
        responseObserver.onCompleted();
      }
    };
  }
  
  // 4. Bidirectional streaming
  @Override
  public StreamObserver<ValidateOrderRequest> validateOrders(
      StreamObserver<ValidateOrderResponse> responseObserver) {
    
    return new StreamObserver<ValidateOrderRequest>() {
      @Override
      public void onNext(ValidateOrderRequest request) {
        // Validate each order and respond immediately
        Order order = request.getOrder();
        boolean isValid = !order.getOrderId().isEmpty() && 
                         !order.getCustomerId().isEmpty();
        
        ValidateOrderResponse response = ValidateOrderResponse.newBuilder()
            .setIsValid(isValid)
            .build();
        
        responseObserver.onNext(response);
      }
      
      @Override
      public void onError(Throwable t) {
        responseObserver.onError(
            Status.INTERNAL.withDescription("Validation failed").asException()
        );
      }
      
      @Override
      public void onCompleted() {
        responseObserver.onCompleted();
      }
    };
  }
}
```

**File: `src/main/java/com/logifast/orders/GrpcServer.java`**

```java
package com.logifast.orders;

import io.grpc.Server;
import io.grpc.ServerBuilder;
import io.grpc.ServerInterceptors;
import io.grpc.stub.StreamObserver;
import io.grpc.Context;
import java.util.concurrent.TimeUnit;

public class GrpcServer {
  public static void main(String[] args) throws Exception {
    Server server = ServerBuilder.forPort(50051)
        .addService(new OrderServiceImpl())
        .intercept(new DeadlineInterceptor())
        .build()
        .start();
    
    System.out.println("gRPC server started on port 50051");
    server.awaitTermination();
  }
}

class DeadlineInterceptor implements io.grpc.ServerInterceptor {
  @Override
  public <ReqT, RespT> io.grpc.ServerCall.Listener<ReqT> interceptCall(
      io.grpc.ServerCall<ReqT, RespT> call,
      io.grpc.Metadata headers,
      io.grpc.ServerCallHandler<ReqT, RespT> next) {
    
    Context ctx = Context.current();
    if (ctx.getDeadline() != null) {
      long remaining = ctx.getDeadline().timeRemaining(TimeUnit.MILLISECONDS);
      System.out.println("Deadline: " + remaining + "ms");
    }
    
    return next.startCall(call, headers);
  }
}
```

**File: `src/main/java/com/logifast/orders/GrpcClient.java`**

```java
package com.logifast.orders;

import io.grpc.ManagedChannel;
import io.grpc.ManagedChannelBuilder;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.StreamObserver;
import java.util.Iterator;
import java.util.concurrent.TimeUnit;

public class GrpcClient {
  public static void main(String[] args) throws Exception {
    ManagedChannel channel = ManagedChannelBuilder.forAddress("localhost", 50051)
        .usePlaintext()
        .build();
    
    OrderServiceGrpc.OrderServiceBlockingStub blockingStub = 
        OrderServiceGrpc.newBlockingStub(channel);
    
    // 1. Unary call với deadline
    try {
      Order order = blockingStub
          .withDeadlineAfter(2, TimeUnit.SECONDS)
          .getOrder(GetOrderRequest.newBuilder().setOrderId("order_123").build());
      
      System.out.println("Order: " + order.getOrderId() + " - " + order.getStatus());
    } catch (StatusRuntimeException e) {
      System.err.println("RPC failed: " + e.getStatus());
    }
    
    // 2. Server streaming
    Iterator<ShipmentEvent> events = blockingStub
        .trackShipment(TrackShipmentRequest.newBuilder().setOrderId("order_123").build());
    
    while (events.hasNext()) {
      ShipmentEvent event = events.next();
      System.out.println("Event: " + event.getLocation() + " - " + event.getStatus());
    }
    
    channel.shutdown().awaitTermination(5, TimeUnit.SECONDS);
  }
}
```

**Cách chạy:**

```bash
# Terminal 1: Server
./gradlew run -PmainClass=com.logifast.orders.GrpcServer

# Terminal 2: Client
./gradlew run -PmainClass=com.logifast.orders.GrpcClient
```

**Expected output:**

```none
Order: order_123 - ORDER_STATUS_PROCESSING
Event: Warehouse 1 - IN_TRANSIT
Event: Warehouse 2 - IN_TRANSIT
Event: Warehouse 3 - IN_TRANSIT
Event: Warehouse 4 - IN_TRANSIT
Event: Warehouse 5 - DELIVERED
```

### Code B — TypeScript/Node.js: gRPC client gọi Java server

**File: `package.json`**

```json
{
  "name": "grpc-client-node",
  "version": "1.0.0",
  "dependencies": {
    "@grpc/grpc-js": "^1.9.0",
    "@grpc/proto-loader": "^0.7.10"
  }
}
```

**File: `client.js`**

```javascript
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

// Load .proto file
const packageDefinition = protoLoader.loadSync('orders.proto', {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true
});

const orderProto = grpc.loadPackageDefinition(packageDefinition).logifast.orders;

// Create client
const client = new orderProto.OrderService(
  'localhost:50051',
  grpc.credentials.createInsecure()
);

// 1. Unary call
client.getOrder({ order_id: 'order_123' }, (error, response) => {
  if (error) {
    console.error('Error:', error.message);
    return;
  }
  console.log('Order:', response.order_id, response.status);
});

// 2. Server streaming
const call = client.trackShipment({ order_id: 'order_123' });

call.on('data', (event) => {
  console.log('Event:', event.location, '-', event.status);
});

call.on('end', () => {
  console.log('Stream completed');
});

call.on('error', (error) => {
  console.error('Stream error:', error.message);
});
```

**Cách chạy:**

```bash
npm install
node client.js
```

**Expected output:**

```none
Order: order_123 ORDER_STATUS_PROCESSING
Event: Warehouse 1 - IN_TRANSIT
Event: Warehouse 2 - IN_TRANSIT
Event: Warehouse 3 - IN_TRANSIT
Event: Warehouse 4 - IN_TRANSIT
Event: Warehouse 5 - DELIVERED
Stream completed
```

### Code C — Python: So sánh protobuf vs JSON

**File: `compare_serialization.py`**

```python
import json
import time
from google.protobuf import json_format
from orders_pb2 import Order, OrderStatus

# Create sample order
order = Order()
order.order_id = "order_123"
order.customer_id = "cust_456"
order.status = OrderStatus.ORDER_STATUS_PROCESSING

# Add items
for i in range(10):
    item = order.items.add()
    item.product_id = f"prod_{i}"
    item.quantity = i + 1
    item.price = 19.99

# Add metadata
for i in range(5):
    order.metadata[f"key_{i}"] = f"value_{i}"

# Benchmark protobuf
start = time.time()
for _ in range(100000):
    protobuf_bytes = order.SerializeToString()
protobuf_time = time.time() - start

# Benchmark JSON
start = time.time()
for _ in range(100000):
    json_str = json_format.MessageToJson(order)
    json_bytes = json_str.encode('utf-8')
json_time = time.time() - start

print(f"Protobuf size: {len(protobuf_bytes)} bytes")
print(f"JSON size: {len(json_bytes)} bytes")
print(f"Size ratio: {len(json_bytes) / len(protobuf_bytes):.2f}x")
print()
print(f"Protobuf serialize 100k: {protobuf_time:.3f}s")
print(f"JSON serialize 100k: {json_time:.3f}s")
print(f"Speed ratio: {json_time / protobuf_time:.2f}x")
```

**Cách chạy:**

```bash
# Generate Python code
protoc --python_out=. orders.proto

# Run benchmark
pip install protobuf
python compare_serialization.py
```

**Expected output:**

```none
Protobuf size: 1847 bytes
JSON size: 5234 bytes
Size ratio: 2.83x

Protobuf serialize 100k: 0.842s
JSON serialize 100k: 2.156s
Speed ratio: 2.56x
```

**Giải thích:** protobuf nhỏ hơn ~2.8x và nhanh hơn ~2.5x so với JSON.︃ Lý do:
- Field name không xuất hiện trên wire (chỉ có tag number)
- Binary encoding, không có whitespace/quote overhead
- Packed repeated fields (array of numbers = contiguous bytes)

---

## PART 4 — First Principles Explanation

### Bản chất gRPC

gRPC = **HTTP/2 + Protocol Buffers + codegen-first contract**

Không phải "REST nhanh hơn", mà là paradigm khác:

1. **HTTP/2**: multiplexing nhiều RPC trên 1 TCP connection, HPACK header compression, binary frame → giải quyết head-of-line blocking của HTTP/1.1
2. **Protocol Buffers**: binary serialization, schema evolution rules,︅ cross-language codegen
3. **Codegen-first**: `.proto` là source of truth,︃ sinh stub/client/server cho 10+ ngôn ngữ → contract enforced at compile time

### Protocol Buffers wire format

**Field tags:**
- Tag 1-15: 1 byte header (tag number + wire type)
- Tag 16-2047: 2 byte header
- → Dùng tag nhỏ cho field frequently used

**Wire types:**
- `0`: VARINT (int32, int64, uint32, uint64, sint32, sint64, bool, enum)
- `1`: 64-bit (fixed64, sfixed64, double)
- `2`: LENGTH_DELIMITED (string, bytes, embedded messages, repeated fields)
- `5`: 32-bit (fixed32, sfixed32, float)

**Tên field không xuất hiện trên wire** → nhỏ,︆ nhanh, nhưng phải dùng `protoc --decode` hoặc `grpcurl` để debug.

### HTTP/2 advantages

1. **Multiplexing**: nhiều RPC trên 1 TCP connection → giảm connection overhead
2. **HPACK**: header compression → giảm bandwidth cho metadata (auth token, tracing)
3. **Binary frame**: efficient parsing, không có text overhead
4. **Server push**: (ít dùng trong gRPC, nhưng có thể)

### Contract-first vs Code-first

**Contract-first (.proto):**
- `.proto` là source of truth
- Codegen tạo stub cho 10+ ngôn ngữ
- Compatibility rules enforced by protoc
- Change requires proto file update → review process

**Code-first (Jackson, Gson):**
- Code là source of truth
- Schema inferred từ class annotations
- Change = code change → deploy → client break
- No compile-time contract enforcement

**Khi có 50 service, 200 engineer:**
- Contract-first: thay đổi proto → CI check breaking changes → deploy coordinated
- Code-first: thay đổi class → 3 service break → rollback → blame game

---

## PART 5 — Deep Technical Exploration

### 5.1 — .proto chi tiết

**Options:**

```protobuf
option java_package = "com.logifast.orders";
option java_multiple_files = true;
option go_package = "github.com/logifast/orders;orders";
```

**Message nesting:**

```protobuf
message Order {
  message Address {
    string street = 1;
    string city = 2;
  }
  
  Address shipping_address = 10;
}
```

**oneof:**

```protobuf
oneof payment_info {
  CreditCardPayment credit_card = 7;
  BankTransferPayment bank_transfer = 8;
}
// Chỉ 1 field được set, tiết kiệm space
```

**map<K,V>:**

```protobuf
map<string, string> metadata = 6;
// Equivalent to repeated MapEntry, nhưng API tốt hơn
```

**repeated (packed mặc định):**

```protobuf
repeated int32 samples = 1;
// Packed: [tag, length, value1, value2, value3]
// Không packed: [tag, value1, tag, value2, tag, value3]
```

**enum:**

```protobuf
enum OrderStatus {
  ORDER_STATUS_UNSPECIFIED = 0;  // Bắt buộc có giá trị 0
  ORDER_STATUS_PENDING = 1;
}
```

**reserved:**

```protobuf
reserved 2, 15, 9 to 11;
reserved "foo", "bar";
// Prevent reuse of deleted field tags/names
```

**Well-known types:**

```protobuf
import "google/protobuf/timestamp.proto";
import "google/protobuf/duration.proto";
import "google/protobuf/field_mask.proto";
import "google/protobuf/struct.proto";
import "google/protobuf/any.proto";

google.protobuf.Timestamp created_at = 4;
google.protobuf.Duration timeout = 5;
```

### 5.2 — Codegen pipeline

```none
.proto file
    ↓
protoc (compiler)
    ↓
plugin (protoc-gen-grpc-java, protoc-gen-ts, protoc-gen-go)
    ↓
generated code (Java/TypeScript/Go)
    ↓
compile + use
```

**Descriptor pool:**

```protobuf
// protoc có thể export FileDescriptorProto
protoc --descriptor_set_out=orders.desc orders.proto

// Reflection: runtime schema discovery
// Dùng cho grpcurl, grpcui, dynamic client
```

**Buf.build:**

```bash
# Thay thế protoc ecosystem
buf build
buf generate
buf breaking --against .git#branch=main
buf lint
```

### 5.3 — 4 RPC patterns

**1. Unary (request-response):**

```java
// Client
Order response = blockingStub.getOrder(request);

// Server
public void getOrder(Request req, StreamObserver<Response> observer) {
  observer.onNext(response);
  observer.onCompleted();
}
```

Use case: CRUD operations, simple queries

**2. Server streaming (1 → N):**

```java
// Client
Iterator<Event> events = blockingStub.trackShipment(request);
while (events.hasNext()) {
  Event e = events.next();
}

// Server
public void trackShipment(Request req, StreamObserver<Event> observer) {
  for (int i = 0; i < 5; i++) {
    observer.onNext(event);
  }
  observer.onCompleted();
}
```

Use case: real-time feed, live tracking, notifications

**3. Client streaming (N → 1):**

```java
// Client
StreamObserver<Request> requestObserver = asyncStub.importOrders(responseObserver);
for (Order order : orders) {
  requestObserver.onNext(request);
}
requestObserver.onCompleted();

// Server
public StreamObserver<Request> importOrders(StreamObserver<Response> observer) {
  return new StreamObserver<Request>() {
    public void onNext(Request req) { /* process */ }
    public void onCompleted() {
      observer.onNext(response);
      observer.onCompleted();
    }
  };
}
```

Use case: bulk upload, file transfer, batch processing

**4. Bidirectional streaming (2-way):**

```java
// Client
StreamObserver<Request> requestObserver = asyncStub.validateOrders(responseObserver);
requestObserver.onNext(request1);
requestObserver.onNext(request2);
requestObserver.onCompleted();

// Server
public StreamObserver<Request> validateOrders(StreamObserver<Response> observer) {
  return new StreamObserver<Request>() {
    public void onNext(Request req) {
      observer.onNext(response);  // respond immediately
    }
    public void onCompleted() {
      observer.onCompleted();
    }
  };
}
```

Use case: chat, real-time sync, collaborative editing

### 5.4 — Compatibility rules

**Safe changes:**
- Thêm field mới (tag mới) → OK
- Xóa field → `reserved` tag → OK
- Rename field → OK (tên không trên wire)
- Thêm enum value → OK (nếu có default handling)

**Breaking changes:**
- Đổi field type → BREAK (wire format khác)
- Đổi tag number → BREAK (old client đọc field khác)
- Reuse deleted tag → BREAK (old data interpret sai)
- Remove `optional` → BREAK (semantic change)

**So sánh với JSON:**
- JSON: thêm/xóa OK, đổi type fail at runtime
- Protobuf: thêm/xóa OK (với reserved), đổi type fail at compile time (codegen)

### 5.5 — Deadline propagation

```java
// Client set deadline
OrderServiceGrpc.OrderServiceBlockingStub stub = 
    OrderServiceGrpc.newBlockingStub(channel)
        .withDeadlineAfter(2, TimeUnit.SECONDS);

// gRPC tự động propagate qua header grpc-timeout
// Server thấy deadline trong Context
Context ctx = Context.current();
Deadline deadline = ctx.getDeadline();

// Child RPC kế thừa deadline cha
RiskServiceGrpc.RiskServiceBlockingStub riskStub = 
    RiskServiceGrpc.newBlockingStub(channel);
// Tự động có deadline từ parent context

// Client cancel → server thấy isCancelled()
if (responseObserver.isCancelled()) {
  return;  // cleanup và stop processing
}
```

**Why needed:**
- Prevent cascade failure (slow service → all upstream timeout)
- Resource cleanup (stop processing khi client không chờ nữa)
- Predictable latency (bounded execution time)

### 5.6 — Error model

**16 google.rpc.Code:**

```java
Status.OK                  // 0
Status.CANCELLED           // 1
Status.UNKNOWN             // 2
Status.INVALID_ARGUMENT    // 3
Status.DEADLINE_EXCEEDED   // 4
Status.NOT_FOUND           // 5
Status.ALREADY_EXISTS      // 6
Status.PERMISSION_DENIED   // 7
Status.RESOURCE_EXHAUSTED  // 8
Status.FAILED_PRECONDITION // 9
Status.ABORTED             // 10
Status.OUT_OF_RANGE        // 11
Status.UNIMPLEMENTED       // 12
Status.INTERNAL            // 13
Status.UNAVAILABLE         // 14
Status.DATA_LOSS           // 15
Status.UNAUTHENTICATED     // 16
```

**Rich error details:**

```protobuf
import "google/rpc/status.proto";
import "google/rpc/error_details.proto";

google.rpc.Status error = 1;
// Contains:
// - code: google.rpc.Code
// - message: human-readable
// - details: repeated google.protobuf.Any
//   - BadRequest.field_violations
//   - RetryInfo.retry_delay
//   - DebugInfo.stack_entries
```

**Usage:**

```java
// Server
StatusRuntimeException exception = new StatusRuntimeException(
    Status.INVALID_ARGUMENT
        .withDescription("Invalid order ID")
        .augmentDescription("Order ID must be non-empty")
);
responseObserver.onError(exception);

// Client
try {
  stub.getOrder(request);
} catch (StatusRuntimeException e) {
  System.err.println("Code: " + e.getStatus().getCode());
  System.err.println("Description: " + e.getStatus().getDescription());
}
```

### 5.7 — Interceptors

**Client interceptor (auth, metadata):**

```java
public class AuthInterceptor implements ClientInterceptor {
  @Override
  public <ReqT, RespT> ClientCall<ReqT, RespT> interceptCall(
      MethodDescriptor<ReqT, RespT> method,
      CallOptions callOptions,
      Channel next) {
    
    return new ForwardingClientCall.SimpleForwardingClientCall<ReqT, RespT>(
        next.newCall(method, callOptions)) {
      
      @Override
      public void start(Listener<RespT> responseListener, Metadata headers) {
        headers.put(AUTH_TOKEN_KEY, "Bearer " + getToken());
        super.start(responseListener, headers);
      }
    };
  }
}

// Usage
Channel channel = ClientInterceptors.intercept(
    ManagedChannelBuilder.forAddress("localhost", 50051).build(),
    new AuthInterceptor()
);
```

**Server interceptor (auth, logging, rate limit):**

```java
public class LoggingInterceptor implements ServerInterceptor {
  @Override
  public <ReqT, RespT> ServerCall.Listener<ReqT> interceptCall(
      ServerCall<ReqT, RespT> call,
      Metadata headers,
      ServerCallHandler<ReqT, RespT> next) {
    
    long startTime = System.currentTimeMillis();
    System.out.println("RPC: " + call.getMethodDescriptor().getFullMethodName());
    
    return new ForwardingServerCallListener.SimpleForwardingServerCallListener<ReqT>(
        next.startCall(call, headers)) {
      
      @Override
      public void onComplete() {
        long duration = System.currentTimeMillis() - startTime;
        System.out.println("Duration: " + duration + "ms");
        super.onComplete();
      }
    };
  }
}

// Usage
Server server = ServerBuilder.forPort(50051)
    .intercept(new LoggingInterceptor())
    .addService(new OrderServiceImpl())
    .build();
```

**Chain of responsibility:**

```java
Server server = ServerBuilder.forPort(50051)
    .intercept(new AuthInterceptor())      // 1. Auth check
    .intercept(new RateLimitInterceptor()) // 2. Rate limit
    .intercept(new LoggingInterceptor())   // 3. Logging
    .addService(new OrderServiceImpl())
    .build();
```

### 5.8 — Load balancing

**Client-side LB:**

```java
// Default: pick_first (chọn 1 address, stick với nó)
ManagedChannel channel = ManagedChannelBuilder
    .forTarget("dns:///orders.logifast.com:50051")
    .defaultLoadBalancingPolicy("pick_first")
    .build();

// Round-robin
ManagedChannel channel = ManagedChannelBuilder
    .forTarget("dns:///orders.logifast.com:50051")
    .defaultLoadBalancingPolicy("round_robin")
    .build();

// Weighted round-robin (cần custom LoadBalancerProvider)
```

**NameResolver:**

```java
// DNS resolver (default)
ManagedChannelBuilder.forTarget("dns:///service:50051");

// xDS (Envoy/Istio service discovery)
ManagedChannelBuilder.forTarget("xds:///service");
```

**gRPC-JSON transcoding (Envoy):**

```yaml
# Envoy config
http_filters:
  - name: envoy.filters.http.grpc_json_transcoder
    typed_config:
      "@type": type.googleapis.com/envoy.extensions.filters.http.grpc_json_transcoder.v3.GrpcJsonTranscoder
      proto_descriptor: "/etc/envoy/orders.desc"
      services: ["logifast.orders.OrderService"]
```

**So sánh L7 LB truyền thống:**
- L7 LB (nginx, HAProxy): round-robin theo connection, gRPC reuse connection → 1 server gánh tất
- Client-side LB: client biết tất cả server addresses, chọn per-RPC
- xDS: dynamic service discovery,︂ weight-based routing, circuit breaking

### 5.9 — HTTP/2 flow control (connection + stream window)

HTTP/2 có **hai cấp cửa sổ** (RFC 7540 §6.9), và gRPC stream sống trên cả hai:

- **Stream-level window**: cửa sổ riêng cho mỗi stream — sender chỉ được gửi DATA cho stream đó chừng nào window còn > 0.
- **Connection-level window**: cửa sổ chung cho **tất cả** stream trên cùng connection — mỗi byte DATA trừ vào **cả hai** cửa sổ cùng lúc.
- Cả hai khởi tạo ở **65,535 bytes** (mặc định `SETTINGS_INITIAL_WINDOW_SIZE`). Connection window chỉ tăng/giảm được qua `SETTINGS` + `WINDOW_UPDATE`; stream window qua cả hai.

**Cơ chế WINDOW_UPDATE:**

1. Sender gửi `DATA` → trừ window (cả connection lẫn stream).
2. Receiver **không** tự cộng window khi nhận — chỉ khi **application consume** dữ liệu (đọc khỏi buffer) mới gửi `WINDOW_UPDATE` để cộng lại.
3. Stream window = 0 → sender của stream đó **blocked** (phải đợi). Connection window = 0 → **mọi stream** trên connection blocked, kể cả stream đang healthy.

**Ảnh hưởng tới streaming gRPC:**

- Server streaming payload lớn: client nhận nhanh nhưng xử lý chậm → không consume → không WINDOW_UPDATE → server block giữa chừng → throughput tụt. Triệu chứng này thường bị hiểu nhầm là "network chậm" hoặc "server yếu".
- Nút thắt băng thông: `throughput ≤ window / RTT` (nguyên lý BDP — bandwidth-delay product).

| Window | RTT | Throughput tối đa |
|--------|-----|-------------------|
| 64 KiB (default HTTP/2) | 10 ms | ~6.5 MB/s |
| 64 KiB (default HTTP/2) | 50 ms | ~1.3 MB/s |
| 4 MiB | 50 ms | ~84 MB/s |

Ví dụ: server-streaming feed 50 MB/s qua link RTT 50 ms → window tối thiểu ≈ 50 MB/s × 0,05 s = **2,5 MB**. Window 64 KiB mặc định không đủ → stream "đứng hình" theo nhịp RTT.

```mermaid
sequenceDiagram
    participant C as Client (sender)
    participant S as Server (receiver)
    Note over C,S: stream window = 65,535 B, connection window = 65,535 B
    C->>S: DATA (16 KB) — cả 2 window trừ 16 KB
    S-->>C: WINDOW_UPDATE (stream +16 KB) — sau khi app consume
    S-->>C: WINDOW_UPDATE (connection +16 KB)
    C->>S: DATA (16 KB) tiếp tục...
    Note over S: App chậm, chưa consume<br/>stream window = 0 → sender blocked
    S->>S: App đọc message, release buffer
    S-->>C: WINDOW_UPDATE (stream +32 KB)
    C->>S: DATA stream tiếp tục
```

**Cấu hình ở grpc-java:**

```java
// Client — nâng flow-control window (đơn vị: bytes)
NettyChannelBuilder channelBuilder = NettyChannelBuilder
    .forAddress("orders.logifast.com", 50051)
    .flowControlWindow(4 * 1024 * 1024)  // 4 MiB thay vì default ~64 KiB
    .keepAliveTime(30, TimeUnit.SECONDS);

// Server — window 2 phía phải tương ứng
NettyServerBuilder serverBuilder = NettyServerBuilder
    .forPort(50051)
    .flowControlWindow(4 * 1024 * 1024);
```

**Checklist khi window là bottleneck:**
- Triệu chứng: throughput dao động theo RTT, bytes gửi ra cao nhưng client nhận thưa thớt; tăng CPU không cải thiện.
- Fix nhanh: tăng `flowControlWindow` **cả 2 phía** (chỉ 1 phía vẫn kẹt).
- Fix gốc: tăng tốc consumer (batch đọc, tách worker thread), hoặc giảm kích thước message.

### 5.10 — mTLS cho gRPC (configuration brief)

**TLS 1-way vs mTLS:**

| | TLS 1-way | mTLS |
|---|---|---|
| Client verify server | ✓ | ✓ |
| Server verify client | ✗ | ✓ (client phải xuất cert) |
| Dùng khi | Client tin server | Zero-trust, service-to-service |

**Server yêu cầu client certificate (grpc-netty):**

```java
SslContext serverSsl = GrpcSslContexts.forServer(
        new File("certs/server.pem"), new File("certs/server.key"))
    .trustManager(new File("certs/ca.pem"))   // CA ký client cert
    .clientAuth(ClientAuth.REQUIRE)           // BẮT BUỘC client presented cert
    .build();

Server server = NettyServerBuilder.forPort(50051)
    .sslContext(serverSsl)
    .addService(new OrderServiceImpl())
    .build();
```

**Client xuất certificate của mình:**

```java
SslContext clientSsl = GrpcSslContexts.forClient()
    .keyManager(new File("certs/client.pem"), new File("certs/client.key"))
    .trustManager(new File("certs/ca.pem"))   // CA ký server cert
    .build();

ManagedChannel channel = NettyChannelBuilder
    .forAddress("orders.logifast.com", 50051)
    .sslContext(clientSsl)
    .build();
```

**Những gì mTLS thực sự kiểm tra (4 lớp):**
1. **Chain**: cert client phải ký bởi CA mà server trust.
2. **Validity**: certificate chưa hết hạn.
3. **SAN (Subject Alternative Name)**: hostname/IP phải khớp — sai SAN = handshake fail dù cert "đúng".
4. **Revocation** (CRL/OCSP) — optional, hay bị bỏ sót nhất.

**Production notes:**
- **Rotation**: cert ngắn hạn (90 ngày) + auto-renew (cert-manager, SPIRE); xoay hot, không restart process.
- **SPIFFE/SPIRE**: identity dạng `spiffe://cluster/ns/orders/sa/orders` thay vì CN — dễ audit, chuẩn cho service mesh.
- **Không bao giờ** hardcode key trong image; nạp từ secret manager / file mounted tmpfs.
- Nếu đã chạy trong mesh (Istio/Linkerd): để Envoy sidecar terminate mTLS, app chỉ plain-text localhost — **đừng** tự xử lý cert hai lần.

### 5.11 — Observability: OpenTelemetry interceptors

**Vấn đề:** gRPC là binary trên HTTP/2 — access log kiểu nginx chỉ thấy `POST /` + `status=200`, không biết RPC nào chậm, retry nào lặp. Cần interceptor để:
1. Tạo **span** theo từng RPC (duration, status, method).
2. **Propagate trace** xuyên service qua gRPC metadata `traceparent`.
3. Đóng gói thành **metrics** (histogram latency, error rate).

**Interceptor wiring (opentelemetry-grpc instrumentation):**

```java
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.instrumentation.grpc.v1_6.OpenTelemetryServerInterceptor;
import io.opentelemetry.instrumentation.grpc.v1_6.OpenTelemetryClientInterceptor;

OpenTelemetry otel = /* SDK init: OTLP exporter → Jaeger/Tempo */;

// Server: span cho mỗi inbound RPC
Server server = ServerBuilder.forPort(50051)
    .intercept(OpenTelemetryServerInterceptor.create(otel))
    .addService(new OrderServiceImpl())
    .build();

// Client: span cho mỗi outbound RPC + inject traceparent vào metadata
ManagedChannel channel = ClientInterceptors.intercept(
    ManagedChannelBuilder.forAddress("orders.logifast.com", 50051).build(),
    OpenTelemetryClientInterceptor.create(otel));
```

*Lưu ý version:* suffix package (`v1_6`) theo dõi phiên bản gRPC mà instrumentation hỗ trợ — chọn artifact `opentelemetry-grpc-1.x` khớp version grpc-java đang dùng.

**Kết quả:** mỗi RPC có span với attribute `rpc.system=grpc`, `rpc.service=logifast.orders.OrderService`, `rpc.method=GetOrder`, `rpc.grpc.status_code`; span client là **child** của span server qua propagation → thấy full call-chain LogiFast, filter theo method, alert theo P99.

**Metrics tiêu chuẩn (OTel RPC semantic conventions):**
- `rpc.server.duration` / `rpc.client.duration` (histogram, ms)
- `rpc.server.responses.size` / `rpc.client.requests.size`
- Attribute chung: `rpc.system=grpc`, `rpc.grpc.status_code`

**Alternatives:**
- `io.grpc:grpc-opentelemetry` (chính thức từ grpc-java): `OpenTelemetryGrpc.newServerBuilderTelemetry(...)` — ít boilerplate hơn, cùng semantic conventions.
- Prometheus trực tiếp qua `MetricsServerInterceptor` của grpc-java — nếu chỉ cần metrics, không cần tracing.

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 — gRPC call sequence

```mermaid
sequenceDiagram
    participant Client
    participant Channel
    participant HTTP2
    participant Server
    
    Client->>Channel: getOrder(request)
    Channel->>Channel: Serialize to protobuf
    Channel->>Channel: Add deadline header
    Channel->>HTTP2: Send HTTP/2 frame
    HTTP2->>Server: Multiplexed stream
    Server->>Server: Deserialize
    Server->>Server: Check deadline
    Server->>Server: Process request
    Server->>HTTP2: Send response
    HTTP2->>Channel: Receive response
    Channel->>Channel: Deserialize
    Channel->>Client: Return Order
```

**Deadline propagation:**

```mermaid
sequenceDiagram
    participant Client
    participant ServiceA
    participant ServiceB
    
    Client->>ServiceA: RPC (deadline 5s)
    Note over ServiceA: Context deadline = 5s
    ServiceA->>ServiceB: RPC (inherits deadline)
    Note over ServiceB: Context deadline = 5s (or less)
    ServiceB-->>ServiceA: Response
    ServiceA-->>Client: Response
```

### 6.2 — Codegen pipeline

```mermaid
flowchart LR
    A[.proto file] --> B[protoc compiler]
    B --> C[protoc-gen-grpc-java]
    B --> D[protoc-gen-ts]
    B --> E[protoc-gen-go]
    C --> F[Java stubs]
    D --> G[TypeScript stubs]
    E --> H[Go stubs]
    F --> I[Compile + Use]
    G --> I
    H --> I
```

### 6.3 — HTTP/2 stream states

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> open: HEADERS frame
    open --> half_closed_local: END_STREAM sent
    open --> half_closed_remote: END_STREAM received
    half_closed_local --> closed: END_STREAM received
    half_closed_remote --> closed: END_STREAM sent
    closed --> [*]
    
    note right of open: Both sides can send
    note right of half_closed_local: Only receive
    note right of half_closed_remote: Only send
```

### 6.4 — REST vs GraphQL vs gRPC comparison

```mermaid
flowchart TB
    subgraph REST
      R1[HTTP/1.1] --> R2[JSON]
      R2 --> R3[Flexible schema]
      R3 --> R4[Browser native]
    end
    
    subgraph GraphQL
      G1[HTTP/1.1] --> G2[JSON]
      G2 --> G3[Query language]
      G3 --> G4[Client-driven]
    end
    
    subgraph gRPC
      GR1[HTTP/2] --> GR2[Protobuf]
      GR2 --> GR3[Contract-first]
      GR3 --> GR4[Codegen]
    end
```

### 6.5 — Generated classes (Java)

```mermaid
classDiagram
    class OrderServiceGrpc {
        +OrderServiceImplBase
        +OrderServiceBlockingStub
        +OrderServiceFutureStub
        +OrderServiceStub
    }
    
    class OrderServiceImplBase {
        +getOrder()
        +trackShipment()
        +importOrders()
        +validateOrders()
    }
    
    class OrderServiceBlockingStub {
        +getOrder()
        +trackShipment()
    }
    
    class Order {
        +getOrderId()
        +getCustomerId()
        +getStatus()
        +newBuilder()
    }
    
    OrderServiceGrpc --> OrderServiceImplBase
    OrderServiceGrpc --> OrderServiceBlockingStub
    OrderServiceImplBase --> Order
```

---

## PART 7 — Real-World Engineering

### Case 1 — Square (Cash App)

**Vấn đề:**
- Payment internals: hàng trăm service, hàng nghìn proto file
- Schema evolution: 1 thay đổi break 5 service
- Cross-team coordination: team A thay đổi proto,︌ team B không biết

**Giải pháp:**
- Contract-first: `.proto` là source of truth,︃ owned by domain team
- Buf.build: breaking change detection trong CI
- Proto registry: central repository, version-controlled
- Codegen pipeline: tự động generate + publish client libraries

**Kết quả:**
- 0 breaking change trong production (2 năm)
- Schema evolution time: 2 tuần → 2 ngày
- Cross-team dependency visibility: 100%

### Case 2 — Netflix

**Vấn đề:**
- 1000+ microservice, mix Java/Node.js/Python
- REST inter-service: high latency, large payload
- Migration challenge: không thể rewrite tất cả cùng lúc

**Giải pháp:**
- gRPC cho inter-service communication
- gRPC-JSON transcoding (Envoy) cho backward compatibility
- xDS cho service discovery + load balancing
- Gradual migration: REST → gRPC per service

**Kết quả:**
- Inter-service latency: -40%
- Payload size: -60%
- Zero-downtime migration (3 năm)

### Case 3 — Spotify

**Vấn đề:**
- Real-time sync: 10M user đồng thời
- WebSocket: connection overhead, scaling issue
- Multi-region: consistency challenge

**Giải pháp:**
- Bidirectional streaming cho real-time sync
- Deadline propagation chống cascade failure
- Multi-region deployment với xDS

**Kết quả:**
- Sync latency: 200ms → 50ms
- Connection count: -70% (HTTP/2 multiplexing)
- Cross-region consistency: < 100ms

### Case 4 — CockroachDB

**Vấn đề:**
- Distributed consensus (Raft): low latency required
- Range replication: server streaming cho data transfer
- Cross-datacenter: high latency, unreliable network

**Giải pháp:**
- gRPC cho Raft consensus
- Server streaming cho range replication
- Deadline + retry cho cross-datacenter

**Kết quả:**
- Consensus latency: < 10ms
- Replication throughput: 100MB/s per stream
- Cross-datacenter recovery: automatic

### Case 5 — Browser client

**Vấn đề:**
- Browser không hỗ trợ HTTP/2 raw (chỉ qua HTTPS)
- gRPC cần HTTP/2 features (trailing headers, streaming)
- CORS, proxy, firewall issues

**Giải pháp:**
- gRPC-Web: gRPC subset cho browser
- Envoy proxy: gRPC-Web → gRPC transcoding
- So sánh: gRPC-Web vs REST vs GraphQL over HTTP

**Khi nào dùng gRPC-Web:**
- Internal dashboard (control network)
- High-performance requirement
- Already have gRPC backend

**Khi nào KHÔNG dùng:**
- Public API (browser compatibility)
- Simple CRUD (REST đủ)
- Client-driven query (GraphQL tốt hơn)

---

## PART 8 — Failure Scenarios

### 8.1 — Deadline cascade

**Tình huống:**
- A → B (deadline 5s), B → C (deadline 3s)
- C slow → B timeout → A retry → overload

**Triệu chứng:**
- P99 latency tăng đột biến
- Error rate: DEADLINE_EXCEEDED spike
- CPU usage: 100% (retry storm)

**Fix:**
- Deadline propagation: B → C kế thừa deadline từ A
- Circuit breaker: fail fast khi C down
- Retry budget: giới hạn retry rate

### 8.2 — Schema evolution break

**Tình huống:**
- Developer đổi field type: `string user_id` → `int32 user_id`
- Old client crash: type mismatch
- Production down: 3 service fail

**Triệu chứng:**
- Error: INVALID_ARGUMENT, type mismatch
- Old client log: "unknown field type"
- New client OK,︅ old client fail

**Fix:**
- Buf breaking trong CI: block PR có breaking change
- Reserved tag: không reuse deleted field
- Versioning: v1, v2 service (nếu cần breaking)

### 8.3 — Head-of-line blocking HTTP/2

**Tình huống:**
- 1 stream mất gói tin
- Tất cả stream block (TCP retransmit)
- Latency spike: 500ms → 2s

**Triệu chứng:**
- P99 latency tăng,︄ P50 OK
- Packet loss rate: 1-2%
- Only affect long-lived connection

**Fix:**
- HTTP/3/QUIC: UDP-based, no HOL blocking
- Giảm stream count: multiplex ít RPC/connection
- Connection pooling: nhiều connection, round-robin

### 8.4 — Server streaming leak

**Tình huống:**
- Client disconnect (network drop)
- Server vẫn push events → memory leak
- OOM crash sau 2 giờ

**Triệu chứng:**
- Memory usage tăng dần
- GC pause: 500ms → 2s
- Active stream count: 10k (nhưng client thực: 5k)

**Fix:**
- Check `isCancelled()` sau mỗi event
- Cleanup resource khi stream close
- Heartbeat: detect dead connection

### 8.5 — LB không hiểu gRPC

**Tình huống:**
- L4 round-robin (nginx, HAProxy)
- gRPC reuse connection (HTTP/2 multiplexing)
- 1 server gánh tất cả RPC

**Triệu chứng:**
- Server 1: CPU 100%, Server 2-4: CPU 5%
- Latency: Server 1 P99 500ms,︅ others 50ms
- Connection count: all to Server 1

**Fix:**
- L7 LB (Envoy): understand gRPC, per-RPC routing
- Client-side LB: round_robin, pick_first
- gRPC-JSON transcoding: Envoy proxy

### 8.6 — Metadata quá lớn

**Tình huống:**
- Auth token: 10KB (JWT với nhiều claim)
- HPACK compression kém hiệu quả
- Bandwidth: 20% cho metadata

**Triệu chứng:**
- Network throughput: 80% payload, 20% metadata
- Latency: +10ms cho large metadata
- HPACK hit rate: < 50%

**Fix:**
- Token ngắn: JWT ID, lookup server-side
- Cache token: client-side cache, refresh 5 phút
- Compress: gzip cho large metadata (nếu cần)

### 8.7 — Debug binary wire

**Tình huống:**
- Client nhận error: INVALID_ARGUMENT
- Không biết field nào sai
- curl không đọc được protobuf binary

**Triệu chứng:**
- Error message: "invalid field"
- No visibility vào wire format
- Debug time: 2 giờ → không tìm ra

**Fix:**
- grpcurl: call gRPC từ command line
- grpcui: web UI cho gRPC (như Swagger)
- protoc --decode: decode binary → text

### 8.8 — TLS mismatch

**Tình huống:**
- Server: TLS enabled
- Client: plaintext
- Connection fail: TLS handshake error

**Triệu chứng:**
- Error: UNAVAILABLE, TLS handshake fail
- Server log: "unknown protocol"
- Client log: "connection refused"

**Fix:**
- NegotiationTLS: auto-detect TLS/plaintext
- Cert rotation: automation (Let's Encrypt, Vault)
- mTLS: mutual authentication (zero-trust)

### 8.9 — Retry storm

**Tình huống:**
- Server down 10 giây
- All client retry đồng loạt
- Server overload khi restart

**Triệu chứng:**
- CPU spike khi server restart
- Latency: 5s → 30s (retry queue)
- Error rate: 100% → 50% → 100% (oscillate)

**Fix:**
- Exponential backoff: 1s, 2s, 4s, 8s
- Jitter: random delay, avoid synchronized retry
- Retry budget: giới hạn retry rate (10% of total)

### 8.10 — Observability gap

**Tình huống:**
- Error code: UNKNOWN (generic)
- Không biết root cause
- Debug time: 4 giờ

**Triệu chứng:**
- Error log: "UNKNOWN error"
- No stack trace, no context
- Metric: error rate tăng, nhưng không biết tại sao

**Fix:**
- Rich error details: google.rpc.Status + Any details
- OpenTelemetry: distributed tracing
- Structured logging: JSON log với correlation ID

---

## PART 9 — Engineering Trade-offs (bảng)

### Bảng 1 — REST vs GraphQL vs gRPC

| Tiêu chí | REST | GraphQL | gRPC |
|---|---|---|---|
| **Transport** | HTTP/1.1 | HTTP/1.1 | HTTP/2 |
| **Payload format** | JSON | JSON | Protobuf (binary) |
| **Latency** | cao (text parsing) | cao (query parsing) | thấp (binary) |
| **Payload size** | lớn (field names) | lớn (field names) | nhỏ (tag numbers) |
| **Browser support** | native | native | cần gRPC-Web proxy |
| **Streaming** | SSE, WebSocket | Subscription | native (4 patterns) |
| **Contract evolution** | flexible (add/remove) | flexible (schema) | strict (compatibility rules) |
| **Codegen** | OpenAPI (optional) | Apollo CLI | bắt buộc (protoc) |
| **Tooling** | curl, Postman | GraphQL Playground | grpcurl, grpcui |
| **Learning curve** | thấp | trung bình | cao |
| **Debugging** | dễ (JSON readable) | dễ (JSON readable) | khó (binary, cần tool) |
| **Caching** | HTTP cache | phức tạp | không có HTTP cache |
| **Idempotency** | HTTP methods | không có | không có |
| **Versioning** | URL, header | schema evolution | proto file, reserved |
| **Security** | HTTPS, OAuth | HTTPS, OAuth | TLS, mTLS, OAuth |
| **Observability** | HTTP status, logs | query complexity | gRPC status, tracing |
| **Use case** | public API, CRUD | client-driven query | inter-service, streaming |

### Bảng 2 — 4 RPC patterns

| Pattern | Use case | Độ phức tạp | HTTP/2 stream |
|---|---|---|---|
| **Unary** | CRUD, simple query | thấp | 1 request, 1 response |
| **Server streaming** | Real-time feed, tracking | trung bình | 1 request, N responses |
| **Client streaming** | Bulk upload, batch | trung bình | N requests, 1 response |
| **Bidirectional** | Chat, real-time sync | cao | N requests, N responses |

### Bảng 3 — Schema evolution rules

| Thay đổi | Safe/Unsafe | Lý do |
|---|---|---|
| Thêm field mới | ✅ Safe | Old client ignore field mới |
| Xóa field | ✅ Safe (nếu reserved) | Old client gửi, new server ignore |
| Rename field | ✅ Safe | Tên không trên wire |
| Đổi field type | ❌ Unsafe | Wire format khác, decode fail |
| Đổi tag number | ❌ Unsafe | Old client đọc field khác |
| Reuse deleted tag | ❌ Unsafe | Old data interpret sai |
| Thêm enum value | ✅ Safe (nếu có default) | Old client thấy unknown value |
| Remove `optional` | ❌ Unsafe | Semantic change |

### Bảng 4 — Error handling mapping

| HTTP status | gRPC Code | GraphQL errors |
|---|---|---|
| 200 OK | OK | data |
| 400 Bad Request | INVALID_ARGUMENT | errors (validation) |
| 401 Unauthorized | UNAUTHENTICATED | errors (auth) |
| 403 Forbidden | PERMISSION_DENIED | errors (permission) |
| 404 Not Found | NOT_FOUND | errors (not found) |
| 409 Conflict | ALREADY_EXISTS | errors (conflict) |
| 429 Too Many Requests | RESOURCE_EXHAUSTED | errors (rate limit) |
| 500 Internal Server Error | INTERNAL | errors (internal) |
| 503 Service Unavailable | UNAVAILABLE | errors (unavailable) |
| 504 Gateway Timeout | DEADLINE_EXCEEDED | errors (timeout) |

---

## PART 10 — Hands-on Labs

### Lab 1 — gRPC Java với 4 RPC patterns (45-60 phút)

**Mục tiêu:** tự tay viết `.proto`,︅ chạy codegen, triển khai 4 RPC patterns,︈ đo latency và payload.

**Bước:**

1. Viết file `shipment.proto`:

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
  rpc GetShipment(Shipment) returns (Shipment);
  rpc TrackLocation(TrackRequest) returns (stream LocationUpdate);
  rpc ImportShipments(stream ImportRequest) returns (ImportResponse);
  rpc ValidateShipments(stream ValidateRequest) returns (stream ValidateResponse);
}
```

2. Chạy codegen:

```bash
./gradlew generateProto
```

3. Triển khai server với 4 RPC methods (như Code A PART 3).︃

4. Thêm interceptors:

```java
Server server = ServerBuilder.forPort(50051)
    .intercept(new DeadlineInterceptor())
    .intercept(new LoggingInterceptor())
    .addService(new ShipmentServiceImpl())
    .build();
```

5. Client test 4 patterns:

```java
// Unary
Shipment response = blockingStub.getShipment(request);

// Server streaming
Iterator<LocationUpdate> updates = blockingStub.trackLocation(trackRequest);

// Client streaming
StreamObserver<ImportRequest> observer = asyncStub.importShipments(responseObserver);

// Bidirectional
StreamObserver<ValidateRequest> observer = asyncStub.validateShipments(responseObserver);
```

6. Đo latency và payload:

```java
// Latency
long start = System.currentTimeMillis();
stub.getShipment(request);
long latency = System.currentTimeMillis() - start;

// Payload size
byte[] protobuf = shipment.toByteArray();
String json = objectMapper.writeValueAsString(shipment);
System.out.println("Protobuf: " + protobuf.length + " bytes");
System.out.println("JSON: " + json.getBytes().length + " bytes");
```

**Acceptance criteria:**

- [ ] 4 RPC chạy đúng (unary, server streaming, client streaming, bidirectional)
- [ ] Client cancel → server dừng (deadline propagation)
- [ ] Payload protobuf < 50% kích thước JSON
- [ ] Latency unary < 50ms (local)
- [ ] Server streaming nhận đủ 10 events

### Lab 2 — Client Node.js/TypeScript gọi server Java (30-40 phút)

**Mục tiêu:** cross-language call, server streaming với async iteration,︅ error code mapping.

**Bước:**

1. Setup Node.︅js project:

```bash
npm init -y
npm install @grpc/grpc-js @grpc/proto-loader
```

2. Copy `shipment.proto` từ Lab 1.︉

3. Viết client:

```javascript
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const packageDef = protoLoader.loadSync('shipment.proto', {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true
});

const proto = grpc.loadPackageDefinition(packageDef).logifast.shipment;
const client = new proto.ShipmentService('localhost:50051', 
    grpc.credentials.createInsecure());

// Unary
client.getShipment(shipment, (err, response) => {
  if (err) {
    console.error('Error:', err.code, err.details);
    return;
  }
  console.log('Shipment:', response);
});

// Server streaming với async iteration
const call = client.trackLocation({ shipment_id: 'ship_123' });

call.on('data', (update) => {
  console.log('Location:', update.latitude, update.longitude);
});

call.on('end', () => {
  console.log('Stream ended');
});

call.on('error', (err) => {
  console.error('Stream error:', err.code, err.details);
});
```

4. Map error code:

```javascript
const grpc = require('@grpc/grpc-js');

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

client.getShipment(shipment, (err, response) => {
  if (err) {
    const errorType = mapErrorCode(err.code);
    console.error('Error type:', errorType);
  }
});
```

**Acceptance criteria:**

- [ ] Cross-language call OK (Node.js → Java)
- [ ] Server streaming nhận đủ 10 events
- [ ] Error code mapping đúng (INVALID_ARGUMENT → BAD_REQUEST)
- [ ] Client handle disconnect gracefully

### Lab 3 — Schema evolution + buf breaking (20-30 phút)

**Mục tiêu:** hiểu compatibility rules, dùng buf breaking detect breaking change, integrate vào CI.

**Bước:**

1. Install buf:

```bash
brew install buf  # macOS
# or
curl -sSL "https://github.com/bufbuild/buf/releases/download/v1.28.1/buf-$(uname -s)-$(uname -m)" -o /usr/local/bin/buf
chmod +x /usr/local/bin/buf
```

2. Tạo proto v1:

```protobuf
// shipment_v1.proto
syntax = "proto3";
package logifast.shipment;

message Shipment {
  string shipment_id = 1;
  string origin = 2;
  string destination = 3;
}
```

3. Commit v1:

```bash
git add shipment_v1.proto
git commit -m "Add shipment proto v1"
```

4. Tạo proto v2 (breaking change):

```protobuf
// shipment_v2.proto
syntax = "proto3";
package logifast.shipment;

message Shipment {
  int32 shipment_id = 1;  // BREAKING: đổi type string → int32
  string origin = 2;
  string destination = 3;
  string status = 4;      // Safe: thêm field mới
}
```

5. Chạy buf breaking:

```bash
buf breaking --against .git#branch=main shipment_v2.proto
```

**Expected output:**

```none
shipment_v2.proto:4:3:Field "1" on message "Shipment" changed type from "string" to "int32".
```

6. Fix breaking change:

```protobuf
// shipment_v2_fixed.proto
syntax = "proto3";
package logifast.shipment;

message Shipment {
  string shipment_id = 1;   // Keep original type
  string origin = 2;
  string destination = 3;
  string status = 4;        // Safe: thêm field mới
}
```

7. Chạy lại buf breaking:

```bash
buf breaking --against .git#branch=main shipment_v2_fixed.proto
# No output = pass
```

8. Integrate vào CI (GitHub Actions):

```yaml
# .github/workflows/proto-check.yml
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

**Acceptance criteria:**

- [ ] buf breaking detect 3 loại breaking change (đổi type, đổi tag, reuse tag)
- [ ] CI block PR có breaking change
- [ ] Safe change (thêm field) pass buf breaking
- [ ] Hiểu được khi nào cần versioning (v1, v2 service)

---

## PART 11 — Staff Engineer Perspective

### Senior Engineer — Viết đúng .proto, dùng deadline/timeout

**Case cụ thể:** Payment service gọi Risk service

**Yêu cầu:**
- Timeout 2s (risk check không được chậm hơn)
- Retry 3 lần với exponential backoff + jitter
- Đo P99 trước/sau migration

**Implementation:**

```java
// Client
OrderServiceGrpc.OrderServiceBlockingStub stub = 
    OrderServiceGrpc.newBlockingStub(channel);

RetryPolicy retryPolicy = RetryPolicy.builder()
    .maxAttempts(3)
    .initialBackoff(Duration.ofMillis(100))
    .maxBackoff(Duration.ofSeconds(1))
    .backoffMultiplier(2.0)
    .jitter(0.2)
    .build();

try {
  RiskAssessment assessment = stub
      .withDeadlineAfter(2, TimeUnit.SECONDS)
      .withWaitForReady()
      .assessRisk(paymentRequest);
} catch (StatusRuntimeException e) {
  if (e.getStatus().getCode() == Status.Code.DEADLINE_EXCEEDED) {
    // Log + alert
    metrics.increment("risk_check_timeout");
  }
  throw e;
}
```

**Debug bằng grpcurl:**

```bash
# List services
grpcurl -plaintext localhost:50051 list

# Describe service
grpcurl -plaintext localhost:50051 describe logifast.orders.OrderService

# Call method
grpcurl -plaintext -d '{"order_id": "order_123"}' \
  localhost:50051 logifast.orders.OrderService/GetOrder
```

**Kết quả:**
- P99 latency: 380ms → 120ms (-68%)
- Timeout rate: 5% → 0.5%
- Payload size: 22KB → 1.8KB (-92%)

### Staff Engineer — Thiết kế gRPC cho 50 service

**Case cụ thể:** LogiFast migrate 12 service từ REST → gRPC

**Yêu cầu:**
- Zero-downtime migration (3 tháng)
- Schema evolution strategy
- Load balancing: client-side vs server-side
- Public REST API vẫn hoạt động

**Architecture decisions:**

1. **Contract-first:**
   - `.proto` owned by domain team
   - Buf.build CI: breaking change detection
   - Proto registry: central repository

2. **Migration strategy:**
   - Phase 1: gRPC inter-service, REST public API
   - Phase 2: gRPC-JSON transcoding (Envoy) cho backward compatibility
   - Phase 3: Gradual deprecate REST endpoints

3. **Load balancing:**
   - Client-side LB: round_robin cho stateless service
   - xDS: dynamic service discovery,︂ weight-based routing
   - Envoy: gRPC-JSON transcoding, rate limiting

4. **Schema evolution:**
   - Thêm field: OK
   - Xóa field: reserved tag
   - Breaking change: versioning (v1, v2 service)

**Rollout checklist:**

```markdown
## Service migration checklist

- [ ] Proto file reviewed by 2 engineers
- [ ] Buf breaking pass
- [ ] Load test: P99 < 100ms, error rate < 0.1%
- [ ] Canary deploy: 5% traffic, 1 hour
- [ ] Monitor: error rate, latency, CPU
- [ ] Rollback plan: revert to REST (Envoy routing)
- [ ] Documentation: API contract, error codes
```

**Kết quả:**
- Migration time: 3 tháng (zero-downtime)
- Latency: -60% (inter-service)
- Payload size: -70%
- Public REST API: vẫn hoạt động (Envoy transcoding)

### Principal Engineer — Định hình chiến lược API

**Case cụ thể:** Công ty 1000 engineer, 200 service

**Yêu cầu:**
- Chiến lược API: khi nào gRPC vs REST vs GraphQL
- Multi-region deployment
- mTLS/SPIFFE cho zero-trust
- Cost-benefit analysis

**API strategy:**

```markdown
## API strategy

### gRPC (inter-service)
- Use case: service-to-service communication
- Why: low latency, contract-first, streaming
- When: high-throughput, low-latency requirement

### REST (public API)
- Use case: external API, third-party integration
- Why: browser native, simple, widely understood
- When: public API, CRUD operations

### GraphQL (BFF - Backend for Frontend)
- Use case: mobile app, web app
- Why: client-driven query, flexible schema
- When: complex UI, multiple data sources

### Migration path
- REST → gRPC: inter-service (high priority)
- REST → GraphQL: BFF layer (mobile/web)
- Keep REST: public API (external)
```

**Multi-region architecture:**

```markdown
## Multi-region deployment

### Service discovery
- xDS: global service registry
- Locality-aware routing: prefer same region
- Failover: cross-region fallback

### Data consistency
- Strong consistency: same region
- Eventual consistency: cross-region (CRDT, conflict resolution)

### mTLS/SPIFFE
- Zero-trust: every service authenticate
- SPIFFE ID: service identity
- Cert rotation: automatic (Vault, cert-manager)
```

**Training plan (3 tháng):**

```markdown
## Training plan

### Month 1: Foundation
- Week 1: Protobuf basics, wire format
- Week 2: gRPC unary, server streaming
- Week 3: Client streaming, bidirectional
- Week 4: Deadline, error handling, interceptors

### Month 2: Production
- Week 5: Load balancing, service discovery
- Week 6: TLS/mTLS, security
- Week 7: Observability (OpenTelemetry)
- Week 8: Schema evolution, buf breaking

### Month 3: Advanced
- Week 9: gRPC-JSON transcoding
- Week 10: Multi-region deployment
- Week 11: Performance tuning
- Week 12: Case study, migration planning
```

**Adoption criteria:**

```markdown
## Adoption criteria

### Phase 1 (Month 1-2)
- 5 pilot services migrate to gRPC
- 50 engineers trained
- Proto registry setup
- Buf CI integrated

### Phase 2 (Month 3-6)
- 50 services migrate to gRPC
- 200 engineers trained
- Multi-region deployment
- mTLS enabled

### Phase 3 (Month 6-12)
- 200 services migrate to gRPC
- 1000 engineers trained
- Full observability
- Cost optimization
```

**Cost-benefit analysis:**

```markdown
## Cost-benefit

### Costs
- Training: 3 tháng × 1000 engineer = 3000 engineer-hours
- Migration: 200 service × 2 tuần = 4000 engineer-hours
- Infrastructure: Envoy cluster, xDS control plane
- Tooling: Buf.build, grpcui, OpenTelemetry

### Benefits
- Latency: -60% → better user experience
- Bandwidth: -70% → lower network cost
- Reliability: contract-first → fewer breaking changes
- Developer productivity: codegen → faster development

### ROI
- Payback period: 6 tháng
- 3-year savings: $2M (network cost + incident reduction)
```

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm

**Câu 1:** gRPC dùng transport nào?︎
- A) HTTP/1.1
- B) HTTP/2
- C) WebSocket
- D) Raw TCP

**Câu 2:** Field tag 1-15 chiếm bao nhiêu byte trên wire?︄
- A) 1 byte
- B) 2 bytes
- C) 4 bytes
- D) 8 bytes

**Câu 3:** RPC pattern nào phù hợp cho real-time feed?︃
- A) Unary
- B) Server streaming
- C) Client streaming
- D) Bidirectional streaming

**Câu 4:** Thay đổi schеma nàο là breaking?
- A) Thêm field mới
- B) Đổi field type
- C) Rename field
- D) Thêm enum value

**Câu 5:** Error code nào biểu thị timeout?
- A) INVALID_ARGUMENT
- B) NOT_FOUND
- C) DEADLINE_EXCEEDED
- D) UNAVAILABLE

### 3 câu ngắn

**Câu 6:** Giải thích deadline propagation và vì sao cần.︂ Cho ví dụ cụ thể khi không có deadline propagation dẫn đến vấn đề gì.

**Câu 7:** So sánh gRPC streaming với WebSocket.︎ Khi nào chọn cái nào?︊ Cho ví dụ use case cụ thể.︉

**Câu 8:** Tại sao browser không thể gọi gRPC trực tiếp? Giải thích kỹ thuật và giải pháp (gRPC-Web).

### 2 câu mở

**Câu 9:** Thiết kế migration plan từ REST → gRPC cho 20 service,︃ zero-downtime. Bao gồm:
- Phase nào, thời gian bao lâu
- Chiến lược backward compatibility
- Rollback plan
- Monitoring metrics

**Câu 10:** Phân tích case: P99 gRPC latency 500ms (expected < 100ms).
- Cách debug (tools, metrics, logs)
- Nguyên nhân khả dĩ (5 lý do)
- Bằng chứng thu thập cho mỗi nguyên nhân
- Fix strategy cho từng nguyên nhân

### 1 câu Staff

**Câu 11:** Công ty bạn có 100 service,︅ 500 engineer, đang dùng REST inter-service.︉ Thiết kế chiến lược gRPC adoption:
- 90-day plan (3 phase)
- Schema evolution strategy
- Training plan
- Success metrics
- Risk mitigation

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** gRPC = gì?
- **A:** HTTP/2 + Protocol Buffers + codegen-first contract. Không phải "REST nhanh hơn", mà là paradigm khác: contract-first, binary serialization, cross-language codegen.

**Flashcard 2:**
- **Q:** 4 RPC patterns và use case từng cái?︂
- **A:** 
  - Unary: CRUD, simple query (1 request → 1 response)
  - Server streaming: real-time feed, tracking (1 request → N responses)
  - Client streaming: bulk upload, batch (N requests → 1 response)
  - Bidirectional: chat, real-time sync (N requests → N responses)

**Flashcard 3:**
- **Q:** Field tag 1-15 vs 16-2047, wire types?
- **A:** 
  - Tag 1-15: 1 byte header (tag + wire type) → dùng cho frequent fields
  - Tag 16-2047: 2 byte header
  - Wire types: 0=VARINT, 1=64-bit, 2=LENGTH_DELIMITED, 5=32-bit

**Flashcard 4:**
- **Q:** Schema evolution: thêm field OK?︃ Đổi type?
- **A:** 
  - Thêm field: OK (old client ignore)
  - Đổi type: BREAKING (wire format khác)
  - Đổi tag: BREAKING (old client đọc field khác)
  - Rename: OK (tên không trên wire)

**Flashcard 5:**
- **Q:** Deadline propagation + cancel hoạt động thế nào?︂
- **A:** 
  - Client set deadline → gRPC propagate qua header grpc-timeout
  - Server thấy deadline trong Context.current()
  - Child RPC kế thừa deadline cha
  - Client cancel → server thấy isCancelled() trên StreamObserver

**Flashcard 6:**
- **Q:** DEADLINE_EXCEEDED vs UNAVAILABLE khác gì?︇
- **A:** 
  - DEADLINE_EXCEEDED: timeout (operation took too long)
  - UNAVAILABLE: service down (cannot connect, service unavailable)
  - Retry strategy: DEADLINE_EXCEEDED → increase timeout; UNAVAILABLE → retry with backoff

**Flashcard 7:**
- **Q:** Client-side vs server-side LB,︈ khi nào chọn cái nào?︊
- **A:** 
  - Client-side: client biết tất cả server addresses, chọn per-RPC (round_robin, pick_first)
  - Server-side: L7 LB (Envoy) route per-RPC, cần hiểu gRPC protocol
  - Khi nào chọn client-side: stateless service, simple deployment
  - Khi nào chọn server-side: complex routing, rate limiting, transcoding

**Flashcard 8:**
- **Q:** gRPC-Web là gì, khi nào dùng?︉
- **A:** 
  - gRPC-Web: gRPC subset cho browser (không cần HTTP/2 raw)
  - Cần Envoy proxy: gRPC-Web → gRPC transcoding
  - Khi nào dùng: internal dashboard, high-performance requirement, already have gRPC backend
  - Khi nào KHÔNG dùng: public API (browser compatibility), simple CRUD (REST đủ)

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

gRPC = HTTP/2 + Protobuf + codegen. Contract-first paradigm, không phải "REST nhanh hơn". 4 RPC patterns: unary, server streaming, client streaming, bidirectional. Chọn REST/GraphQL/gRPC theo use case: inter-service → gRPC, public API → REST, client-driven query → GraphQL.

### Completion checklist

- [ ] Viết được `.proto` với message, enum, oneof, map, repeated, service
- [ ] Chạy được codegen cho Java 17 và TypeScript/Node.js
- [ ] Triển khai được 4 RPC patterns (unary, server streaming, client streaming, bidirectional)
- [ ] So sánh được REST/GraphQL/gRPC bằng bảng 15 tiêu chí
- [ ] Debug được gRPC call bằng grpcurl, grpcui
- [ ] Thiết kế được schema evolution strategy với buf breaking trong CI
- [ ] Hiểu được deadline propagation, error model (16 codes), interceptors
- [ ] Giải thích được khi nào chọn client-side vs server-side load balancing

### Sơ đồ tổng kết

```mermaid
flowchart TB
    subgraph Application
      A[Your Code]
    end
    
    subgraph gRPC
      B[Stub/Client]
      C[Interceptor]
      D[Serializer]
    end
    
    subgraph HTTP/2
      E[Multiplexing]
      F[HPACK]
      G[Binary Frame]
    end
    
    subgraph Transport
      H[TCP/TLS]
    end
    
    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
```

### Liên kết bài

**Bài trước (Lesson 58 — OS/Linux Process Model):**
- Process/thread model ảnh hưởng concurrency của gRPC server
- Thread pool (Java) vs event loop (Node.js) → chọn kiến trúc phù hợp
- Context switching overhead → HTTP/2 multiplexing giảm connection overhead

**Bài sau (Lesson 60 — TCP/TLS/DNS Internals):**
- HTTP/2 chạy trên TCP → hiểu TCP handshake,︍ congestion control
- TLS cho mTLS → certificate chain,︉ validation
- DNS cho service discovery → NameResolver,︅ xDS

### Tài liệu tham khảo

- grpc.io — official documentation, tutorials
- protobuf.dev — programming guides, language reference
- buf.build — documentation, breaking change detection
- "gRPC: Up and Running" — book by Kasun Indrasiri
- "Protocol Buffers" — Google developers guide

---

**Hết Lesson 59 — gRPC and Protobuf.**