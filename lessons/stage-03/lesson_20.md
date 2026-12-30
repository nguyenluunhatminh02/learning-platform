# Lesson 20 — Message Queues: RabbitMQ, Kafka và SQS — Chọn, Thiết kế và Vận hành Hệ thống Async cho Production

> **Stage 3 | Module: Message Queues | Bài cuối module**
> Bài trước: `stage-03/lesson_19.html` — Cache Invalidation Strategies and Pitfalls
> Bài sau: `stage-04/lesson_21.html` — Distributed Systems Fundamentals and CAP Theorem
> Ngôn ngữ: Tiếng Việt · Code: Java 17 + TypeScript/Node.js · Thời lượng ước tính: 120–150 phút

---

## PART 1 – Learning Objectives

**Tên bài**: Message Queues: RabbitMQ, Kafka và SQS — Chọn, Thiết kế và Vận hành Hệ thống Async cho Production

**Module**: Message Queues (Lesson 20 — bài tổng hợp & so sánh ba hệ thống)

**Objectives** — dẫn bằng câu hỏi Socratic: *"Vì sao gọi API đồng bộ có thể sập cả hệ thống?"*

1. Phân biệt triết lý thiết kế: **broker routing (RabbitMQ)** vs **distributed log (Kafka)** vs **managed queue (SQS)** — mỗi bên giải quyết bài toán gì, và *không* giải quyết gì.
2. Đọc & giải thích internals: RabbitMQ (exchange/queue/binding, Erlang processes, publisher confirm, quorum queues), Kafka (partition, offset, ISR, exactly-once semantics với transaction + idempotency), SQS (Standard vs FIFO, visibility timeout, at-least-once, DLQ).
3. Đọc được code production: producer/consumer Java 17 (Spring AMQP, kafka-clients, AWS SDK v3 SQS) và TypeScript (amqplib, kafkajs, @aws-sdk/client-sqs).
4. Nhận diện failure modes: message loss, duplicate, poison message, head-of-line blocking, consumer lag, out-of-order, broker down.
5. Đưa ra quyết định kiến trúc có lập luận trade-off: throughput vs ordering vs operational cost vs vendor lock-in.

**Prerequisites**: Lesson 19 (Cache Invalidation Strategies and Pitfalls), kiến thức REST/HTTP, basic networking, Docker; nên đã đọc module distributed caching ở stage-02.

**Estimated time**: 120–150 phút (đọc 40' + lab 60' + assessment 30').

**Liên hệ**:
- Bài trước (Cache Invalidation) → cache chống hotspot và giảm tải đọc; nhưng cache không giải quyết được *điều phối work* bất đồng bộ — đó chính là chỗ MQ bước vào.
- Bài sau (CAP Theorem) → message queue là cơ chế eventual consistency trong partition; message loss/rebalance chính là một dạng "partition tolerance" cần lên kế hoạch.

---

## PART 2 – Problem First

### Kịch bản production: "ShopNhanh" sập trong Black Friday

Hệ thống e-commerce ShopNhanh có endpoint `POST /orders` gọi **đồng bộ 5 dịch vụ downstream**: payment, inventory, notification, shipping, analytics. Mỗi downstream trung bình 300ms.

```
5000 rps × 5 downstream × 300ms ≈ 7500 concurrent downstream calls
```

Black Friday, traffic ×20. Payment gateway (bên thứ ba) timeout 3s. Web container/thread pool cạn kiệt — và **toàn bộ API sập dây chuyền**, kể cả `GET /products` vốn không liên quan gì đến payment. Một dependency chậm đã biến thành một incident cấp 1.

### Câu hỏi Socratic mở bài

1. Nếu tách `POST /orders` thành "ghi nhận đơn" (nhớ nhanh, trả 202 Accepted) và "xử lý hậu kỳ" (payment, inventory, shipping...), bạn cần gì để truyền dữ liệu giữa hai phần **mà không mất đơn hàng**?
2. Redis `LPUSH`/`BRPOP` có được không? (Được — nhưng: không có ack semantics, không có retry/DLQ, fan-out thủ công, không có backpressure.)
3. DB polling (`SELECT ... FOR UPDATE SKIP LOCKED`) có được không? (Được — nhưng: polling cost, locking contention, không fan-out, schema của "queue" trộn vào domain DB.)
4. **Vì sao industry vẫn có 3 công nghệ "queue" khác nhau mà không hợp nhất thành 1?** — Vì mỗi bài toán đòi hỏi guarantee khác nhau: routing phức tạp, replay/retention, hay "không muốn quản broker".

### Vì sao cần MQ

| Khái niệm | Ý nghĩa |
|---|---|
| **Decoupling** | Producer không biết consumer tồn tại, không biết có bao nhiêu consumer |
| **Buffering / absorb burst** | Peak 20× được tiêu thụ dần ở tốc độ consumer xử lý được, không đẩy backpressure về web tier |
| **Retry + backoff pattern** | Transient failure được retry có kiểm soát thay vì retry trong request thread |
| **Fan-out** | 1 event → N services (notification, analytics, search index) mà producer không đổi code |
| **Parallelism** | Scale consumers độc lập với producers |

### Preview 3 case study sẽ giải quyết

1. **RabbitMQ** — routing phức tạp: `order.created` → exchange topic → binding `order.*` → queue notification/email/inventory.
2. **Kafka** — event streaming: clickstream, CDC, cần replay và retention dài.
3. **SQS** — queue đơn giản serverless: team nhỏ, AWS-native, không muốn运维 broker.

---

## PART 3 – Runnable Code First

### Code A — TypeScript: so sánh 3 broker trên cùng bài toán "đơn hàng"

#### Chuẩn bị (docker-compose.yml)

```yaml
# docker-compose.yml
services:
  rabbitmq:
    image: rabbitmq:3-management
    ports: ["5672:5672", "15672:15672"]
  kafka:
    image: bitnami/kafka:3.7
    environment:
      - KAFKA_CFG_NODE_ID=0
      - KAFKA_CFG_PROCESS_ROLES=controller,broker
      - KAFKA_CFG_CONTROLLER_QUORUM_VOTERS=0@kafka:9093
      - KAFKA_CFG_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093
      - KAFKA_CFG_ADVERTISED_LISTENERS=PLAINTEXT://localhost:9092
      - KAFKA_CFG_CONTROLLER_LISTENER_NAMES=CONTROLLER
      - KAFKA_CFG_AUTO_CREATE_TOPICS_ENABLE=true
    ports: ["9092:9092"]
  localstack:
    image: localstack/localstack:3
    ports: ["4566:4566"]
    environment:
      - SERVICES=sqs
```

```
docker compose up -d
npm i amqplib kafkajs @aws-sdk/client-sqs
npx tsx order-flow.ts rabbit|kafka|sqs
```

#### order-flow.ts

```typescript
// order-flow.ts — chạy: npx tsx order-flow.ts rabbit|kafka|sqs
import amqp from "amqplib";
import { Kafka, Partitioners, logLevel } from "kafkajs";
import {
  SQSClient,
  CreateQueueCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from "@aws-sdk/client-sqs";

interface MessageBus {
  publish(msg: OrderEvent): Promise<void>;
  subscribe(handler: (msg: OrderEvent, meta: any) => Promise<void>): Promise<void>;
}

interface OrderEvent {
  messageId: string;      // idempotency key
  correlationId: string;  // trace end-to-end
  type: string;           // order.created | order.paid
  orderId: string;
  payload: Record<string, unknown>;
  attempt: number;
}

// ─────────────────────────────────────────────
// 1) RabbitMQ: topic exchange + DLX + confirms
// ─────────────────────────────────────────────
class RabbitBus implements MessageBus {
  private conn!: amqp.ChannelModel;
  private ch!: amqp.Channel;

  async connect() {
    this.conn = await amqp.connect("amqp://localhost");
    this.ch = await this.conn.createChannel(); // publisher confirms
    await this.ch.assertExchange("orders.topic", "topic", { durable: true });
    // Poison message → DLQ
    await this.ch.assertExchange("orders.dlx", "direct", { durable: true });
    await this.ch.assertQueue("orders.dlq", { durable: true });
    await this.ch.bindQueue("orders.dlq", "orders.dlx", "poison");
  }

  async publish(e: OrderEvent) {
    // publish với confirm: trả về khi broker đã nhận (durable store)
    this.ch.publish("orders.topic", `order.${e.type.split(".")[1]}`,
      Buffer.from(JSON.stringify(e)),
      { persistent: true, messageId: e.messageId, contentType: "application/json" });
    await this.ch.waitForConfirms(); // ← await ack từ broker
    console.log(`[rabbit] published ${e.messageId} key=order.${e.type.split(".")[1]}`);
  }

  async subscribe(handler: (m: OrderEvent, meta: any) => Promise<void>) {
    const q = "orders.inventory";
    await this.ch.assertQueue(q, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": "orders.dlx",
        "x-dead-letter-routing-key": "poison",
      },
    });
    await this.ch.bindQueue(q, "orders.topic", "order.*");
    await this.ch.prefetch(10); // back-pressure: chỉ 10 message in-flight
    await this.ch.consume(q, async (raw) => {
      if (!raw) return;
      const m = JSON.parse(raw.content.toString());
      try {
        await handler(m, { ack: () => this.ch.ack(raw), nack: () => this.ch.nack(raw, false, false) });
        this.ch.ack(raw);
      } catch (err) {
        console.error(`[rabbit] fail ${m.messageId}:`, (err as Error).message);
        // requeue=false → rơi vào DLQ nếu quá số lần (hoặc nack với requeue tùy chiến lược)
        this.ch.nack(raw, false, false);
      }
    });
    console.log(`[rabbit] consuming ${q}`);
  }
}

// ─────────────────────────────────────────────
// 2) Kafka: key=orderId → cùng partition → ordering theo entity
// ─────────────────────────────────────────────
class KafkaBus implements MessageBus {
  private kafka = new Kafka({ clientId: "shopnhanh", brokers: ["localhost:9092"], logLevel: logLevel.NOTHING });
  private producer = this.kafka.producer({
    createPartitioner: Partitioners.DefaultPartitioner,
    allowAutoTopicCreation: true,
  });
  private consumer = this.kafka.consumer({ groupId: "inventory-service" });

  async publish(e: OrderEvent) {
    await this.producer.send({
      topic: "orders",
      acks: -1, // -1 = all ISR phải ghi
      messages: [
        {
          key: e.orderId, // ← cùng orderId → cùng partition → giữ thứ tự
          value: JSON.stringify(e),
          headers: { "x-correlation-id": e.correlationId, "x-idempotency-key": e.messageId },
        },
      ],
    });
    console.log(`[kafka] published ${e.messageId} key=${e.orderId}`);
  }

  async subscribe(handler: (m: OrderEvent, meta: any) => Promise<void>) {
    await this.consumer.connect();
    await this.consumer.subscribe({ topic: "orders", fromBeginning: true });
    await this.consumer.run({
      autoCommit: false, // ← tự control commit, tránh mất/lặp khi crash
      eachMessage: async ({ topic, partition, message }) => {
        const m = JSON.parse(message.value!.toString());
        const lagInfo = `offset=${message.offset}`;
        try {
          await handler(m, { lagInfo });
          // commit SAU khi xử lý xong → at-least-once
          await this.consumer.commitOffsets([
            { topic, partition, offset: (BigInt(message.offset) + 1n).toString() },
          ]);
        } catch (err) {
          console.error(`[kafka] fail ${m.messageId} @${lagInfo}:`, (err as Error).message);
          // KHÔNG commit → message sẽ được đọc lại (duplicate) → consumer phải idempotent
        }
      },
    });
    console.log("[kafka] consuming group=inventory-service");
  }
}

// ─────────────────────────────────────────────
// 3) SQS: Standard (at-least-once, duplicate) + FIFO variant
// ─────────────────────────────────────────────
class SqsBus implements MessageBus {
  private client = new SQSClient({
    region: "us-east-1",
    endpoint: "http://localhost:4566", // LocalStack
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  private url = "";

  async init(fifo = false) {
    const name = fifo ? "orders.fifo" : "orders";
    const out = await this.client.send(new CreateQueueCommand({
      QueueName: name,
      Attributes: {
        ...(fifo ? { FifoQueue: "true", ContentBasedDeduplication: "false" } : {}),
        VisibilityTimeout: "30", // 30s để xử lý; hết hạn → message quay lại
        MessageRetentionPeriod: "345600", // 4 ngày (tối đa 14 ngày)
        RedrivePolicy: JSON.stringify({
          deadLetterTargetArn: `arn:aws:sqs:us-east-1:000000000000:${name.replace(".fifo", "")}.dlq`,
          maxReceiveCount: 3, // sau 3 lần receive fail → DLQ
        }),
      },
    }));
    this.url = out.QueueUrl!;
  }

  async publish(e: OrderEvent) {
    await this.client.send(new SendMessageCommand({
      QueueUrl: this.url,
      MessageBody: JSON.stringify(e),
      MessageDeduplicationId: e.messageId, // FIFO: dedup trong cửa sổ 5 phút
      MessageGroupId: e.orderId,           // FIFO: cùng orderId → xử lý tuần tự
      MessageAttributes: {
        correlationId: { DataType: "String", StringValue: e.correlationId },
      },
    }));
    console.log(`[sqs] published ${e.messageId}`);
  }

  async subscribe(handler: (m: OrderEvent, meta: any) => Promise<void>) {
    console.log("[sqs] long-polling...");
    for (;;) {
      const res = await this.client.send(new ReceiveMessageCommand({
        QueueUrl: this.url,
        MaxNumberOfMessages: 10,
        WaitTimeSeconds: 20, // long polling: giảm 80% so với short polling
        VisibilityTimeout: 30,
      }));
      for (const msg of res.Messages ?? []) {
        const m = JSON.parse(msg.Body!);
        try {
          await handler(m, { receipt: msg.ReceiptHandle });
          // XÓA sau khi xử lý — KHÔNG xóa = message quay lại sau VisibilityTimeout → duplicate
          await this.client.send(new DeleteMessageCommand({
            QueueUrl: this.url, ReceiptHandle: msg.ReceiptHandle!,
          }));
          console.log(`[sqs] processed+deleted ${m.messageId}`);
        } catch (err) {
          console.error(`[sqs] fail ${m.messageId} (sẽ tái xuất hiện sau 30s):`, (err as Error).message);
          // không Delete → chờ VisibilityTimeout hết hạn
        }
      }
    }
  }
}

// ─────────────────────────────────────────────
// Runner
// ─────────────────────────────────────────────
const kind = process.argv[2] ?? "rabbit";
const order: OrderEvent = {
  messageId: `msg_${Date.now()}`,
  correlationId: `corr_${Date.now()}`,
  type: "order.created",
  orderId: "order_123",
  payload: { sku: "SKU-999", qty: 2 },
  attempt: 0,
};

// poison message giả lập (payload không parse được bởi consumer logic)
const poison: OrderEvent = { ...order, messageId: `poison_${Date.now()}`, payload: { corrupt: true } };

async function main() {
  let bus: MessageBus;
  if (kind === "rabbit") { const b = new RabbitBus(); await b.connect(); bus = b; }
  else if (kind === "kafka") { const b = new KafkaBus(); await b.producer.connect(); bus = b; }
  else { const b = new SqsBus(); await b.init(false); bus = b; }

  await bus.subscribe(async (m) => {
    if ((m.payload as any).corrupt) throw new Error("Poison message: không parse được");
    console.log(`  ✓ consumer handled ${m.messageId} (correlation=${m.correlationId})`);
  });

  await bus.publish(order);
  await bus.publish(poison);
  console.log("Đã publish 1 order + 1 poison. Ctrl+C để dừng consumer.");
}

main().catch((e) => { console.error(e); process.exit(1); });
```

#### Cách chạy & Expected output

```bash
docker compose up -d
npm i amqplib kafkajs @aws-sdk/client-sqs tsx typescript
npx tsx order-flow.ts rabbit
```

**Expected output (RabbitMQ):**
```
[rabbit] consuming orders.inventory
[rabbit] published msg_1734... key=order.created
[rabbit] published poison_1734... key=order.created
  ✓ consumer handled msg_1734... (correlation=corr_1734...)
[rabbit] fail poison_1734...: Poison message: không parse được
```
→ Sau đó mở `http://localhost:15672` (guest/guest) → tab Queues → thấy `orders.dlq` có depth = 1.

**Expected output (Kafka):**
```
[kafka] published msg_... key=order_123
[kafka] published poison_... key=order_123
  ✓ consumer handled msg_...
[kafka] fail poison_... @offset=1: Poison message...
```
→ Offset của poison KHÔNG được commit → restart consumer sẽ đọc lại (minh họa at-least-once + cần skip-offset strategy).

**Expected output (SQS):**
```
[sqs] published msg_...
[sqs] published poison_...
  ✓ consumer handled msg_...
[sqs] processed+deleted msg_...
[sqs] fail poison_... (sẽ tái xuất hiện sau 30s)
```
→ Sau 3 lần receive fail → poison rơi vào `orders.dlq` (RedrivePolicy maxReceiveCount=3). Publish 2 lần cùng `MessageDeduplicationId` (FIFO) → chỉ 1 lần xử lý.

### Code B — Java 17 (Spring Boot 3)

```java
// RabbitMQ: listener với retry interceptor + DLQ
// pom: spring-boot-starter-amqp
@Configuration
public class RabbitConfig {
    @Bean public ConnectionFactory cf() { return new CachingConnectionFactory("localhost"); }

    @Bean public TopicExchange ordersExchange() {
        return new TopicExchange("orders.topic", true, false);
    }

    @Bean public Queue ordersQueue() {
        return QueueBuilder.durable("orders.payment")
            .withArgument("x-dead-letter-exchange", "orders.dlx")
            .withArgument("x-dead-letter-routing-key", "poison")
            .build();
    }

    @Bean public Queue retryQueue() { // TTL retry → requeue sau 5s
        return QueueBuilder.durable("orders.payment.retry")
            .withArgument("x-message-ttl", 5000)
            .withArgument("x-dead-letter-exchange", "orders.topic")
            .withArgument("x-dead-letter-routing-key", "order.created")
            .build();
    }

    @Bean public Binding binding(Queue ordersQueue, TopicExchange ordersExchange) {
        return BindingBuilder.bind(ordersQueue).to(ordersExchange).with("order.*");
    }

    @Bean public RetryInterceptor retryInterceptor() {
        return new RetryOperationsInterceptorBuilder.stateless()
            .retryPolicy(new MaxAttemptsRetryPolicy(3)) // 3 lần → DLQ
            .backOffPolicy(new ExponentialBackOffPolicy() {{ setInitialInterval(500); setMultiplier(2); setMaxInterval(5000); }})
            .recoverer((msg, ex) -> amqpTemplate.convertAndSend("orders.dlx", "poison", msg))
            .build();
    }

    @Bean public SimpleMessageListenerContainer container(
            ConnectionFactory cf, Queue q, RetryInterceptor retry) {
        var c = new SimpleMessageListenerContainer(cf);
        c.setQueues(q);
        c.setPrefetchCount(10);            // back-pressure
        c.setAcknowledgeMode(AcknowledgeMode.AUTO);
        c.setAdviceChain(retry);
        c.setErrorHandler(t -> log.error("unhandled", t));
        return c;
    }
}

@Service @Slf4j
public class PaymentConsumer {
    @RabbitListener(queues = "orders.payment")
    public void onOrder(OrderEvent e, @Header(name="x-correlation-id", required=false) String corr) {
        log.info("payment processing {} corr={}", e.messageId(), corr);
        if (e.payload().get("amount") == null) {
            throw new IllegalArgumentException("thiếu amount → retry → DLQ"); // poison
        }
        //支付 thực sự; nếu OK → message ack và biến mất khỏi queue
    }
}

// Kafka: ackMode=RECORD + ErrorHandlingDeserializer
// pom: spring-kafka
@KafkaListener(
    topics = "orders",
    groupId = "payment-service",
    containerFactory = "kafkaListenerContainerFactory"
)
public void onKafka(OrderEvent e, @Header(KafkaHeaders.RECEIVED_TOPIC) String topic,
                     @Header(KafkaHeaders.OFFSET) long offset) {
    log.info("kafka order {} offset={}", e.messageId(), offset);
}

@Bean
public Map<String, Object> consumerProps() {
    return Map.of(
        ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, "localhost:9092",
        ConsumerConfig.GROUP_ID_CONFIG, "payment-service",
        ConsumerConfig.ENABLE_AUTO_COMMIT_CONFIG, false,      // tự commit
        ConsumerConfig.MAX_POLL_RECORDS_CONFIG, 500,
        ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest",
        // không crash整个 container khi value hỏng:
        ConsumerConfig.VALUE_DESERIALIZER_CLASS_CONFIG, ErrorHandlingDeserializer.class,
        "spring.deserializer.value.delegate.class", JsonDeserializer.class,
        JsonDeserializer.TRUSTED_PACKAGES, "com.shopnhanh.*"
    );
}

// SQS: AWS SDK v3
// pom: software.amazon.awssdk:sqs
public class SqsWorker {
    private final SqsAsyncClient client = SqsAsyncClient.builder()
            .endpointOverride(URI.create("http://localhost:4566")) // LocalStack
            .region(Region.US_EAST_1)
            .credentialsProvider(StaticCredentialsProvider.create(
                    AwsBasicCredentials.create("test", "test")))
            .build();

    public void run() throws Exception {
        String url = client.getQueueUrl(GetQueueRequest.builder().queueName("orders").build()).queueUrl();
        while (true) {
            ReceiveMessageResponse res = client.receiveMessage(ReceiveMessageRequest.builder()
                    .queueUrl(url)
                    .maxNumberOfMessages(10)
                    .waitTimeSeconds(20)          // long polling
                    .visibilityTimeout(30)
                    .messageAttributeNames("correlationId")
                    .build()).get();
            for (Message m : res.messages()) {
                try {
                    OrderEvent e = new ObjectMapper().readValue(m.body(), OrderEvent.class);
                    handle(e);                    // business logic
                    client.deleteMessage(DeleteMessageRequest.builder()
                            .queueUrl(url).receiptHandle(m.receiptHandle()).build()).get();
                } catch (Exception ex) {
                    // KHÔNG delete → sau 30s message quay lại; quá maxReceiveCount → DLQ
                    log.error("SQS xử lý thất bại, sẽ retry: {}", ex.getMessage());
                }
            }
        }
    }
    private void handle(OrderEvent e) { /* payment logic */ }
}
```

#### Giải thích từng bước

1. **Connection setup**: RabbitMQ tách *connection* (TCP, đắt) vs *channel* (logical, dùng lại). Kafka producer/consumer maintain metadata + socket tới broker. SQS hoàn toàn stateless — mỗi call là HTTP request.
2. **Serialize**: JSON qua Jackson (Java) hoặc `JSON.stringify` (TS). Production nên có schema registry (Kafka) hoặc JSON Schema validation.
3. **Publish**: RabbitMQ `waitForConfirms()` = broker xác nhận đã ghi durable; Kafka `acks=-1` = tất cả ISR ghi xong; SQS trả `MessageId` = đã ghi (multi-AZ).
4. **Ack policy**: RabbitMQ `ack` thủ công/auto; Kafka `commitOffsets` sau xử lý; SQS `DeleteMessage` sau xử lý. Cả 3 đều là **at-least-once** theo mặc định an toàn.
5. **Error handler**: retry có giới hạn → DLQ. Retry *không* giới hạn = poison message quay vòng vĩnh viễn.

#### Cách kiểm tra

```bash
# Testcontainers (JUnit 5) — mỗi test spin broker thật
@Testcontainers
class OrderFlowIT {
    @Container static RabbitMQContainer rabbit = new RabbitMQContainer("rabbitmq:3-management");
    @Container static KafkaContainer kafka = new KafkaContainer("confluentinc/cp-kafka:7.6.0");
    @Container static LocalStackContainer localstack = new LocalStackContainer(DockerImageName.parse("localstack/localstack:3"))
            .withServices(LocalStackService.SQS);
    // ... assert message qua lại, retry rơi DLQ, duplicate bị idempotency filter
}

# Xem queue depth bằng management API
curl -u guest:guest http://localhost:15672/api/queues | jq '.[] | {name, messages, messages_unacknowledged}'
# Kafka lag:
kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group inventory-service
```

---

## PART 4 – First Principles Explanation

### Bản chất

MQ là **hàng rào buffer bất đồng bộ** giữa producer và consumer. Nó biến *"gọi hàm"* thành *"ghi sự kiện"*.

Câu hỏi tự kiểm chứng: **vì sao không dùng DB table làm queue?**
- Polling cost: `SELECT ... LIMIT` mỗi 100ms = load vô nghĩa, cần index riêng.
- Locking: `FOR UPDATE` trên cùng row → contention khi nhiều workers.
- Không fan-out: 1 row chỉ 1 worker đọc được → không phục vụ được N services.
- Không ack semantics: không có "đang xử lý nhưng chưa xong" (visibility), không có DLQ, không có TTL.
- Bloat: queue row lẫn vào domain DB → backup/retention/permission lẫn lộn.

*(Điều đó không có nghĩa DB queue không dùng được —Transactional Outbox chính là pattern dùng DB table làm queue một cách an toàn, sẽ nói ở PART 7.)*

### Internal comparison chi tiết

#### RabbitMQ — Erlang/OTP, mô hình AMQP 0-9-1

- **Đường đi**: Producer → **Exchange** (quyết định route) → **Binding** (rule: routing key match pattern nào) → **Queue** (buffer) → Consumer.
- **4 loại exchange**: `direct` (exact match), `topic` (pattern `order.*`, `*.paid`), `fanout` (broadcast), `headers` (match header, hiếm dùng).
- **Routing strategies** cho phép 1 message rơi vào nhiều queue (fan-out) hoặc 0 queue (không match — "message dropped silently" nếu không có DLX cho unroutable).
- **Connection vs channel**: connection = TCP; channel = session logic. 1 channel trên nhiều thread là không an toàn (AMQP không thread-safe) — pattern đúng: 1 channel per thread/actor.
- **Prefetch (`basic.qos`)**: số message tối đa broker đẩy cho consumer mà chưa ack. Quá lớn → over-delivery → consumer chết vì OOM; quá nhỏ → under-utilization.
- **Consumer acks**: `ack` (xóa), `nack(requeue=true)` (trở lại đầu queue — cẩn thận: poison message loop), `nack(requeue=false)` (rơi DLX nếu cấu hình).
- **Transient vs durable**: queue/transient mất khi broker restart; durable được ghi disk. Message cần `persistent` delivery mode.
- **Classic vs Quorum queues**: classic replicate qua *mirrored queues* (deprecated); **quorum queue** dùng **Raft** — cần majority node sống, throughput thấp hơn nhưng chịu lỗi node an toàn. RabbitMQ 3.9+ còn có **streams** (append-only log kiểu Kafka, retention dài).
- **Back-pressure**: Erlang credit flow — broker tự slowing down producer khi memory cao (`watermark`), thay vì OOM.

#### Kafka — Distributed commit log

- **Bản chất**: mỗi topic = 1 **log append-only** chia thành các **partition**. Partition là **đơn vị song song hóa VÀ ordering**.
- **Offset**: vị trí đơn điệu tăng dần trong partition. Consumer tự lưu offset → có thể **replay** bằng cách reset về `earliest`.
- **Segment files + sparse index**: dữ liệu ghi vào file segment theo thứ tự (sequential I/O — nhanh ngay cả trên disk thường); index offset → byte position dạng thưa, tìm bằng **binary search** thay vì scan.
- **Producer batching**: gom message theo `linger.ms` (chờ thêm để gom) và `batch.size`; nén (`compression.type=lz4/zstd`) → giảm I/O. Trade-off: tăng latency vài ms换取 throughput hàng chục lần.
- **ISR (In-Sync Replicas)**: replica đang "đồng bộ" với leader. `acks=all` + `min.insync.replicas=2` → leader phải ghi + ít nhất 2 replica xác nhận trước khi ack producer → chịu lỗi 1 node mà không mất data.
- **Consumer group + heartbeat**: mỗi partition chỉ thuộc **1 consumer** trong group (parallelism = min(partitions, consumers)). Heartbeat định kỳ; `session.timeout.ms` hết hạn → coi là chết → **rebalance**. `max.poll.interval.ms` = thời gian tối đa giữa 2 lần `poll()` — xử lý lâu hơn bị kick khỏi group.
- **KRaft**: Kafka 3.3+ chạy controller trên Raft nội bộ, **bỏ ZooKeeper** (bớt 1 thành phần phải运维).
- **Exactly-once transactional API**: `transactional.id` cố định + `initTransactions`/`beginTransaction`/`sendOffsetsToTransaction`/`commitTransaction`, consumer đọc `isolation.level=read_committed` → **exactly-once processing** (không phải exactly-once delivery).

#### SQS — AWS managed queue

- **Standard**: at-least-once, **best-effort ordering** (thứ tự gần như đúng nhưng KHÔNG guarantee), throughput hàng triệu msg/s.
- **FIFO**: exactly-once *processing* với **content-based dedup** (SHA-256 hash body, cửa sổ **5 phút**) hoặc `MessageDeduplicationId` do bạn chỉ định; thứ tự trong cùng `MessageGroupId`. Throughput 3000 msg/s (bảng mở rộng 10× với throughput mode).
- **Visibility timeout**: sau khi `ReceiveMessage`, message bị "ẩn" trong N giây (default 30s). Xử lý xong → `DeleteMessage`. Hết hạn mà chưa delete → **message quay lại** (nguồn duplicate kinh điển). Xử lý lâu hơn timeout → phải `ChangeMessageVisibility` gia hạn.
- **Long polling** (`WaitTimeSeconds=20`): kết nối treo chờ đến 20s có message → giảm ~80% số request vô ích so với short polling.
- **256KB/message**: vượt → đẩy payload vào S3, SQS chỉ chứa pointer.
- **DLQ redrive**: `maxReceiveCount` (vd 5) → message chuyển sang DLQ tự động.
- **Không có server**: AWS quản multi-AZ, bạn không thấy infra. SLA 99.9% (queue API).

### Data flow / lifecycle

```
Publish → Persist (disk/replicated log) → Deliver (push/pull) → Process → Ack/Delete → Retention → Purge
                                        ↘ Fail → Retry (backoff) → DLQ → Requeue/Alert
```

**Delayed messages**:
- RabbitMQ: plugin `rabbitmq-delayed-message-exchange` (mặc định KHÔNG có native delay).
- SQS: `DelaySeconds` tối đa **14 ngày** (SendMessage), nhưng *mỗi message* delay được.
- Kafka: **không có native delay** → dùng topic `_retry` riêng với timestamp check, hoặc scheduled consumer.

### Memory/performance (ước lượng — tùy payload & hardware)

| Hệ thống | Throughput ước lượng | Ghi chú |
|---|---|---|
| RabbitMQ (topic, classic) | ~50k msg/s/node (payload nhỏ) | Quorum queue thấp hơn (nhu cầu Raft) |
| Kafka | hàng trăm nghìn msg/s/broker | Sequential disk + batching; CPU nén là bottleneck |
| SQS Standard | hàng triệu msg/s | AWS lo; FIFO 3000 msg/s (mở rộng 30k) |

### Giả định & limits

- **Message size**: Kafka record batch default max **1MB** (`max.request.size`); SQS **256KB**; RabbitMQ message giới hạn bởi frame (default 128KB, nâng được).
- **Retention**: Kafka configurable (tuần/tháng,甚至是 vĩnh viễn với `-1`); RabbitMQ xóa ngay khi ack; SQS tối đa **14 ngày**.
- **Ordering scope**: RabbitMQ **per-queue** (nhưng nhiều consumers trên 1 queue → thứ tự xử lý không bảo đảm); Kafka **per-partition**; SQS **per MessageGroupId** (FIFO).

---

## PART 5 – Deep Technical Exploration

### Architecture

**RabbitMQ cluster**: các node cùng Erlang cluster; queue *thuộc về* 1 node (classic) hoặc replicate qua Raft (quorum). Client kết nối qua任意 node, traffic tự route tới node sở hữu queue. Management plugin exposes metrics/HTTP API.

**Kafka cluster**: 
- **Broker**: lưu partition, serve fetch/produce.
- **Controller** (KRaft: 1 trong các node được election qua Raft): quản metadata, leader election cho partition.
- Leader partition + follower replicas (ISR). Leader nhận write, follower replicate.
- **ZooKeeper (cũ)** / **KRaft (mới)**: cluster membership, controller election.

**SQS**: managed, multi-AZ dưới hood, **không visible infra**. Bạn chỉ thấy queue URL. Không có "node" nào để bạn login — đây vừa là lợi thế (zero-ops) vừa là giới hạn (không tune internals).

### Algorithms & data structures

1. **Kafka log segment + sparse index**: mỗi partition có nhiều segment (file `0000...log` + `0000...index`). Index lưu `(offset → file_position)` mỗi N offset (default 4KB) → tra offset bằng binary search trong index, rồi seek file. Xóa segment cũ theo retention (time/size) → `delete` file (compaction thì khác, xem dưới).
2. **Kafka partitioner**: có key → `murmur2(key) % numPartitions` (sticky, tránh chuyển partition liên tục); không key → round-robin/gần đây hơn.
3. **Consumer rebalance**: 
   - Eager (cũ): revoke ALL partitions rồi assign lại → pause xử lý toàn bộ.
   - **CooperativeSticky** (KIP-392): chỉ revoke partition thực sự đổi chủ → giảm pause.
   - **KIP-848** (next-gen): group coordinator mới, incremental rebalance, hỗ trợ static membership tốt hơn.
4. **RabbitMQ quorum queue**: log Raft replicates across nodes; write cần majority ack. Mất majority → queue unavailable (từ chối write) thay vì mất dữ liệu.
5. **SQS FIFO dedup**: hash SHA-256 của `MessageDeduplicationId` (hoặc body nếu content-based) → dedup store trong cửa sổ 5 phút. Trùng → broker bỏ, KHÔNG báo lỗi (coi như đã gửi).

### Concurrency

- **RabbitMQ prefetch vs Kafka max.poll.records**:
  - RabbitMQ `prefetch=32`: broker đẩy tối đa 32 msg chưa ack → nếu consumer crash, 32 msg quay lại (duplicate potential).
  - Kafka `max.poll.records=500`: mỗi lần poll lấy tối đa 500 record; nhưng **processing time giữa 2 poll** phải < `max.poll.interval.ms` (default 5 phút) nếu không bị kick → rebalance.
- **Parallelism** = số partitions (Kafka) hoặc số queues (RabbitMQ). Thêm consumer vượt quá partitions → consumer rảnh rỗi, không tăng throughput.
- **Poison message**:
  - RabbitMQ: `nack(requeue=false)` → DLX → DLQ.
  - Kafka: không có DLQ native → skip offset (commit tiếp) + log/alert, hoặc ghi sang topic `orders.dlt` rồi commit.
  - SQS: để message quay lại → quá `maxReceiveCount` → DLQ tự động.

### Failure handling

| Failure | RabbitMQ | Kafka | SQS |
|---|---|---|---|
| Broker/node crash | durable + publisher confirms; quorum queue tự elect leader mới | replication (ISR), leader election controller | AWS multi-AZ, SLA |
| Network partition | Erlang partition → split-brain cần care | controller/broker thấy node mất qua heartbeat | AWS lo |
| Producer retry | `retry` plugin / client retry; **duplicate nếu publish lại sau confirm timeout** | `enable.idempotence=true` (sequence number per partition → broker dedup) | SQS standard có thể duplicate → cần idempotency |
| Duplicate | at-least-once khi nack requeue | rebalance + auto-commit sớm | visibility timeout hết hạn |

**Exactly-once semantics (EOS)**: 
- "Exactly-once **delivery**" = không khả thi (mạng không tin cậy, sender không biết receiver đã nhận hay chưa — đây là một dạng Two Generals Problem).
- "Exactly-once **processing**" = khả thi: **at-least-once + idempotent consumer**.
  - Kafka native: transactional producer (`transactional.id`) + `sendOffsetsToTransaction` + consumer `read_committed` → EOS trên mặt phẳng log.
  - RabbitMQ/SQS: không có transaction cross-queue → tự dựng idempotency (Redis SETNX, DB unique constraint).

### Scalability

- **Vertical vs horizontal**: RabbitMQ vertical trước (memory/CPU); Kafka horizontal bằng cách thêm broker + partition (nhưng **migrate partition sang broker khác** khó, và **tăng partition** làm thay đổi hash key → thứ tự key có thể đổi — chỉ an toàn khi key mới/hot key mới).
- **RabbitMQ sharding plugin**: chia 1 logical queue thành nhiều physical shard, mỗi shard 1 consumer group — tăng throughput nhưng mất global ordering.
- **SQS**: auto-scale vô hạn về mặt logic — bạn không tune gì, AWS lo.

### Delivery semantics — bảng so sánh

| Semantics | Định nghĩa | Cơ chế | Chi phí | Ứng dụng |
|---|---|---|---|---|
| **At-most-once** | Không bao giờ xử lý >1 lần; CÓ THỂ mất | ack ngay khi gửi (Kafka `acks=0`, RabbitMQ no-confirm, SQS không có) | Rất nhanh, mất message | Metrics/logging không quan trọng |
| **At-least-once** | Không bao giờ mất; CÓ THỂ xử lý >1 lần | ack SAU khi xử lý xong (mặc định an toàn của cả 3) | Cần idempotent consumer | Hầu hết production |
| **Exactly-once (processing)** | Xử lý đúng 1 lần | at-least-once + idempotency (hoặc Kafka EOS transaction) | Đắt hơn (transaction, dedup store) | Payment, ledger |

> **Tự kiểm chứng**: "exactly-once" trong marketing của Kafka nghĩa là *exactly-once trên mặt phẳng log* (record được ghi 1 lần vào log & commit 1 lần). Nếu consumer side-effect (gọi HTTP, ghi DB) thì vẫn cần idempotency — vì consumer có thể crash giữa "ghi side-effect" và "commit offset".

---

## PART 6 – Visual Explanation

### 6.1 — Topology RabbitMQ: topic exchange + binding + DLQ

```mermaid
flowchart LR
    P[Producer<br/>order-service] -->|"publish order.created<br/>routing key=order.created"| EX[Topic Exchange<br/>orders.topic]
    EX -->|"binding: order.*"| Q1[Queue<br/>orders.notification]
    EX -->|"binding: order.*"| Q2[Queue<br/>orders.inventory]
    EX -->|"binding: order.paid"| Q3[Queue<br/>orders.payment]
    Q1 --> C1[Consumer<br/>notification-service]
    Q2 --> C2[Consumer<br/>inventory-service]
    Q3 --> C3[Consumer<br/>payment-service]
    C2 -.->|"nack requeue=false<br/>(poison)"| DLX[DLX orders.dlx]
    DLX --> DLQ[(Queue<br/>orders.dlq)]
    DLQ --> ALERT[Alert / Reconciler]
```

**Cách đọc (giải thích cho junior):**
- Producer **không biết** có bao nhiêu consumer — nó chỉ nói "đây là `order.created`".
- Exchange là "bưu cục": binding `order.*` bắt mọi routing key bắt đầu `order.`; binding `order.paid` chỉ bắt `order.paid`. Một message `order.paid` rơi vào **cả 3 queue** (notification, inventory, payment đều nhận).
- Nếu consumer xử lý thất bại vĩnh viễn → `nack(requeue=false)` → message đi tới DLX → DLQ. DLQ depth > 0 = có việc phải xử lý tay (alert).

### 6.2 — Kafka: acks=all với ISR & consumer rebalance

```mermaid
sequenceDiagram
    participant P as Producer
    participant L as Broker Leader (p0)
    participant F1 as Follower (ISR)
    participant F2 as Follower (ISR)
    participant C as Consumer Group

    P->>L: send(key=orderId, acks=all)
    L->>F1: replicate
    L->>F2: replicate
    F1-->>L: ack
    F2-->>L: ack
    L-->>P: ack (đủ min.insync.replicas)
    Note over P,L: Nếu F2 chậm → bị loại khỏi ISR<br/>acks=all vẫn OK với F1 (min.insync=1) — nhưng an toàn hơn khi min=2

    Note over C: Consumer mới join group
    C->>C: Rebalance: partition p0 chuyển từ C1 sang C
    Note over C: Offset đã commit giữ nguyên<br/>không mất message; nhưng nếu auto-commit<br/>trước khi xử lý xong → có thể xử lý lại (duplicate)
```

**Cách đọc**: `acks=all` + `min.insync.replicas=2` nghĩa là **ít nhất 2 broker phải ghi xong** trước khi producer được báo thành công. Trade-off: an toàn hơn nhưng latency cao hơn (`acks=1` chỉ cần leader). Rebalance = đổi chủ partition; offset đã commit là "vạch mốc" — nếu commit *trước* xử lý → mất, nếu commit *sau* xử lý → có thể lặp.

### 6.3 — Message lifecycle chung cho cả 3

```mermaid
stateDiagram-v2
    [*] --> Published: producer send
    Published --> Available: broker persist
    Available --> Inflight: consumer receive
    Inflight --> Acked: ack / delete / commit
    Inflight --> Available: retry (requeue / visibility hết hạn / offset chưa commit)
    Available --> Retry: fail × N
    Retry --> Available: backoff hết hạn
    Retry --> DLQ: quá maxReceiveCount
    DLQ --> Available: requeue tay (replay)
    DLQ --> Purged: archive & delete
    Available --> Purged: retention hết hạn
    Acked --> [*]
```

**Cách đọc**: Cả 3 hệ thống đều đi qua vòng Published → Available → Inflight. Điểm khác nhau chỉ ở *cơ chế*: RabbitMQ `ack`, SQS `DeleteMessage`, Kafka `commit offset`. "Inflight nhưng chưa ack" là trạng thái **không an toàn nếu broker chết** — đó chính là lý do cần durable + replication.

### 6.4 — So sánh 3 mô hình (SVG/CSS-style)

```mermaid
flowchart TB
    subgraph RMQ["RabbitMQ — Broker Routing"]
        direction LR
        E[Exchange] -->|binding| Q[Queue<br/>đơn vị ordering = per-queue] --> Cons[1 consumer/queue prefetch]
    end
    subgraph KFK["Kafka — Distributed Log"]
        direction LR
        T[Topic] --> P1[Partition 0<br/>ordering = per-partition]
        T --> P2[Partition 1<br/>ordering = per-partition]
        T --> P3[Partition 2<br/>...]
        P1 --> G[Consumer Group<br/>1 consumer per partition]
    end
    subgraph SQS2["SQS — Managed Queue"]
        direction LR
        S[Standard Queue<br/>best-effort order] 
        F[FIFO Queue<br/>MessageGroupId = đơn vị ordering]
        F --> W[Worker]
    end
```

**Đơn vị ordering (điểm hay bị nhầm nhất):**
- RabbitMQ: **per-queue** — nhưng nếu có N consumers trên cùng queue, thứ tự *xử lý* không bảo đảm (msg 2 có thể xong trước msg 1). Muốn order → chỉ 1 consumer, hoặc chia queue theo key (sharding).
- Kafka: **per-partition** — cùng key → cùng partition → 1 consumer xử lý tuần tự. Muốn order theo entity → đặt key = entity id.
- SQS FIFO: **per MessageGroupId** — cùng group xử lý tuần tự; khác group song song. Standard: không guarantee.

### 6.5 — Retry + DLQ với exponential backoff

```mermaid
flowchart LR
    C[Consumer] -->|fail 1| R[Retry Queue / Delay]
    R -->|backoff 500ms| C
    C -->|fail 2| R2[Retry 2<br/>1s]
    R2 --> C
    C -->|fail 3| R3[Retry 3<br/>2s]
    R3 --> C
    C -->|fail 4 = max| DLQ[(DLQ)]
    DLQ --> OPS[Alert ops@<br/>depth > 0]
    DLQ --> MANUAL[Replay thủ công<br/>sau khi fix bug]
```

- **RabbitMQ**: retry queue có `x-message-ttl` + `x-dead-letter-exchange` quay về main queue (pattern "retry with TTL" — delay từng bước bằng nhiều queue TTL khác nhau, hoặc delayed-exchange plugin).
- **SQS**: redrive policy `maxReceiveCount` → DLQ; `DelaySeconds` cho delay cố định.
- **Kafka**: KHÔNG có native retry → tạo topic `orders_retry` (hoặc `orders.dlt`), consumer ghi sang đó rồi commit offset; scheduler đọc `orders_retry` với backoff dựa trên timestamp.

---

## PART 7 – Real-World Engineering

### Scenario 1 — Payment pipeline (fintech): không được mất transaction

**Kiến trúc:**

```
order-service
   │ publish order.created (persistent, publisher confirm)
   ▼
RabbitMQ topic exchange "orders.topic"
   │ binding order.created
   ▼
quorum queue "payments.process" (durable, Raft replication)
   │
   ▼
payment-service (prefetch=5, confirm mode)
   ├─ OK → publish payment.captured → orders.kafka (sau đó ack)
   └─ FAIL transient → retry queue TTL 2s,5s,10s → quay lại
        └─ FAIL permanent (thiếu amount) → DLQ "payments.dlq"
                                                  │
                                                  ▼
                              reconciliation-job (đọc DLQ định kỳ 5')
                              → audit log + alert Slack + re-publish tay
```

**Config cụ thể:**
- Producer: `confirm` mode, `persistent=true`, exchange/queue `durable=true`.
- Consumer: `prefetch=5`, quorum queue (chịu lỗi 1 node), retry TTL ladder 2s/5s/10s.
- **Không bao giờ ack trước khi payment gateway trả kết quả cuối.**

**Metrics theo dõi**: `rabbitmq_queue_messages` (depth), `rabbitmq_queue_messages_unacknowledged`, DLQ depth, `payment.success_latency` (histogram), confirm timeout rate.

**Failure đã xảy ra (typical)**: team từng set `requeue=true` cho mọi lỗi → poison message quay vòng, queue depth phình 200k, RAM broker OOM. Fix: phân biệt transient (retry TTL) vs permanent (DLQ không requeue).

### Scenario 2 — Event streaming (e-commerce analytics)

- Topic `clickstream`, **key = userId** (cùng user → cùng partition → giữ thứ tự phiên), retention **7 ngày**.
- Consumer group `profile-builder` build projection `user-profile` từ nhiều event.
- Topic `user-preferences` dùng **log compaction**: giữ *bản ghi mới nhất cho mỗi key* → thành "state topic", có thể rebuild snapshot bất cứ lúc nào (khác retention theo time/size).
- **Kafka Connect** đọc CDC từ Postgres (`debezium`) → topic `orders.cdc` → downstream không cần đổi code khi DB đổi.

**Metric**: consumer lag (`records-lag-max`), `bytes-in/out`, under-replicated partitions.

**Failure đã xảy ra**: team thêm partition 4→16 khi topic đang có dữ liệu → hash key đổi → thứ tự per-user không còn được guarantee trên dữ liệu cũ. Fix: viết lại topic với key mới (dual-topic + migrate), hoặc chấp nhận reorder với version field trong payload.

### Scenario 3 — Serverless notification (AWS)

- **SQS FIFO** với `MessageGroupId = userId` → notification của 1 user luôn đúng thứ tự (OTP trước welcome).
- **Lambda concurrency limit** (default 1000) quá thấp cho peak → SQS buffer tự nhiên, Lambda poll theo batch (`batchSize=10`).
- **DLQ** cho message fail 5 lần → Step Functions re-process cuối ngày.
- SNS → SQS fan-out cho broadcast (1 message → nhiều queue).

**Config**: `VisibilityTimeout` = 6× timeout Lambda; `maxReceiveCount=5`; Alarm `ApproximateNumberOfMessagesVisible > 10000`.

**Failure đã xảy ra**: `VisibilityTimeout=30s` nhưng Lambda xử lý 45s → message "tái xuất hiện" khi đang xử lý → **duplicate SMS gửi cho user**. Fix: `VisibilityTimeout ≥ 6 × function timeout` (AWS khuyến nghị), và idempotency bằng `messageId` trong DB.

---

## PART 8 – Failure Scenarios

### 1. Message loss
- **Nguyên nhân**: RabbitMQ queue không `durable` + broker restart; message không `persistent`; Kafka `acks=0` (broker không ack) hoặc `acks=1` với leader chết trước khi follower replicate; consumer commit offset *trước* khi xử lý.
- **Phát hiện**: audit/sequence number bị hở; so sánh count publish vs count consume.
- **Xử lý**: durable + publisher confirms + `acks=all`/`min.insync.replicas≥2` + commit sau xử lý.

### 2. Duplicate / at-least-once
- **Nguyên nhân**: SQS visibility timeout hết hạn; RabbitMQ nack requeue; Kafka rebalance với auto-commit sớm; producer retry sau khi broker đã nhận nhưng ack bị mất.
- **Phát hiện**: metrics duplicate rate (idempotency key đếm >1).
- **Xử lý**: **idempotency key** (`messageId`) — Redis `SETNX` với TTL, hoặc DB `UNIQUE(messageId)` trên inbox table. Pattern **Outbox/Inbox**: side-effect ghi vào DB cùng transaction → không còn dual-write DB+MQ.

### 3. Poison message → crash loop
- **Nguyên nhân**: message hỏng (JSON sai, field null) làm consumer throw; nack requeue=true → quay lại ngay → crash lagi.
- **Phát hiện**: cùng messageId lặp lại trong log N lần; CPU spin.
- **Xử lý**: phân loại lỗi transient vs permanent; DLQ (RabbitMQ DLX, SQS maxReceiveCount, Kafka DLT topic); **không bao giờ requeue vô hạn**.

### 4. Head-of-line blocking
- **Nguyên nhân**: 1 message xử lý 30s chặn cả queue — RabbitMQ prefetch lớn với 1 consumer; Kafka 1 partition chứa nhiều key "hot" (1 user gửi 100k event).
- **Phát hiện**: queue depth 1 consumer处理 chậm, các consumer khác rảnh; per-partition lag lệch nhau.
- **Xử lý**: tăng partitions/queues; tách slow path sang queue riêng; giới hạn prefetch; tách hot key (salting key, chấp nhận reorder + reassemble).

### 5. Consumer lag
- **Nguyên nhân**: throughput consumer < throughput producer; poison; DB downstream chậm.
- **Phát hiện**: Kafka `kafka-consumer-groups.sh --describe` (LAG column); RabbitMQ `messages_ready` tăng đều; alert khi lag > threshold trong N phút.
- **Xử lý**: scale consumers (≤ partitions); tối ưu xử lý (batch); tăng partitions (cẩn thận với ordering); back-pressure (RabbitMQ prefetch nhỏ hơn).

### 6. Out-of-order
- **Nguyên nhân**: Kafka rebalance đang xử lý; RabbitMQ nhiều consumers + retry không đều (msg fail được retry về sau nhưng msg khác đã xử lý); SQS standard.
- **Phát hiện**: kiểm tra sequence/version trong payload; business invariant sai (payment trước order).
- **Xử lý**: version/sequence number trong payload → idempotent reordering (chỉ apply nếu version > đã thấy); hoặc thiết kế lại để không cần global order (mỗi entity 1 partition/key/group).

### 7. Resource exhaustion
- **RabbitMQ**: channel/connection leak (1 channel dùng chung nhiều thread → corruption; hoặc mở connection không close) → file descriptor exhaustion.
- **Kafka**: disk full do retention không giới hạn + traffic cao → broker từ chối write.
- **SQS**: `ThrottlingException` khi burst quá quota (hàng đợi không lỗi nhưng client retry 429).
- **Phát hiện**: fd usage, disk usage, error rate 429/507.
- **Xử lý**: connection pool, retention policy + alarm disk, SDK retry with exponential backoff + jitter.

### 8. Network partition / timeout
- **Nguyên nhân**: producer gửi xong nhưng ack mất trên đường về → producer không biết broker đã nhận → retry → duplicate. Hoặc timeout quá ngắn → false negative.
- **Phát hiện**: log "timeout" nhưng message thực tế đã được consume.
- **Xử lý**: idempotency (luôn là câu trả lời cuối); tune `request.timeout.ms` < `delivery.timeout.ms` (Kafka); RabbitMQ confirm timeout hợp lý; chấp nhận duplicate là mặc định.

### 9. Security
- Credentials trong payload (không bao giờ gửi secret qua MQ); TLS cho kết nối broker; ACL:
  - RabbitMQ: user/permission per vhost, RBAC.
  - Kafka: ACL per principal (read/write/create topic).
  - SQS: IAM policy (`sqs:SendMessage`, `sqs:ReceiveMessage`) — mạnh nhất vì AWS native.
- Poison message chứa secret → DLQ phải được audit access chặt.

### 10. Observability gap
- Không log message ID end-to-end → không trace được 1 order qua 5 services.
- **Xử lý**: **correlation ID** propagate qua headers: RabbitMQ `x-correlation-id`, Kafka message header, SQS `MessageAttribute`. Dùng OpenTelemetry traceparent trong header. Log structured: `{messageId, correlationId, orderId, attempt}`.

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh lớn

| Tiêu chí | RabbitMQ | Kafka | SQS |
|---|---|---|---|
| **Mô hình** | Broker routing (exchange → binding → queue) | Distributed append-only log | Managed queue (AWS) |
| **Ordering guarantee** | Per-queue (1 consumer để chắc chắn) | Per-partition (key = entity id) | FIFO: per MessageGroupId; Standard: best-effort |
| **Delivery semantics** | At-least-once (confirm + ack); không có EOS native | At-least-once; EOS qua transaction API | At-least-once (standard & FIFO với dedup) |
| **Throughput (ước lượng)** | ~50k msg/s/node topic (payload nhỏ) | Hàng trăm nghìn msg/s/broker | Standard: hàng triệu; FIFO: 3000 (mở 30k) |
| **Retention / replay** | Xóa ngay khi ack (purge); không replay | Replay được (reset offset); retention tuần–tháng | Tối đa 14 ngày; không "replay" chủ động |
| **Routing / fan-out** | **Mạnh nhất**: topic pattern, fanout, headers | Fan-out bằng nhiều consumer group | Fan-out qua SNS → nhiều SQS |
| **Delay message** | Plugin delayed exchange / TTL queue | Không native → topic retry | `DelaySeconds` ≤ 14 ngày |
| **Operational cost** | Self-managed (cluster, upgrade, monitor) hoặc CloudAMQP | Self-managed nặng (hoặc MSK/Confluent) | Pay-per-use, zero-ops |
| **Vendor lock-in** | Không (open source) | Không (open source) | **Cao** (AWS only) |
| **Ecosystem** | delayed plugin, shovel, management UI | Kafka Connect, Streams, ksqlDB, Schema Registry | SNS/S3/Lambda/EventBridge tích hợp sẵn |
| **Monitoring** | rabbitmqctl, management API, Prometheus exporter | JMX exporter, `kafka-consumer-groups.sh`, Burrow | CloudWatch (`ApproximateAgeOfOldestMessage`, `NumberOfMessagesVisible`) |
| **Skill cần** | AMQP model, Erlang ops nhẹ | Partition/ISR/rebalance, JVM tuning | AWS IAM, Lambda semantics |

### When to use

| Chọn khi... | Hệ thống |
|---|---|
| Command/task queue, routing phức tạp (fan-out theo pattern), latency thấp, team nhỏ–vừa | **RabbitMQ** |
| Event sourcing, CDC, streaming analytics, cần replay/retention dài, nhiều consumer group cùng dữ liệu | **Kafka** |
| Team nhỏ, AWS-native, serverless (Lambda), không muốn quản broker, queue đơn giản | **SQS** |

### Bảng nhỏ: Delivery semantics

| | At-most-once | At-least-once | Exactly-once (processing) |
|---|---|---|---|
| **Định nghĩa** | Có thể mất, không lặp | Không mất, có thể lặp | Không mất, không lặp |
| **Cơ chế** | ack ngay khi gửi | ack sau khi xử lý | at-least-once + idempotency (hoặc Kafka EOS) |
| **Chi phí** | Thấp nhất | Duplicate handling | Đắt nhất (dedup/transaction) |
| **Ứng dụng** | Logs, metrics | Hầu hết production | Payment, ledger, billing |

---

## PART 10 – Hands-on Labs

### Lab 1 — Order pipeline với RabbitMQ + DLQ (gần production)

**Problem**: Xây `order-service` publish `order.created`; `payment-service` consume, fail 3 lần → dead-letter queue; có monitoring queue depth.

**Requirements**:
- Durable queue + publisher confirms + `prefetch=10`
- Retry exponential backoff (TTL queue + DLX pattern)
- JSON schema với `messageId` + `correlationId`
- Idempotency bằng Redis

**Starter code**:

```yaml
# lab1/docker-compose.yml
services:
  rabbitmq:
    image: rabbitmq:3-management
    ports: ["5672:5672", "15672:15672"]
  redis:
    image: redis:7-alpine
    ports: ["6379:6379"]
```

```typescript
// lab1/src/publisher.ts
import amqp from "amqplib";

export async function publishOrder(conn: amqp.ChannelModel, order: any) {
  const ch = await conn.createConfirmChannel();
  await ch.assertExchange("orders.topic", "topic", { durable: true });
  ch.publish("orders.topic", "order.created", Buffer.from(JSON.stringify(order)), {
    persistent: true,
    messageId: order.messageId,
    headers: { "x-correlation-id": order.correlationId },
  });
  await ch.waitForConfirms();
  console.log(`published ${order.messageId}`);
  await ch.close();
}
```

```typescript
// lab1/src/consumer.ts
import amqp from "amqplib";
import Redis from "ioredis";

const redis = new Redis();
class PaymentDeclinedError extends Error {}

export async function startConsumer(conn: amqp.ChannelModel) {
  const ch = await conn.createConfirmChannel();
  await ch.assertExchange("orders.topic", "topic", { durable: true });
  await ch.assertExchange("orders.dlx", "direct", { durable: true });
  await ch.assertQueue("orders.dlq", { durable: true });
  await ch.bindQueue("orders.dlq", "orders.dlx", "poison");

  // retry queue: TTL 2s → quay về exchange chính
  await ch.assertQueue("orders.retry", {
    durable: true,
    arguments: {
      "x-message-ttl": 2000,
      "x-dead-letter-exchange": "orders.topic",
      "x-dead-letter-routing-key": "order.created",
    },
  });

  await ch.assertQueue("orders.payment", {
    durable: true,
    arguments: {
      "x-dead-letter-exchange": "orders.dlx",
      "x-dead-letter-routing-key": "poison",
    },
  });
  await ch.bindQueue("orders.payment", "orders.topic", "order.created");
  await ch.prefetch(10);

  await ch.consume("orders.payment", async (raw) => {
    if (!raw) return;
    const m = JSON.parse(raw.content.toString());
    const headerAttempts = Number(raw.properties.headers?.["x-attempts"] ?? 0);

    // idempotency: SETNX messageId TTL 24h
    const first = await redis.set(`idem:${m.messageId}`, "1", "NX", "EX", 86400);
    if (!first) {
      console.log(`duplicate filtered: ${m.messageId}`);
      ch.ack(raw);
      return;
    }

    try {
      if (m.payload?.amount == null) throw new PaymentDeclinedError("thiếu amount");
      // ... payment logic
      console.log(`paid ${m.messageId} corr=${m.correlationId}`);
      ch.ack(raw);
    } catch (err) {
      if (headerAttempts >= 3) {
        // đã retry đủ → DLQ (nack requeue=false)
        console.log(`DLQ ${m.messageId} sau ${headerAttempts} lần: ${(err as Error).message}`);
        ch.nack(raw, false, false);
      } else {
        // re-publish vào retry queue với tăng attempts
        ch.sendToQueue("orders.retry", raw.content, {
          persistent: true,
          messageId: m.messageId,
          headers: { ...raw.properties.headers, "x-attempts": headerAttempts + 1,
                     "x-correlation-id": m.correlationId },
        });
        ch.ack(raw);
      }
    }
  });
  console.log("payment-service consuming...");
}
```

**Tasks**:
1. Cấu hình exchange/queue/binding **bằng code** (không click UI).
2. Implement retry-to-DLQ (3 lần → `orders.dlq`).
3. Thêm idempotency bằng Redis (filter duplicate).
4. Viết test Jest chứng minh duplicate bị lọc.

**Expected behavior**: sau 3 lần fail → message trong `orders.dlq`, log có correlationId; consumer không crash.

**Test cases**:
- Happy path: publish 1 order hợp lệ → paid, queue rỗng.
- Transient error: mock fail 1 lần → retry từ `orders.retry` → lần 2 thành công.
- Permanent error: thiếu `amount` → sau 3 attempts rơi DLQ.
- Broker restart: message durable vẫn còn (publish rồi restart container → vẫn consume được).
- Duplicate: publish cùng `messageId` 2 lần → chỉ xử lý 1.

**Acceptance criteria**: 
- [ ] DLQ depth = 1 khi poison, = 0 khi happy path.
- [ ] Duplicate bị filter (log "duplicate filtered").
- [ ] Test Jest xanh, chạy bằng `docker compose up -d && npx jest`.

**Hints**: dùng `x-attempts` header để đếm retry thay vì đếm trong memory (consumer có thể chết giữa chừng). **Extension**: quorum queue (`x-queue-type: quorum`), delayed retry 5s, alert khi DLQ depth > 0 (Prometheus `rabbitmq_queue_messages`).

---

### Lab 2 — Kafka consumer group & ordering

**Problem**: Producer gửi 1000 message với key = userId (10 users), consumer in ra thứ tự per-user phải đúng.

**Starter**:

```typescript
// lab2/producer.ts
import { Kafka, Partitioners } from "kafkajs";
const kafka = new Kafka({ clientId: "lab2", brokers: ["localhost:9092"] });
const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });

async function main() {
  await producer.connect();
  for (let u = 1; u <= 10; u++) {
    const userId = `user_${u}`;
    for (let i = 0; i < 100; i++) {
      await producer.send({
        topic: "lab2-orders",
        acks: -1,                    // (1) acks=all
        messages: [{
          key: userId,                // cùng user → cùng partition
          value: JSON.stringify({ userId, seq: i }),
        }],
      });
    }
  }
  await producer.disconnect();
  console.log("sent 1000 messages");
}
main();

// lab2/consumer.ts — mỗi user phải in seq 0..99 đúng thứ tự
import { Kafka } from "kafkajs";
const kafka = new Kafka({ clientId: "lab2", brokers: ["localhost:9092"] });
const consumer = kafka.consumer({ groupId: "lab2-group" });
const lastSeq = new Map<string, number>();

async function main() {
  await consumer.connect();
  await consumer.subscribe({ topic: "lab2-orders", fromBeginning: true });
  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ topic, partition, message }) => {
      const m = JSON.parse(message.value!.toString());
      const prev = lastSeq.get(m.userId);
      if (prev !== undefined && m.seq !== prev + 1) {
        console.error(`ORDER VIOLATION ${m.userId}: ${prev} → ${m.seq}`);
      }
      lastSeq.set(m.userId, m.seq);
      await consumer.commitOffsets([{ topic, partition, offset: (BigInt(message.offset) + 1n).toString() }]);
      if (m.seq === 99) console.log(`✓ ${m.userId} hoàn tất 0..99 đúng thứ tự (partition=${partition})`);
    },
  });
}
main();
```

**Tasks**:
1. Cấu hình `acks=all`, `min.insync.replicas=2`, `enable.idempotence=true` (broker config + producer config).
2. Thêm consumer thứ 2 vào group `lab2-group` → quan sát **rebalance** (log `Assigning partitions`).
3. Mô phỏng poison message (value rác) → skip offset (commit tiếp) + log thay vì crash.
4. Đo lag: `kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group lab2-group`.
5. Replay: `kafka-consumer-groups.sh ... --reset-offsets --to-earliest --execute` rồi chạy lại consumer.

**Expected**: 10 users × 100 msg in đúng thứ tự 0..99; rebalance không mất message; lag về 0 sau khi scale.

**Acceptance criteria**:
- [ ] Không có log `ORDER VIOLATION`.
- [ ] Thêm consumer thứ 2 → rebalance xảy ra, tổng số message xử lý vẫn 1000.
- [ ] Lag = 0 sau khi chạy xong.

**Hints**: `min.insync.replicas` phải set ở **broker** (`server.properties`) và `acks=-1` ở producer — thiếu 1 trong 2 không có tác dụng. **Extension**: bật KRaft mode; log compaction cho topic state (`lab2-state`).

---

### Lab 3 — SQS FIFO với LocalStack

**Problem**: Notification service — FIFO queue, `MessageGroupId=userId`, `MessageDeduplicationId=messageId`; worker Node simulate xử lý; redrive tới DLQ sau 5 lần.

**Tasks**:
1. Tạo queue bằng AWS SDK (`CreateQueue` attributes) — hoặc Terraform:

```hcl
# lab3/queue.tf
resource "aws_sqs_queue" "notif" {
  name                        = "notifications.fifo"
  fifo_queue                  = true
  content_based_deduplication = false
  visibility_timeout_seconds  = 30
  message_retention_seconds   = 345600
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.notif_dlq.arn
    maxReceiveCount     = 5
  })
}
resource "aws_sqs_queue" "notif_dlq" {
  name       = "notifications.dlq.fifo"
  fifo_queue = true
}
```

2. Publish 2 message **trùng** `MessageDeduplicationId` → xác nhận chỉ 1 được xử lý:

```typescript
// lab3/publish.ts
const client = new SQSClient({ endpoint: "http://localhost:4566", region: "us-east-1",
  credentials: { accessKeyId: "test", secretAccessKey: "test" } });
const url = (await client.send(new GetQueueCommand({ QueueName: "notifications.fifo" }))).QueueUrl!;
for (let i = 0; i < 2; i++) {
  await client.send(new SendMessageCommand({
    QueueUrl: url,
    MessageBody: JSON.stringify({ userId: "u1", text: "OTP 1234" }),
    MessageGroupId: "u1",
    MessageDeduplicationId: "msg-001",   // TRÙNG cả 2 lần
  }));
}
// → ReceiveMessage chỉ trả về 1 message trong cửa sổ 5 phút
```

3. Cấu hình `VisibilityTimeout=30` và chứng minh message "tái xuất hiện" khi **không** Delete: nhận message, sleep 35s, nhận lại → cùng `MessageId` quay lại.
4. Đo chi phí: giá SQS ~$0.40/million request (us-east-1, tier đầu) → 10M msg/ngày ≈ $4/ngày ≈ $120/tháng. So sánh self-host RabbitMQ 3 node: ~3× EC2 t3.medium (~$100/tháng) + thời gian SRE.

**Acceptance criteria**:
- [ ] Dedup hoạt động (chỉ 1 lần xử lý cho 2 lần send cùng ID).
- [ ] DLQ nhận message sau đúng 5 lần receive fail (không Delete).
- [ ] Document được 3 khác biệt Standard vs FIFO (ordering, dedup, throughput).

**Extension**: SQS + SNS fan-out; S3 event notification → SQS.

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì:**
Vận hành được **một** broker: deploy, backup, upgrade; đọc được metrics (queue depth, unacked, lag); debug được consumer lag trong 30 phút; viết được code retry + idempotent. Biết chạy `docker compose` local và tra management API.

**Staff cần sâu hơn gì:**
- **Capacity planning**: tính throughput/latency budget cho hệ thống. *"1 partition ≈ 10MB/s — tại sao không 100 partitions cho 1 service?"* — vì rebalance lâu hơn, controller pressure, file handle, và **ordering granularity mịn hơn nhưng migration đắt hơn**. Partition sizing = f(throughput, consumer parallelism, hot-key distribution), không phải越多越好.
- **Multi-team ownership**: ai sở hữu schema? Chính sách breaking change → **Schema Registry** với compatibility BACKWARD/FORWARD (Kafka); RabbitMQ thì dùng versioned payload + tolerant reader.
- **Migration strategy**: dual-write + CDC sang Kafka mà không downtime; outbox để đảm bảo DB và MQ nhất quán (xem PART 7).
- **Cost modeling**: SQS pay-per-use vs self-managed cluster 3 nodes + SRE time. Staff phải đưa ra con số, không phải cảm tính.

**Principal quan tâm chiến lược gì:**
- Message bus như **sản phẩm nội bộ**: chọn 1 công nghệ làm chuẩn hay đa-broker theo use case? (Đa-broker = training cost ×N, nhưng tránh 1 tool sai cho mọi việc.)
- **Build-vs-buy**: self-host Kafka vs Confluent Cloud/MSK — tính cả on-call load.
- **Compliance/audit**: event sourcing làm nguồn sự thật cho ledger → retention = legal requirement.
- **Organizational coupling**: giới hạn blast radius; tránh "distributed monolith" (event contracts rõ ràng, mỗi team owns schema của mình).
- **Avoid over-engineering**: SQS cho startup; **đừng** tự dựng Kafka cluster 6 node khi 100 msg/giây.

**Quyết định kiến trúc**:
- **Standard vs FIFO**: chỉ cần order theo 1 nhóm nhỏ (user) → FIFO; toàn cục → Kafka key partition.
- **Event vs command**: MQ tốt cho **command** (làm gì đó); **event** (đã xảy ra gì đó) cần log/replay → Kafka/EventBridge.
- **Outbox pattern** thay vì dual-write DB+MQ: ghi event vào table `outbox` cùng transaction với business row → CDC poller publish → không bao giờ có DB ghi mà MQ miss (hoặc ngược lại).

**Trade-offs tổ chức**:
- Ai chịu on-call khi broker sự cố? (Nếu team trả lời "team khác" → incentive sai, sẽ có outage kéo dài.)
- Chi phí training: RabbitMQ dễ vào, Kafka cần training thật (partition/rebalance/EOS).
- Standardized observability: OpenTelemetry correlation ID truyền qua message header **bắt buộc** trong standard nội bộ.

---

## PART 12 – Knowledge Assessment

> **KHÔNG hiện đáp án.** Tự làm trước, rồi đối chiếu với kiến thức đã học.

**5 câu hiểu biết**

1. Phân biệt 3 mô hình: exchange/binding, partition/offset, visibility timeout — mỗi khái niệm thuộc hệ nào và **tại sao**?

2. Vì sao Kafka **không có** native "delayed message" còn SQS có `DelaySeconds` tối đa 14 ngày, RabbitMQ cần plugin TTL?

3. Giải thích tại sao "exactly-once **delivery**" không khả thi nhưng "exactly-once **processing**" khả thi — cơ chế cụ thể ở từng hệ thống?

4. Publisher confirm của RabbitMQ khác gì với `acks=all` của Kafka và với SQS (không có ack từ broker tới producer)?

5. Khi nào chọn FIFO SQS thay vì Kafka với key-based partitioning để giữ thứ tự?

**3 phân tích tình huống**

6. Consumer xử lý 2s/message, queue nhận 100 msg/s → lag tích lũy. Nêu **4 nguyên nhân có thể** (prefetch, partitions, poison, slow DB) và cách chẩn đoán bằng metric/logs.

7. Sau khi thêm consumer thứ 2, hệ thống phát hiện **duplicate xử lý thanh toán**. Phân tích root cause (auto-commit, rebalance, at-least-once) và thiết kế idempotency.

8. Team chuyển từ RabbitMQ sang Kafka cho cùng bài toán order. Liệt kê **5 rủi ro migration** (ordering semantics, retry model, retention, operational skill, dual-write window) và chiến lược giảm rủi ro.

**2 thiết kế hệ thống**

9. Thiết kế notification pipeline (email/SMS/push) cho **5M user/ngày** trên AWS: chọn SQS/SNS, DLQ, rate limit, ordering theo user, idempotency, monitoring, estimated cost.

10. Thiết kế **event sourcing cho payment ledger** với Kafka: topic design (key, partition, retention), schema registry, snapshotting, exactly-once với transactional outbox, replay strategy, PII masking.

**1 bài tổng hợp**

11. So sánh toàn diện 3 hệ thống cho 3 use case — **task queue cho image processing, event stream cho clickstream, work queue cho email serverless** — lập bảng chọn, giải thích trade-off, nêu **2 anti-pattern mỗi hệ thống**.

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | AMQP model gồm những thành phần gì? | Producer → Exchange → Binding → Queue → Consumer (+ack, prefetch, DLX). |
| 2 | Kafka partition dùng để làm gì? | Đơn vị song song hóa & ordering; nhiều partition = nhiều consumer song song, nhưng chỉ 1 consumer per partition trong group. |
| 3 | Visibility timeout trong SQS? | Khoảng thời gian message bị "ẩn" sau khi receive để xử lý; hết hạn mà không delete → message quay lại (nguồn duplicate). |
| 4 | DLQ là gì và khi nào dùng? | Dead Letter Queue chứa message không xử lý được sau N lần; dùng với poison message; alert ngay khi depth > 0. |
| 5 | Consumer rebalance là gì? | Kafka redistribute partitions khi thêm/rút consumer; có thể gây pause xử lý & duplicate nếu commit không đúng. |
| 6 | Quorum queue trong RabbitMQ? | Queue replicas bằng Raft (thay mirrored queue), chịu lỗi node, cần majority quorum sống; throughput thấp hơn classic. |
| 7 | Log compaction trong Kafka? | Giữ bản ghi mới nhất cho mỗi key (state topic), không xóa theo time — dùng cho CDC/snapshot; khác retention theo size/time. |
| 8 | 3 failure mode kinh điển của MQ? | Message loss (không durable/acks thấp), duplicate (at-least-once/rebalance), poison message (crash loop → DLQ). |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

1. **3 mô hình**: broker routing (RabbitMQ) vs distributed log (Kafka) vs managed queue (SQS) — không có cái "tốt nhất", chỉ có cái **phù hợp bài toán**.
2. **Ordering scope**: per-queue / per-partition / per-MessageGroupId — thiết kế key/group từ đầu, không sửa sau.
3. **Delivery semantics**: mọi hệ thống đều mặc định **at-least-once** ở mức nào đó → **thiết kế idempotent ngay từ đầu**, không phải "sửa sau".
4. **DLQ + correlation ID + lag/depth metric** = baseline production, không phải optional.
5. **exactly-once processing = at-least-once + idempotent consumer** (Kafka EOS transaction chỉ giúp phần log, không替代 side-effect idempotency).

### Takeaways

1. Không có hệ thống nào "tốt nhất" — chỉ phù hợp bài toán.
2. Mọi MQ đều có thể duplicate → idempotency key (`messageId`) + inbox/unique constraint.
3. DLQ + correlation ID + lag/depth metric là baseline production.
4. Đừng tự quản broker nếu team chưa đủ kỹ năng — SQS/MQaaS là lựa chọn chính đáng, không phải "yếu kém".
5. Retry phải có **giới hạn** và **phân loại lỗi** — retry vô hạn = poison loop.

### Checklist tự đánh giá (tick được = đã nắm)

- [ ] Giải thích được 3 khác biệt cốt lõi: routing / log / managed queue.
- [ ] Chạy được 3 biến thể code (rabbit | kafka | sqs) và đọc được expected output.
- [ ] Thiết kế được retry + DLQ + idempotency cho 1 service bất kỳ.
- [ ] Chọn được broker cho 1 scenario có lập luận trade-off (không phải "quen dùng cái nào").
- [ ] Chỉ ra được 5 failure modes và cách phát hiện bằng metric (lag, depth, unacked, duplicate rate, DLQ count).

### Liên hệ bài sau

**Lesson 21 — Distributed Systems Fundamentals and CAP Theorem**: MQ giúp hệ thống chọn **AP / eventual consistency** khi partition xảy ra — message được buffer ở broker thay vì fail ngay. Message loss/rebalance chính là một dạng **partition tolerance** cần kế hoạch. CAP sẽ cho ta ngôn ngữ chính thức để nói về những trade-off mà PART 9 của bài này mới chỉ mô tả bằng từ ngữ kỹ thuật.

---

### Tài liệu tham khảo (nguồn thật)

- RabbitMQ Docs — Quorum Queues, Publisher Confirms, TTL & Dead Letter Exchanges: https://www.rabbitmq.com/docs/quorum-queues, https://www.rabbitmq.com/docs/confirms, https://www.rabbitmq.com/docs/dlx
- Apache Kafka Docs — Producer/Consumer configs, Exactly-Once Semantics (KIP-98), KRaft: https://kafka.apache.org/documentation/#producerconfigs, https://kafka.apache.org/documentation/#consumerconfigs, https://kafka.apache.org/documentation/#eos
- AWS SQS Developer Guide — Visibility Timeout, FIFO Deduplication, DLQ Redrive: https://docs.aws.amazon.com/AmazonSQS/latest/dg/visibility-timeout.html, https://docs.aws.amazon.com/AmazonSQS/latest/dg/fifo-queues.html, https://docs.aws.amazon.com/AmazonSQS/latest/dg/sqs-dead-letter-queues.html
- Confluent Blog & engineering blogs (Netflix/LinkedIn) về Kafka operations.
- Số liệu throughput trong bài là **ước lượng, tùy payload/hardware** — phải benchmark trên workload thật trước khi cam kết capacity.
