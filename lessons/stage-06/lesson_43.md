# Lesson 43: System Design — Real-time Chat System: Từ WebSocket đến Kiến trúc Triệu User

> **Stage 6 | Module: Architecture (System Design) | Thời lượng ước tính: 90 phút**
> **Bài trước:** stage-06/lesson_42 — System Design: URL Shortener at Scale (read-heavy)
> **Bài sau:** stage-06/lesson_44 — Technical Decision Making and ADRs (dùng case study này minh họa ADR)
> **Ngôn ngữ:** Node.js 18+ / TypeScript + Java 17 (ví dụ JVM)

---

## PART 1 – Learning Objectives

**Tên bài:** "Hệ thống Chat Real-time: Từ WebSocket đến Kiến trúc Triệu User"

**Module:** Architecture (Stage 6 — System Design) — Lesson 43.

**Objectives — sau bài này bạn có thể:**

1. Thiết kế kiến trúc hệ thống chat real-time hỗ trợ **1M+ concurrent connections**, với capacity planning cụ thể (RAM, CPU, file descriptors).
2. So sánh trade-off giữa **HTTP Long Polling, SSE, WebSocket, gRPC streaming** — không phải "WebSocket là nhanh nhất" một cách máy móc, mà hiểu *tại sao* từng lựa chọn thắng/thua ở từng dimension.
3. Hiểu **internals của WebSocket protocol**: HTTP Upgrade handshake, frame format (opcode, mask, payload length), control frames (ping/pong/close).
4. Thiết kế **message broker pattern** cho fan-out messages (Redis Pub/Sub vs Redis Streams vs Kafka vs NATS) và chọn đúng theo scale.
5. Phân tích **message ordering, delivery guarantee** (at-most-once / at-least-once / exactly-once) và thiết kế **idempotency** phù hợp cho chat.
6. Thiết kế **storage layer 3 tầng**: hot (Redis) / warm (Cassandra-ScyllaDB) / cold (S3) với TTL policy và migration flow.
7. Triển khai **presence system** (online/offline/typing) với heartbeat mechanism, last-will và distributed detection.
8. Thiết kế **notification system**: online → WebSocket, offline → push (FCM/APNs) + offline queue, sync protocol bằng delta.
9. Hiểu **E2EE với Signal Protocol** (X3DH + Double Ratchet): forward secrecy hoạt động như thế nào trong chat multi-device.
10. Scale horizontally với **consistent hashing, connection affinity, shard-aware routing**, và xử lý thundering herd khi reconnect.

**Prerequisites:** Lesson 42 (URL Shortener at Scale — read-heavy design, caching, rate limiting), kiến thức Redis/Kafka cơ bản, WebSocket API ở client-side.

**Estimated time:** 90 phút (đọc 40', code 30', assessment 20').

**Liên hệ bài trước/sau:** Bài 42 cover hệ thống **read-heavy** (URL shortener: 99% đọc, 1% ghi, cache là trung tâm). Bài này đảo chiều: **write-heavy + stateful connection** — mỗi user giữ 1 connection sống, mỗi message phải fan-out đến hàng nghìn recipient. Bài sau (lesson 44: Technical Decision Making and ADRs) sẽ dùng chính case study chat này để minh họa quy trình viết ADR: tại sao chọn WebSocket thay vì SSE, tại sao chọn Kafka thay vì chỉ Redis Pub/Sub.

---

## PART 2 – Problem First

**Kịch bản production:** Bạn là Staff Engineer tại một startup messaging. CEO yêu cầu launch hệ thống chat hỗ trợ **500K DAU trong 3 tháng**. Product yêu cầu:

- Message delivery **< 200ms p99** end-to-end.
- Group chat lên tới **10K members**.
- Typing indicators, read receipts, message search, file sharing.
- Team backend hiện tại: **5 engineer**.

**Các câu hỏi kỹ thuật đặt ra (đây là bài toán, không phải feature list):**

1. **Tại sao REST API không đủ cho real-time?** Với polling mỗi 1 giây, 500K users = 500K request/giây chỉ để *hỏi* "có tin mới không?" — phần lớn response rỗng. Overhead HTTP header ~800 byte/request × 500K = **400MB/giây** băng thông chỉ cho "nothing new". Đó là waste cấu trúc, không phải waste config.
2. **500K concurrent WebSocket connections cần bao nhiêu tài nguyên?** Mỗi connection tốn kernel socket buffer (~16–64KB default) + application state (~2–8KB) + 1 file descriptor. ước tính: 500K × ~32KB ≈ **16GB RAM** chỉ cho connection state, chưa tính business logic. Vậy 1 server 16GB *có thể* chứa, nhưng cần tune `ulimit -n`, epoll, và GC (nếu JVM).
3. **Khi user A gửi vào group 10K members, làm sao deliver cho tất cả trong < 200ms?** Đây là **fan-out problem**: 1 message → 10K deliveries. Nếu mỗi delivery mất 1ms tuần tự = 10s (fail). Cần parallel fan-out qua broker + nhiều gateway.
4. **Server crash giữa chừng, message có bị mất không?** Nếu chỉ Redis Pub/Sub (không persistence) → mất. Cần durable log (Kafka) + ACK semantics.
5. **Làm sao biết 500K user nào online?** Không thể poll từng user. Cần heartbeat + distributed presence store.
6. **10 tỷ messages, query < 100ms bằng cách gì?** PostgreSQL không xử lý nổi (xem Part 5). Cần Cassandra partition theo conversation + Elasticsearch cho search.

**Failure teaser:** Discord outage 2021 — sau một deploy, **hàng triệu connections reconnect cùng lúc** → thundering herd → CPU spike → timeout → nhiều reconnect hơn → cascade failure. Câu hỏi cho bạn: *thundering herd sinh ra từ cơ chế nào, và jittered backoff xử lý nó ở tầng nào?* (Trả lời ở PART 8.)

**Điểm mấu chốt của bài học:** Chat không phải "REST + thêm WebSocket". Nó đảo ngược vài giả định cơ bản của web app thông thường — từ *stateless* sang *stateful connection*, từ *read-heavy* sang *write + fan-out heavy*, từ *request-response* sang *bidirectional stream*. Mọi design decision sau này đều xoay quanh hệ quả của 3 sự đảo ngược đó.

---

## PART 3 – Runnable Code First

Ba ví dụ dưới đây chạy thật được. Cấu trúc thư mục:

```
chat-lab/
├── package.json
├── 01-server.ts
├── 02-client.ts
└── 03-redis-fanout.ts
```

```json
{
  "name": "chat-lab",
  "type": "module",
  "scripts": {
    "server": "tsx 01-server.ts",
    "client": "tsx 02-client.ts",
    "fanout": "tsx 03-redis-fanout.ts"
  },
  "dependencies": {
    "ws": "^8.18.0",
    "ioredis": "^5.4.0"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "@types/ws": "^8.5.0",
    "typescript": "^5.6.0"
  }
}
```

```bash
npm install && npm run server   # terminal 1
npm run client                  # terminal 2 (mở 2 lần để có 2 client)
```

### Ví dụ 1 — WebSocket server cơ bản (Node.js + ws)

```ts
// 01-server.ts — WebSocket chat server (broadcast + heartbeat)
import { WebSocketServer, WebSocket } from "ws";

const PORT = 8080;
const clients = new Set<WebSocket>();

const wss = new WebSocketServer({ port: PORT, perMessageDeflate: false });
// perMessageDeflate: false — nén CPU-tradeoff; chat message nhỏ, nén không đáng

console.log(`[server] listening on ws://localhost:${PORT}`);

wss.on("connection", (ws, req) => {
  const ip = req.socket.remoteAddress;
  clients.add(ws);
  console.log(`[server] +1 connection (total=${clients.size}) from ${ip}`);

  // Server chủ động ping mỗi 30s để detect dead connection (half-open TCP)
  const heartbeat = setInterval(() => {
    if (ws.readyState === WebSocket.OPEN) ws.ping();
    else clearInterval(heartbeat);
  }, 30_000);

  ws.on("pong", () => {
    // Nhận pong = client còn sống. Có thể update lastSeen ở đây.
    (ws as any).isAlive = true;
  });

  ws.on("message", (raw) => {
    const text = raw.toString();
    console.log(`[server] recv: ${text}`);

    // Client gửi JSON frame {type,text} — unwrap text trước khi broadcast
    // để client nhận {type, text, ts} sạch, không bị nested JSON
    let body = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.text === "string") body = parsed.text;
    } catch { /* plain text — giữ nguyên */ }

    // Broadcast tới MỌI client đang mở (kể cả người gửi)
    const payload = JSON.stringify({
      type: "message",
      text: body,
      ts: Date.now(),
    });
    for (const peer of clients) {
      if (peer.readyState === WebSocket.OPEN) {
        peer.send(payload); // non-blocking: đẩy vào kernel send buffer
      }
    }
  });

  ws.on("close", () => {
    clearInterval(heartbeat);
    clients.delete(ws);
    console.log(`[server] -1 connection (total=${clients.size})`);
  });

  ws.on("error", (err) => console.error("[server] socket error:", err.message));
});
```

**Cách chạy & expected output:**

```bash
npm run server
# [server] listening on ws://localhost:8080
# [server] +1 connection (total=1) from ::1
# [server] recv: {"type":"message","text":"hello from 02-client"}
```

**Giải thích từng bước:**
1. `WebSocketServer({ port })` mở TCP server, sẵn sàng nhận HTTP Upgrade request.
2. `clients: Set<WebSocket>` — **connection registry in-memory** (bản chất; production sẽ có thêm Redis hash để route giữa nhiều server — xem Part 5).
3. Broadcast vòng lặp `for...of` — O(N) mỗi message. Với 10K connections trên 1 server, 1 vòng lặp = vài ms; đó là lý do fan-out toát ra broker thay vì vòng lặp trong-process.
4. `ws.ping()` mỗi 30s — phát hiện **half-open connection** (mạng chết nhưng TCP không close rõ ràng). Client phải trả `pong` (automatic trong hầu hết runtime).

### Ví dụ 2 — Client với exponential backoff + heartbeat + offline queue

```ts
// 02-client.ts — reconnect logic, jitter, offline message queue
import WebSocket from "ws";

const URL = "ws://localhost:8080";
const MAX_BACKOFF_MS = 30_000;

/** Exponential backoff + full jitter — chống thundering herd (xem PART 8) */
function nextDelay(attempt: number): number {
  const exp = Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);
  return Math.random() * exp; // full jitter: [0, exp)
}

class ChatClient {
  private ws?: WebSocket;
  private attempt = 0;
  private heartbeat?: NodeJS.Timeout;
  private outbox: string[] = []; // queue cho message gửi khi offline

  connect() {
    console.log(`[client] connecting (attempt ${this.attempt})...`);
    this.ws = new WebSocket(URL);

    this.ws.on("open", () => {
      console.log("[client] CONNECTED");
      this.attempt = 0;

      // Heartbeat: ping server mỗi 25s (server ping 30s — client ping dày hơn
      // để server không bao giờ chờ lâu; hai phía đều chủ động detect)
      this.heartbeat = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.ping();
      }, 25_000);

      // Flush outbox — các message đã gửi trong lúc mất mạng
      while (this.outbox.length > 0) {
        const msg = this.outbox.shift()!;
        this.ws.send(msg);
        console.log(`[client] flushed queued: ${msg}`);
      }
    });

    this.ws.on("message", (raw) => {
      console.log("[client] recv:", raw.toString());
    });

    this.ws.on("close", () => {
      console.log("[client] DISCONNECTED");
      clearInterval(this.heartbeat);
      this.scheduleReconnect();
    });

    this.ws.on("error", (err) => {
      console.error("[client] error:", err.message); // close sẽ tự fire sau
    });
  }

  private scheduleReconnect() {
    const delay = nextDelay(this.attempt++);
    console.log(`[client] reconnect in ${Math.round(delay)}ms`);
    setTimeout(() => this.connect(), delay);
  }

  send(text: string) {
    const frame = JSON.stringify({ type: "message", text });
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    } else {
      this.outbox.push(frame); // buffer, không mất
      console.log("[client] offline, queued:", text);
    }
  }
}

const client = new ChatClient();
client.connect();
client.send("hello from 02-client");
setInterval(() => client.send(`tick ${new Date().toISOString()}`), 5000);
```

**Cách chạy & expected output:**

```bash
npm run client
# [client] connecting (attempt 0)...
# [client] offline, queued: hello from 02-client
# [client] CONNECTED
# [client] flushed queued: {"type":"message","text":"hello from 02-client"}
# [client] recv: {"type":"message","text":"hello from 02-client","ts":...}
# ... (restart server) ...
# [client] DISCONNECTED
# [client] reconnect in 843ms      ← delay ngẫu nhiên, không đồng loạt
# [client] CONNECTED
# [client] flushed queued: {"type":"message",...}
```

**Cách kiểm tra:** `kill` server rồi `npm run server` lại → client tự reconnect trong < 30s, message gửi trong lúc chết nằm trong outbox và được flush khi reconnect.

### Ví dụ 3 — Redis Pub/Sub cho multi-server fan-out

```ts
// 03-redis-fanout.ts — chạy 3 instances: mỗi instance broadcast qua Redis
import { WebSocketServer, WebSocket } from "ws";
import Redis from "ioredis";

const PORT = Number(process.argv[2] ?? 8080); // node 03-redis-fanout.ts 8080|8081|8082
const CHANNEL = "chat:room:lobby";

const wss = new WebSocketServer({ port: PORT });
const local = new Set<WebSocket>();

// MỖI instance đều publish VÀ subscribe — Redis là "bus" giữa các gateway
const pub = new Redis(); // publish khi client local gửi message
const sub = new Redis(); // subscribe nhận message từ instance khác

sub.subscribe(CHANNEL, (err) => {
  if (err) throw err;
  console.log(`[ws:${PORT}] subscribed to ${CHANNEL}`);
});

sub.on("message", (_channel, msg) => {
  // Chỉ forward tới client CỦA MÌNH — fan-out cross-server do Redis lo
  for (const ws of local) {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }
  console.log(`[ws:${PORT}] fan-out to ${local.size} local clients`);
});

wss.on("connection", (ws) => {
  local.add(ws);
  console.log(`[ws:${PORT}] +connection (local=${local.size})`);

  ws.on("message", async (raw) => {
    const text = raw.toString();
    const payload = JSON.stringify({ type: "message", text, from: PORT });
    // Publish → Redis → mọi instance (kể cả instance này) nhận → local fan-out
    await pub.publish(CHANNEL, payload);
  });

  ws.on("close", () => local.delete(ws));
});
```

**Cách chạy & expected output (3 terminal):**

```bash
npx tsx 03-redis-fanout.ts 8080
npx tsx 03-redis-fanout.ts 8081
npx tsx 03-redis-fanout.ts 8082
# Client kết nối cổng 8080, gửi "hi" → output ở CẢ BA terminal:
# [ws:8080] fan-out to 1 local clients
# [ws:8081] fan-out to 1 local clients   ← message đến client trên server khác
# [ws:8082] fan-out to 0 local clients
```

**Cách kiểm tra load:** dùng `k6` hoặc `artillery`:

```bash
npx artillery run --config '{"target":"ws://localhost:8080","phases":[{"duration":60,"arrivalRate":50}]}" -
# xem p50/p99 latency, message delivery rate phải ~100%
```

---

## PART 4 – First Principles Explanation

### Bản chất: tại sao real-time khác request-response

**Half-duplex vs Full-duplex.** HTTP là half-duplex theo tầng ứng dụng: client gửi request, server trả response, rồi kết thúc "turn". Một TCP connection HTTP/1.1 *có thể* reuse (keep-alive), nhưng mô hình message vẫn là request→response có ID. Chat cần **hai phía cùng nói bất kỳ lúc nào**: user gõ → server push typing indicator sang người kia *ngay*, không ai "hỏi" trước. WebSocket là full-duplex trên **một TCP connection duy nhất**: hai hướng independent.

**WebSocket protocol internals (RFC 6455):**

1. **Handshake** — client gửi HTTP GET với header `Upgrade: websocket`, `Connection: Upgrade`, `Sec-WebSocket-Key: <base64 16 bytes ngẫu nhiên>`, `Sec-WebSocket-Version: 13`. Server trả `101 Switching Protocols` + `Sec-WebSocket-Accept = base64(SHA1(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))`. Magic string cố định trong RFC để chống nhầm lẫn với server HTTP thường. **Sau handshake, HTTP chỉ còn là "vỏ" — dữ liệu là binary frame.**
2. **Frame format** — mỗi frame: `FIN(1 bit) + RSV(3) + Opcode(4) | MASK(1) + Payload length(7) | [Extended length 16/64] | [Masking key 4 bytes] | Payload`. Opcode: `0x1` text, `0x2` binary, `0x8` close, `0x9` ping, `0xA` pong. Payload length: 7 bits (≤125), 125→2 bytes extended (≤65535), 126→8 bytes extended. **Frame header tối thiểu 2 byte** — so với ~800 byte HTTP header mỗi request của polling.
3. **Masking** — client→server BẮT BUỘC mask (4-byte key XOR từng byte payload); server→client không mask. Lý do: bảo vệ **cache poisoning** — proxy HTTP không hiểu WebSocket frame nên có thể lẫn lẫn response của client với dữ liệu trung gian; mask khiến payload mang "noise" ngẫu nhiên, attacker không control được byte. Chi phí: 4 byte + XOR — negligible.
4. **Control frames** — ping/pong/close phải được xử lý bởi protocol, không đi qua application layer. Ping/pong là cơ chế keep-alive + RTT estimate.

### Tại sao WebSocket thắng Long Polling và SSE (và khi nào không)

| | Long Polling | SSE | WebSocket |
|---|---|---|---|
| Model | HTTP request giữ mở, server hold tới khi có data rồi trả, client ngay lập tức request lại | Server→client 1-way qua HTTP (Content-Type: text/event-stream) | Full-duplex 2-way |
| Overhead | ~800 byte HTTP header **mỗi vòng lặp** | Header 1 lần, rồi stream | 2 byte frame header |
| Browser limit | 6 connections/host (HTTP/1.1) | 6 connections/host (cùng limit) | 1 connection cho mọi channel |
| Latency | Tệ nhất ở boundary: server vừa trả "hết chờ" → client phải round-trip mới poll tiếp (idle gap) | Tốt cho server-push | Tốt nhất, không idle gap |
| Hạ tầng | Mọi proxy/cache | Cần hỗ trợ streaming (buffering proxy là kẻ thù) | Cần upgrade + sticky session |

**SSE không phù hợp chat** vì 1 chiều — chat cần client gửi message. Bạn *có thể* ghép SSE (down) + POST (up), nhưng rồi bạn tự chế lại WebSocket với nhiều điểm hỏng hơn. **Long Polling vẫn sống sót** như fallback cho môi trường firewall chặn WS.

### Memory model của WebSocket connection

- Kernel: mỗi TCP socket có send/receive buffer (default `net.ipv4.tcp_rmem/wmem`, có thể 64KB–4MB). Tune về 16–64KB cho chat.
- Application: `ws` library giữ `Buffer`, timer heartbeat, callback — ~2–8KB/conn.
- **1M connections ≈ 2–8GB application + kernel buffers + 1M file descriptors.**
- `ulimit -n` phải ≥ 1M+ margin. Node.js dùng **libuv + epoll** (Linux) — O(1) readiness notification, một thread event loop quét tất cả; Python gunicorn thì không. **Đây là lý do Node/Go/Elixir (BEAM) thống trị chat gateway, không phải vì "JS nhanh".**

### Message lifecycle & state machine

```
Client A send → Gateway nhận → Validate (auth, rate limit, membership)
  → Persist (Kafka/durable log) → Assign sequence number
  → Fan-out worker lấy list recipient từ Conversation Service
  → Push qua Redis Pub/Sub → Gateway chứa connection của từng recipient
  → Gateway send frame → Client B nhận → Client B ACK
  → Gateway mark delivered → (khi user mở) mark read
```

State machine của message: `sending → sent → delivered → read`. Mỗi transition là một event bất biến, lưu append-only — bài 39 (Event Sourcing) chính là công cụ mô hình hóa chỗ này.

**Giả định cốt lõi (đừng quên khi design khác):**
- TCP không mất thứ tự trong *một* connection, nhưng **không có guarantee giữa nhiều connection** (mỗi lần reconnect có thể đi qua route khác).
- Server có thể chết bất kỳ lúc nào → mọi state in-memory của connection là **không bền** (ephemeral). State bền phải ra ngoài (Redis/Kafka/DB).
- Fan-out N recipient = N unit work → **O(N) write amplification** là bài toán trung tâm, không phải bài toán phụ.

---

## PART 5 – Deep Technical Exploration

### 5.1 Architecture patterns (4 cấp độ scale)

1. **Direct WebSocket (single server)** — mọi state in-memory. Đơn giản, nhưng: 1 server, không HA, restart = mất toàn bộ connection. Scale tới ~10–50K connections.
2. **WebSocket + Redis Pub/Sub** — nhiều gateway, Redis làm bus. Scale ~50K–100K/server, tổng giới hạn bởi Redis (khoảng vài trăm nghìn subscriber channel). **Nhược điểm: Pub/Sub không persist** — subscriber lag = message mất.
3. **WebSocket + Kafka + Fan-out service** — Kafka là durable log (source of truth của message), fan-out workers đọc từ Kafka, resolve recipient list, push qua Pub/Sub (hoặc trực tiếp qua gateway RPC) tới các server chứa connection. Scale tới triệu connections. Replay được (Kafka retention) nếu fan-out worker crash giữa chừng.
4. **Gateway + Chat service + Storage service (microservices)** — tách theo bounded context: Gateway (connection, framing, auth), Chat Service (business logic: message, thread, receipt), Storage Service (persistence, search), Presence Service, Notification Service. Phù hợp khi **nhiều team** cùng sở hữu — inverse Conway: kiến trúc phản chiếu team topology.

### 5.2 Connection management

- **Connection registry**: `HSET conn:user:{userId} {serverId} {connectionId} {ts}` trong Redis. Khi cần gửi cho user → lookup serverId → gửi qua internal channel tới server đó. Registry phải có **TTL + heartbeat refresh** — nếu server chết, entry hết hạn tự dọn (fail-safe thay vì manual cleanup).
- **Sticky session / connection affinity**: WebSocket *bắt* (upgrade) đi qua LB → server X; mọi request cùng user nên về X. Dùng **consistent hashing** (chỉ hash userId, không hash toàn bộ request) — khi thêm/bớt server, chỉ ~K/N connection phải migrate. HAProxy/NGINX hỗ trợ `hash $consistent` upstream.
- **Graceful shutdown**: SIGTERM → server ngừng nhận connection mới → **drain**: gửi `close frame` code 1001 (going away) → client reconnect (có jitter) sang server khác → registry cập nhật. Không drain = client nhận TCP RST đột ngột, mất outbox.

### 5.3 Delivery guarantees & idempotency

- **At-most-once**: gửi rồi quên. Mất message → chat không chấp nhận được cho message text.
- **At-least-once**: server retry cho tới khi ACK. **Dễ mất = duplicate** (retry sau khi ACK mất). Giải pháp: **idempotency key** — client sinh `messageId` (UUID v7 theo thời gian), server dedup bằng Redis `SETNX` hoặc dedup table. Chat thường dùng at-least-once + client dedup: *đúng* là quan trọng hơn *một lần*.
- **Exactly-once**: trên lý thuyết = at-least-once + dedup at-least-once. Kafka exactly-once semantics (idempotent producer + transaction) áp được **trong broker**, nhưng end-to-end (DB write + side effect) vẫn cần idempotency key ở application. **Chi phí: latency +20–50%** — chat message thường *không* worth nó; dùng đúng chỗ: payment message, order events.

### 5.4 Ordering guarantee

- **Kafka**: 1 partition = 1 thứ tự. Đặt `partitionKey = conversationId` → mọi message cùng conversation đi cùng partition → **ordering per conversation** được đảm bảo (với single producer/producer.idempotence). Số partition phải đủ lớn cho throughput, nhưng too many partition = overhead — trade-off kinh điển.
- **Không có thứ tự toàn cục** (global ordering) trong distributed system — đó là bản chất (Lamport: causal ordering chỉ đảm bảo được causal, không phải wall-clock). Chat chỉ cần **per-conversation ordering**.
- Client-side: gán **sequence number monotonic per conversation** (server cấp). Client nhận seq nhảy cóc → reorder buffer chờ 100ms (xem Failure 5).

### 5.5 Storage architecture 3 tầng

| Tầng | Tuổi | Store | Query pattern |
|---|---|---|---|
| Hot | 0–7 ngày | Redis sorted set (`ZADD conv:{id} score=ts member=msg`) | `ZREVRANGE` 0–50 → O(log N), < 1ms |
| Warm | 7 ngày–1 năm | Cassandra/ScyllaDB | `WHERE conversation_id=? AND ts < ? LIMIT 50` |
| Cold | > 1 năm | S3 (parquet) | Athena/Presto, batch |

**Cassandra schema (quan trọng — partition key quyết định mọi thứ):**

```sql
CREATE TABLE messages (
  conversation_id uuid,
  message_id     timeuuid,   -- clustering key DESC: insert theo thời gian
  sender_id      uuid,
  body           text,
  created_at     timestamp,
  PRIMARY KEY (conversation_id, message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
-- Partition = conversation_id → mọi query theo conversation ở CÙNG node
-- 10K-member group: 1 conversation = 1 partition → hot partition risk! (Failure 6)
```

**Search**: Elasticsearch index (`conversation_id` + `sender_id` + `body` analyzer) — sync pipeline: Cassandra → Kafka Connect/CDC → indexer. Full-text search không phải strengths của Cassandra (chỉ prefix trên clustering key).

### 5.6 Presence system

- **Heartbeat**: client gửi `{"type":"ping"}` mỗi 30s. Server ghi `ZADD presence heartbeat {userId} {now}` (score = timestamp). **Presence detector** quét mỗi 5s: `ZRANGEBYSCORE presence -inf (now-90s)` → user nào hết hạn → publish `user:offline`. Timeout = 3× heartbeat interval (chống packet loss ngẫu nhiên, không false-negative vội).
- **Scale**: 500K users / 30s ≈ **16.7K heartbeat/sec** — Redis handle được easily (~100K ops/sec single node). Nhưng mỗi heartbeat là 1 round-trip — gộp: server nhận WS ping (protocol-level, không cần parse app) rồi *server* refresh presence batch mỗi 5s → giảm write Redis 60×.
- **Last-will / server-side detection**: khi connection `close`, server chủ động publish offline ngay (không chờ heartbeat timeout). Heartbeat chỉ là **backstop** cho case crash (không có close event).
- **Typing indicator**: ephemeral, TTL 3s, KHÔNG persist. Publish `typing:{convId}` → fan-out → client hiển thị rồi tự hết. Không cần delivery guarantee — mất 1 typing event = không ai chết.

### 5.7 Notification & sync protocol

- Online → deliver qua WebSocket.
- Offline → FCM/APNs push + lưu vào **offline queue** (Redis list per user, trim 1000 message gần nhất).
- **Sync protocol**: client mở app → gửi `last_seen_ts` → server trả delta (messages > ts). Client đã có từ before → không cần. Đây là **delta sync**, không phải full pull — giống Gmail offline.

### 5.8 Security

- **Transport**: TLS 1.3 (WSS), certificate pinning trên mobile.
- **E2EE — Signal Protocol**: X3DH (Extended Triple Diffie-Hellman) đồng bộ key khi thiết lập session; **Double Ratchet**: mỗi message derive key mới từ chain key (ratchet), forward secrecy — key compromise chỉ decrypt được message *đó*, không decrypt được lịch sử. Multi-device: sender key distribution (1 key cho group, distribute qua pairwise encrypted channels).
- **Rate limiting**: sliding window per-user (Redis `INCR` + expire) — 10 msg/sec user thường, 50 cho group. Per-IP cho connection mới.
- **Moderation**: async pipeline — message → Kafka → moderation service (ML + rules) → flag/block. KHÔNG đồng bộ trong hot path (tăng latency, ML service down = chat down).

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — High-level architecture

```mermaid
graph TB
    subgraph Clients
        C1[Web Client]
        C2[Mobile iOS/Android]
        C3[Desktop Client]
    end

    LB[Load Balancer<br/>HAProxy/NGINX<br/>consistent hash on userId]

    subgraph Gateway Layer["Gateway Layer (stateful, horizontal)"]
        G1[WS Gateway 1<br/>100K conns]
        G2[WS Gateway 2<br/>100K conns]
        G3[WS Gateway N<br/>100K conns]
    end

    subgraph Bus["Message Bus"]
        K[Kafka<br/>topic: messages<br/>partition = conversationId]
        R[Redis Pub/Sub<br/>low-latency fan-out bus]
        RD[Redis<br/>presence + registry + hot cache]
    end

    subgraph Services
        CHAT[Chat Service<br/>validate, seq, persist]
        FO[Fan-out Workers<br/>resolve recipients]
        PRES[Presence Service<br/>heartbeat detect]
        NOTIF[Notification Service<br/>FCM/APNs]
        ST[Storage Service<br/>Cassandra + S3]
        SRCH[Search Service<br/>Elasticsearch]
    end

    C1 & C2 & C3 --> LB
    LB --> G1 & G2 & G3
    G1 --> CHAT
    CHAT --> K
    CHAT --> ST
    K --> FO
    FO --> R
    R --> G1 & G2 & G3
    G1 <--> RD
    PRES --> RD
    PRES --> R
    ST --> SRCH
    FO --> NOTIF
```

**Giải thích:** Lưu ý 3 đặc điểm quan trọng. (1) **Gateway là tầng stateful duy nhất** — mọi tầng còn lại stateless, có thể scale/restart độc lập. (2) **Kafka là nguồn sự thật bền vững** của message; Redis Pub/Sub chỉ là "ống dẫn nhanh" ephemeral. (3) Message đi đúng 1 chiều qua bus: Gateway→Chat→Kafka→Fan-out→Pub/Sub→Gateway, không có vòng lặp feedback trong hot path.

### Sơ đồ 2 — Message delivery flow (sequence)

```mermaid
sequenceDiagram
    participant A as Client A
    participant G1 as Gateway 1<br/>(của A)
    participant CH as Chat Service
    participant K as Kafka<br/>partition N
    participant FO as Fan-out Worker
    participant R as Redis Pub/Sub
    participant G2 as Gateway 2<br/>(của B)
    participant B as Client B

    A->>G1: WS frame {msg, idempotencyKey, convId}
    G1->>CH: validate (auth, rate-limit, membership)
    CH->>CH: assign seq = next(convId)
    CH->>K: produce (key=convId) + persist
    K-->>CH: offset ack (durable)
    CH-->>G1: ACK {status:sent, msgId, seq}
    G1-->>A: ACK → state: sent
    K->>FO: consume message
    FO->>FO: resolve 10K recipients (Conversation Service)
    FO->>R: PUBLISH fan-out payload
    R->>G1: deliver local clients
    R->>G2: deliver local clients
    G2->>B: WS frame
    B->>G2: ACK {msgId}
    G2->>G2: mark delivered (Redis HSET)
    Note over A,B: Khi B mở app: sync delta → mark read
```

**Giải thích:** Điểm then chốt — **ACK từ Kafka về CH trước khi fan-out**. Nghĩa là message *đã durable* ngay cả khi fan-out worker chết (worker restart sẽ re-consume từ offset). Đây là "at-least-once từ broker" + idempotency key ở consumer.

### Sơ đồ 3 — Connection lifecycle state machine

```mermaid
stateDiagram-v2
    [*] --> CONNECTING: JS new WebSocket(url)
    CONNECTING --> OPEN: HTTP 101 + Sec-WebSocket-Accept
    CONNECTING --> CLOSED: handshake fail / network error
    OPEN --> OPEN: exchange data frames
    OPEN --> OPEN: send/recv ping-pong (keep-alive)
    OPEN --> CLOSING: close() hoặc close frame received
    CLOSING --> CLOSED: both sides ack / TCP FIN
    OPEN --> CLOSED: TCP error / timeout / server crash
    CLOSED --> CONNECTING: backoff scheduler (exponential + jitter)
    CLOSED --> [*]: manual stop
```

**Giải thích:** Trạng thái **không quay lại OPEN từ CLOSED** — reconnect luôn đi qua CONNECTING (handshake lại), nghĩa là **toàn bộ application-level state của connection (subscription, pending ACK) phải được rebuild**. Đó là lý do "connection ≠ session": session phải externalize.

### Sơ đồ 4 — Storage tier architecture

```mermaid
graph LR
    W[Write: Chat Service] --> H[Hot: Redis<br/>sorted set<br/>7 ngày]
    H -->|"TTL / cron nightly"| WARM[Warm: Cassandra<br/>1 năm]
    WARM -->|"compaction job"| C[Cold: S3 parquet<br/>vô hạn]
    WARM --> ES[Elasticsearch<br/>search index]
    H -.->|"read: last 50 msgs"| R1[Chat UI]
    WARM -.->|"read: history"| R1
    C -.->|"analytics, compliance"| ATH[Athena / Presto]
    C -.->|"GDPR delete"| X[Delete object]
```

**Giải thích:** Data **luôn luôn đi từ nóng xuống lạnh** (append → migrate → archive). Query chỉ chạm tầng cần thiết: mở conv = đọc Redis (không đụng Cassandra); scroll lịch sử 6 tháng = Cassandra; analytics năm ngoái = S3. Mỗi tầng có **chi phí và latency khác nhau** — design storage là design *tuổi thọ dữ liệu*, không chỉ chọn DB.

*(Gợi ý tương tác — PART 6 yêu cầu HTML/CSS: với bản markdown này, bạn có thể build 1 trang HTML nhúng 4 sơ đồ Mermaid trên + clickable steps cho message flow — mỗi step click hiện detail (payload frame, latency tích lũy). Gắn vào template HTML của lesson ở bước render.)*

---

## PART 7 – Real-World Engineering

### Case 1 — Discord

- **Stack**: Elixir/Phoenix trên BEAM VM — VM này có lightweight process (mỗi connection ~1 process, hàng trăm nghìn process trên 1 node), scheduler preemptive → chống head-of-line blocking. ~**5M+ concurrent connections** per cluster.
- **Storage**: ScyllaDB (Cassandra-compatible, C++ rewrite, predictable latency) cho 100B+ messages.
- **Bài học failure**: sau deploy 2021, *mọi* client reconnect đồng loạt → thundering herd. **Giải pháp**: jittered exponential backoff (client) + **connection staggering** (server nhận connection mới với token bucket, spread theo thời gian).

### Case 2 — Slack

- **Storage**: MySQL sharding by `team_id` với Vitess (orchestration layer) — shard theo tenant để query "messages of team" locality cao.
- **Real-time**: Slack *migrate sang* Cloudflare Durable Objects từ custom solution — DO cho object-level consistency per channel, code ít hơn.
- **Ordering**: per-channel **monotonic counter** — mọi message trong channel nhận seq từ cùng counter, tránh nhầm thứ tự khi multi-thread.
- **Search**: custom indexer + Solr/Elasticsearch, tách riêng khỏi hot path.

### Case 3 — WhatsApp (E2EE)

- **2B+ users**, Signal Protocol là lõi. **Forward secrecy**: Double Ratchet đổi key mỗi message.
- **Key transparency**: server giữ audit log public key — client verify "key tôi thấy cho user X có bị thay không?" (chống man-in-the-middle âm thầm).
- **Multi-device sync**: mỗi device có key pair riêng; **sender key distribution** — 1 key cho group, distribute qua pairwise channel tới từng member/device. Trade-off: sender key = efficiency (1 encrypt cho 10K members) nhưng compromise key = compromise group cho tới khi rotate.

### Case 4 — Zalo (bối cảnh Việt Nam)

- 70M+ users, delivery < 100ms. **Custom binary protocol trên TCP** (không WebSocket thuần) — tiết kiệm bandwidth với binary serialization, control được framing chặt hơn. Multi-region deployment với cross-region replication. **Bài học**: WebSocket là *default đúng* cho hầu hết team; custom protocol chỉ đáng khi scale của bạn vượt qua overhead protocol (cần team protocol-level expertise — chi phí tổ chức, không chỉ chi phí kỹ thuật).

**Tổng kết từ 4 case:** cùng bài toán, 4 lựa chọn stack khác nhau — và *đều đúng* với context của nó. Đây chính là vật liệu cho bài 44 (ADRs).

---

## PART 8 – Failure Scenarios

### Failure 1 — Thundering herd sau server restart

- **Scenario**: rolling restart 10 server → 500K clients mất kết nối → reconnect *cùng lúc* → CPU 100% xử lý handshake → timeout → nhiều reconnect hơn → cascade.
- **Root cause**: exponential backoff **không jitter** → tất cả client có cùng delay sequence (1s, 2s, 4s) → đồng bộ hóa (sync) thành spike.
- **Detection**: monitor `reconnection_rate` per gateway, CPU steal, handshake latency.
- **Solution**: **full jitter** `delay = random(0, min(cap, base * 2^attempt))` (PART 3 code đã làm); server-side **connection rate limiting** (token bucket cho handshake mới); graceful drain thay vì kill đột ngột.

### Failure 2 — Message loss khi Kafka partition leader fail

- **Scenario**: broker crash → leader election 5–10s → nếu `acks=1` (leader only) và leader chết trước khi ISR replicate → message đã "ACK cho client" nhưng mất thật.
- **Detection**: monitor `UnderReplicatedPartitions`, `IsrShrinksPerSecond`.
- **Solution**: `acks=all` + `min.insync.replicas=2` (producer chỉ thành công khi ≥2 replica nhận); client retry với idempotency key (producer idempotence `enable.idempotence=true` chống duplicate khi retry).

### Failure 3 — Redis Pub/Sub drop khi subscriber lag

- **Scenario**: fan-out worker chậm (GC, network) → output buffer của Redis connection đầy → **Redis ngắt subscriber và drop message** (Pub/Sub không có backpressure thực sự, nó *drop* thay vì block mãi).
- **Detection**: `client-output-buffer-limit pubsub` warnings, subscriber lag metric, tăng bất thường message rate fail-delivery.
- **Solution**: chuyển sang **Redis Streams** (`XADD` + consumer group, persistent, `XCLAIM` khi consumer chết) hoặc dùng Kafka làm fan-out durable. Đây là lý do Part 5 phân tách **Kafka (durable) + Pub/Sub (fast pipe)**: mất Pub/Sub = mất speed, không mất dữ liệu (Kafka còn đó để replay).

### Failure 4 — Connection leak

- **Scenario**: client mất mạng (mobile airplane mode) không gửi close frame → server không detect → connection count tăng dần → file descriptor + memory → OOM.
- **Detection**: alert khi `connections / active_users` ratio > 3; memory trend theo connection count.
- **Solution**: heartbeat timeout (90s) + server chủ động `ws.terminate()`; periodic **connection GC job**; `maxConnections` per server để fail-fast thay vì OOM cả node.

### Failure 5 — Message ordering violation

- **Scenario**: user gửi msg1, msg2 liên tục. Hai message có thể đi qua **hai connection khác nhau** (reconnect giữa chừng) → route khác → Kafka partition khác (nếu key sai) → đến sai thứ tự. Hoặc client reorder buffer timeout sớm.
- **Detection**: client so sánh `seq` nhận được — nếu `seq[n+1]` đến trước `seq[n]` → log warning, đếm metric `out_of_order_total`.
- **Solution**: server cấp **monotonic sequence per conversation** (atomic `INCR` Redis hoặc Kafka single-partition per conv); client **reorder buffer**: giữ message, chờ 100ms cho seq thiếu, sau đó flush (accept gap + resync).

### Failure 6 — Hot partition (celebrity / channel 1M members)

- **Scenario**: channel 1M members → 1 partition Kafka phải xử lý toàn bộ fan-out → 1 node Cassandra chứa partition đó → CPU/IO nóng một điểm, p99 sky-rocket.
- **Detection**: per-partition CPU, per-partition latency, `convId` xuất hiện nhiều nhất trong slow-query log.
- **Solution**: 
  - **Fan-out on read** cho group lớn: không pre-push vào inbox của 1M người; mỗi client *pull* delta khi mở conv (như Twitter timeline).
  - **Shard fan-out**: chia 1M recipient thành 20 batch × 50K, fan-out workers song song.
  - Tách celebrity conversation sang dedicated cluster (shard-aware routing).

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — Transport protocol

| Solution | Advantages | Disadvantages | Complexity | Performance | When to use |
|---|---|---|---|---|---|
| **WebSocket** | Full-duplex, overhead 2 byte, 1 connection mọi channel, support rộng | Cần sticky session, stateful → scale phức tạp hơn | Medium | Excellent | Chat, gaming, collaboration |
| **SSE** | Đơn giản, HTTP-native, auto-reconnect built-in | Server→client only, limit 6 conn (HTTP/1.1), proxy buffering dễ hỏng | Low | Good | Live feed, notification, stock ticker |
| **Long Polling** | Chạy mọi nơi, không cần hạ tầng đặc biệt | Overhead 800 byte/req, idle gap latency, 6-conn limit | Low | Poor | Legacy/fallback cho firewall chặn WS |
| **gRPC streaming** | Type-safe (protobuf), multiplexing nhiều stream/conn, compression tốt | Browser cần grpc-web proxy, HTTP/2 required | High | Excellent | Internal service-to-service, mobile |

### Bảng 2 — Message broker

| Solution | Advantages | Disadvantages | Complexity | Performance | When to use |
|---|---|---|---|---|---|
| **Redis Pub/Sub** | Ultra-low latency (<1ms), đơn giản 5 dòng code | **Không persist** — không subscriber = drop, lag = drop | Low | Excellent | Presence/typing (ephemeral), small scale |
| **Redis Streams** | Persistent, consumer group, XCLAIM | Single node bottleneck, memory-bound | Medium | Excellent | Medium scale, ordered queue nhẹ |
| **Kafka** | Durable, partitioned, replay, ecosystem (Connect, Schema Registry) | Operational cost nặng, latency 5–20ms | High | Good | Large scale, audit log, source of truth |
| **NATS** | Lightweight, JetStream durable, edge-friendly | Ecosystem nhỏ hơn Kafka | Medium | Excellent | Edge/IoT, medium scale, multi-arch |

### Bảng 3 — Storage

| Solution | Advantages | Disadvantages | Complexity | Performance | When to use |
|---|---|---|---|---|---|
| **PostgreSQL** | ACID, rich query, JSON, JOIN | Vertical limit, connection cost, write-heavy conv lớn = bloat | Low | Good (OLTP) | Small-medium, relational queries |
| **Cassandra** | Horizontal scale, write-optimized, time-series tự nhiên | Không JOIN, query model cứng (phải biết query trước) | High | Excellent (write) | Large scale, access pattern rõ |
| **ScyllaDB** | Cassandra-compatible + C++ (no JVM GC), latency dự đoán | Community nhỏ hơn | High | Excellent | Very large scale, p99 chặt |
| **DynamoDB** | Serverless, auto-scale, ops nhẹ | Đắt ở scale lớn, query hạn chế | Medium | Good | AWS-native, load biến thiên |

### Bảng 4 — Fan-out strategy

| Solution | Advantages | Disadvantages | Complexity | Performance | When to use |
|---|---|---|---|---|---|
| **Push (fan-out on write)** | Read latency thấp nhất (inbox đã sẵn) | Write amplification ×N, storage ×N | Low | Excellent (read) | Group nhỏ (<1K), 1-1 chat |
| **Pull (fan-out on read)** | Không write amplification, celebrity-friendly | Read latency cao (compute khi mở), phức tạp hơn | Medium | Good | Group lớn, celebrity, feed |
| **Hybrid** | Best of both | Logic phức tạp, edge case nhiều | High | Excellent | Production systems thật: push ≤1K, pull >1K |

**Nguyên tắc chọn (rule of thumb):** 1-1 & group <1K → push. Group 1K–100K → hybrid (push online, pull cho offline/history). >100K (channel, celebrity) → pull. Pareto: 1% user nhận 50% message → *không* pre-compute cho 99% user không đọc.

---

## PART 10 – Hands-on Labs

### Lab 1 — Build a minimal production-adjacent WebSocket chat server

**Problem statement:** Xây chat server hỗ trợ 10K concurrent connections, broadcast, typing indicator, read receipt, reconnect sync.

**Requirements:** Node.js + `ws`; Redis Pub/Sub cho multi-instance; heartbeat; message persistence (Redis list).

**Starter code** (mở đầu `lab1-server.ts`):

```ts
import { WebSocketServer, WebSocket } from "ws";
import Redis from "ioredis";

const wss = new WebSocketServer({ port: 8080 });
const pub = new Redis();
const sub = new Redis();
const conns = new Map<string, Set<WebSocket>>(); // userId -> sockets

// TODO(1): đăng ký connection vào conns theo userId (parse auth token)
// TODO(2): khi nhận message → pub.publish("chat", payload)
// TODO(3): sub.on("message") → send tới local sockets của recipient
// TODO(4): typing indicator với TTL 3s (không persist)
// TODO(5): read receipt → HSET delivered:{msgId} {userId:ts}
```

**Tasks:**
1. Implement connection registry (in-memory Map + Redis hash để cross-instance).
2. Broadcast với fan-out qua Redis Pub/Sub.
3. Typing indicator: ephemeral message, server tự xóa sau 3s (set timeout khi nhận `typing:start`).
4. Read receipt: update state `sent→delivered→read`.
5. Reconnection + message sync: client gửi `last_seen_seq`, server trả delta.

**Test cases:**
- 2 browser tab chat real-time, typing indicator hiện/ở.
- Gửi 1000 msg/sec trong 60s → verify 100% delivered (so sánh count).
- Kill server → client reconnect < 5s, không mất message (outbox/Redis).

**Acceptance criteria:** p99 latency < 100ms (k6); 0 message loss trong 10 phút; reconnect < 5s; 10K connections giữ được trên 1 node (kiểm tra bằng `ss -s` / `lsof`).

**Extension:** message encryption (AES-GCM per conv), rate limiting (sliding window Redis), moderation filter (keyword blocklist).

### Lab 2 — Design message storage & query system

**Problem:** 10 tỷ messages; query "search messages containing X in conversation Y" < 100ms.

**Requirements:** Cassandra schema, Elasticsearch index, sync pipeline.

**Starter CQL:**

```sql
-- TODO: chọn partition key + clustering key, giải thích tại sao
CREATE TABLE messages_by_conversation (
  -- ??? uuid,
  -- ??? timeuuid,
  sender_id uuid,
  body text,
  created_at timestamp,
  PRIMARY KEY (???, ???)
);
```

**Tasks:**
1. Thiết kế Cassandra table (partition key = `conversation_id`, clustering = `message_id DESC`).
2. Sync pipeline: Cassandra CDC → Kafka → Elasticsearch indexer.
3. Search query với pagination (`search_after` trong ES, không dùng from+size lớn).
4. TTL policy: hot 7d (Redis) / warm 1y (Cassandra) / cold (S3), cron migration.
5. Deletion: soft delete flag → hard delete sau 30 ngày (GDPR).

**Test cases:** search có typo (fuzzy match, `fuzziness: AUTO`); search theo time range; concurrent write 10K/sec không deadlock; pagination qua 10K kết quả ổn định.

**Acceptance criteria:** search p99 < 100ms; write throughput > 10K msg/sec; không query toàn table (kiểm tra bằng `EXPLAIN`).

**Extension:** encryption at rest + crypto-shredding cho GDPR (xóa key = xóa dữ liệu không cần scan).

### Lab 3 — Presence system với distributed heartbeat

**Problem:** 500K users, detect online/offline < 5s, handle server crash.

**Starter:**

```ts
// TODO(1): heartbeat collector — ZADD presence {userId} {Date.now()}
// TODO(2): detector — mỗi 5s: ZRANGEBYSCORE presence -inf (Date.now()-90_000)
// TODO(3): publisher — PUBLISH presence:events {userId, status:"offline"}
// TODO(4): crash handling — connection close event → publish offline ngay
// TODO(5): last seen — SET lastseen:{userId} EX 86400
```

**Tasks:** Implement đủ 5 TODO; gộp heartbeat refresh theo batch (mỗi gateway refresh 1 lần/5s thay vì mỗi 30s/user).

**Test cases:** simulate 10K heartbeat/sec (`redis-benchmark` hoặc script); kill 1 gateway → connections của nó được detect offline trong 5s; clock skew giữa servers không gây false offline (dùng server clock, không client).

**Acceptance criteria:** presence accuracy > 99% (so với ground truth); detection latency < 5s; false-offline rate < 0.1%.

**Extension:** typing indicator dùng cùng Pub/Sub; "last active" aggregation (hourly rollup).

---

## PART 11 – Staff Engineer Perspective

**Senior Engineer** cần vững: implement WebSocket server với connection lifecycle đúng (heartbeat, close code, drain); viết Cassandra schema và tối ưu query theo access pattern; debug message loss bằng cách trace qua Kafka offset + ACK log; set up monitoring (connection count, fan-out latency, ISR shrink).

**Staff Engineer** cần sâu hơn — *quyết định* thay vì chỉ *implement*:

- **Multi-region**: active-active với conflict resolution. Message là LWW (last-write-wins) không ổn (mất message); thường dùng per-region routing (user pinned theo region) + async replication cho search/analytics.
- **Push vs pull theo phân bố người dùng**: phân tích Pareto trước — 1% user nhận 50% message → pre-compute push cho 99% còn lại là lãng phí. Quyết định fan-out strategy từ *data*, không từ intuition.
- **Graceful degradation**: Kafka down → fallback sang Redis Pub/Sub (at-most-once, mất durability nhưng chat *vẫn sống*). Đây là design **degradation ladder**, không phải binary up/down.
- **Capacity planning**: 1M connections → ~10 gateway node (100K/node, đã tune ulimit + GC), ~3 Redis cluster node (presence+registry), Kafka ~6 broker với 12 partition/conv-topic. Viết spreadsheet này ra — đó là deliverable của Staff.
- **Cost optimization**: storage tiering (Part 5.5) giảm 80% cost; compression (per-message deflate) giảm bandwidth nhưng tăng CPU — measure trước khi bật.
- **Cross-team impact**: chat là *hub* — ảnh hưởng Notification team (FCM quota), Content Moderation (async pipeline contract), User Service (presence data ai được đọc). Đặt **SLA contract** giữa các team, không phải Slack message ngỏ ý.

**Principal Engineer** quan tâm chiến lược:

- **Build vs buy**: Stream (GetStream), Ably, Pusher — trade-off: buy = ship nhanh 3 tháng, nhưng vendor lock-in, cost theo MAU, và *không control được failure mode* của core product. Với messaging *là* product → build. Với chat *tính năng* → buy hợp lý.
- **Protocol strategy**: custom binary (Zalo) vs WebSocket (Discord) vs gRPC internal. Mỗi lựa chọn là cam kết tổ chức (team ops protocol, debug tooling, hiring).
- **Compliance**: GDPR right-to-deletion trên dữ liệu đã fan-out (client cache?), data residency EU (region pinning), audit log E2EE key.
- **Long-term evolution**: voice/video (WebRTC — khác hoàn toàn data plane), AI moderation, E2EE migration cho feature đã encrypt (khó: phải migrate mọi device state).
- **Team topology**: inverse Conway — nếu muốn hệ thống theo Gateway/Chat/Storage, cần 3 team ownership rõ; monolith chat với 1 team 5 người *đúng* ở giai đoạn đầu.
- **Technical debt**: connection layer khó refactor nhất (stateful, live traffic) → tách abstraction sớm (`Connection` interface) trước khi viết 100 feature lên nó.

### Case Study: Quyết định đa-team — Fan-out & chat infra cho Channels tại Lumina

**Scenario:** Lumina — super-app (fintech + social), 8M MAU, 1.2M DAU, 90 kỹ sư, 8 team. Chat 1-1/group đang chạy ổn trên monolith (Node.js + Redis Pub/Sub + Cassandra, 10 gateway node). Product muốn launch tính năng **"Official Channels"** — broadcast tin nhắn cho channel tới 1M members (kiểu Zalo OA) — đúng dịp **Flash Sale 15/10** (còn 10 tuần). Hôm nay 5 team cùng mang lên bàn 5 câu hỏi *trông* khác nhau nhưng thực chất là **một quyết định bị gộp**: *"Làm sao fan-out message cho channel 1M members mà không sập hệ thống, không vượt budget, ship kịp Flash Sale?"* — thuộc về Principal vì nó ràng buộc ít nhất 5 team với metric, budget và risk tolerance khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Chat Core** | 8 eng | Push fan-out pre-compute, p99 < 2s cho channel 1M | "Push mới đúng — pull = user chờ load" |
| **Mobile App** | 12 eng | Battery, data usage, offline sync | "Push 1M fan-out = app nóng pin, user uninstall" |
| **Platform / Infra** | 6 eng | Kafka chưa đủ partition (12/conv-topic), ops burden | "Đừng self-host thêm gì — dùng managed" |
| **Notification** | 4 eng | FCM quota riêng cho chat đang bị đẩy vượt | "Chat đẩy FCM vượt quota → notification khác bị miss" |
| **Data / Search** | 5 eng | Index message cho search, retention 90 ngày | "Cần event stream bất biến, không drop" |
| **Security / Compliance** | 3 eng | Payment chat trong channel → E2EE, GDPR EU | "EU phải region-pin, audit log mọi broadcast" |
| **Finance** | — | Budget channel = $0 license mới; cost/MAU ceiling $0.008 | "Không approve SaaS recurring chưa có ROI" |

**Xung đột ưu tiên (5 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Push vs Pull | Chat Core: pre-compute inbox cho 1M members | Mobile: pull cursor, không push 1M | Khác metric — Chat đo latency deliver, Mobile đo battery |
| Build vs Buy | Chat Core: build trên gateway hiện có | Mobile/Platform: mua Ably/Stream Channels, ship 3 tuần | Ai trả ops cost khi buy (Platform) vs ai maintain khi build (Chat Core) |
| Self-host vs managed | Platform: Confluent Cloud cho pipeline mới | Finance: license $0, self-host | Khác cost center — Platform trả opex, Finance chỉ thấy license |
| Quota FCM | Notification: tách quota riêng | Chat Core: dùng chung push pipeline | Chưa ai define ownership của FCM quota |
| Compliance scope | Security: E2EE + region-pin toàn bộ channel | Product: chỉ payment chat cần E2EE, ship nhanh | Compliance cost distribute không đều — Security chịu risk, Product hưởng velocity |

**Cách resolve — Principal dùng Decision Framework 6 bước:**

1. **Classify:** one-way door (fan-out data flow hard to reverse khi đã có traffic) + multi-team (≥5) → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"push hay pull?"* thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Fan-out strategy cho channel >100K members** — reversible trong 1 quarter (đổi được data flow).
   - (b) **Kafka: managed hay self-host cho pipeline mới** — quyết định tài chính, cần TCO.
   - (c) **Scope E2EE + region-pin** — compliance, one-way door, làm sớm rẻ hơn làm muộn.

   Một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.

3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Mobile bị đụng battery, Notification bị đụng quota) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): UX (p99 + battery) 25% · TCO 3 năm 25% · Ops burden 15% · Reliability/ordering 15% · Compliance 10% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Fan-out: **hybrid** — push cho channel <10K members, **pull cursor + server-side on-demand fan-out** cho channel ≥100K (Pareto: 1% channel chiếm 50% message — pre-compute cho 99% còn lại là lãng phí).
   - Kafka: **Confluent Cloud** cho pipeline Channels mới; pipeline chat 1-1 cũ **giữ nguyên, không migrate** (giảm rủi ro Flash Sale).
   - FCM: tách quota riêng cho Chat, Notification giữ quota cũ — có ADR ghi rõ ownership.
   - Compliance: E2EE chỉ cho payment chat (scope hẹp có chủ đích), region-pin EU users ngay từ đầu.
   - Revisit: sau Flash Sale + 6 tháng. **Kill criteria:** p99 > 5s HOẶC battery delta > 5%/ngày HOẶC cost/MAU > $0.008 → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Build push self-host | B: Buy Ably Channels | C: Hybrid + Confluent (chọn) |
|---|---|---|---|---|
| UX (p99 + battery) | 25% | 3/5 | 5/5 | 4/5 |
| TCO 3 năm | 25% | 3/5 | 4/5 | 4/5 |
| Ops burden | 15% | 2/5 | 5/5 | 4/5 |
| Reliability / ordering | 15% | 4/5 | 4/5 | 5/5 |
| Compliance | 10% | 3/5 | 2/5 | 5/5 |
| Exit cost | 10% | 5/5 | 2/5 | 4/5 |
| **Weighted total** | **100%** | **3.20** | **4.00** | **4.25** |

```mermaid
flowchart TD
    A["5 team cùng hỏi<br/>1 quyết định bị gộp"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Reframe → 3 quyết định<br/>con có reversibility khác nhau"]
    C --> D["Consultation:<br/>affected + team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity + CoD"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau Flash Sale):**

- Channels launch đúng 15/10; **0 incident** trong Flash Sale (quý trước monolith đã 2 incident fan-out timeout).
- p99 deliver channel 1M: **1.4s** (target <2s) với hybrid pull; push-only dự kiến 3.2s (load test mô phỏng).
- Battery delta mobile: **+2.1%/ngày** (hybrid) vs +8.7%/ngày (pure push, đo trên 500 device lab).
- Chi phí thực tế: Confluent $2.1K/tháng, không license mới — **cost/MAU $0.0031** (ceiling $0.008).
- FCM quota incident: **0** (trước: 4 lần/năm).
- Decision cycle time: idea → ADR Accepted = **19 ngày** (trước đó quyết định cross-team trung bình 47 ngày).
- Re-litigation: **0** quyết định bị mở lại trong 6 tháng (trước: 8 lần/năm).

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra.
- Principal không quyết thay team; Principal **tạo quy trình để team tự resolve trên bằng chứng chung** (criteria + số liệu), không phải bằng quyền lực.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".

### Phân tích định lượng: TCO · Cost of Delay · Org Metrics

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case Lumina làm ví dụ. Mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — Cost of Delay (CoD):** Channels dự kiến contribute 4% GMV trong Flash Sale; Flash Sale GMV = $52M/3 ngày, margin 12% → **miss toàn bộ window = mất ≈ $250K contribution margin**. CoD ≈ $250K/tuần. Framework cắt decision cycle 47 → 19 ngày (−28 ngày) = giữ nguyên window launch; đầu tư framework (6 team × 1 ngày workshop + 2 tuần review ≈ $18K fully-loaded) chỉ cần >7% confidence là thắng.

**Bước 2 — TCO 3 năm cho 3 phương án** (giả định: eng-month $15K, SRE fully-loaded $165K/năm, Confluent $2.1K/tháng từ load test, Ably $0.0004/MAU, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Build push self-host | B: Buy Ably Channels | C: Hybrid + Confluent (chọn) |
|---|---|---|---|
| Infra / license | $86,400 ($2.4K/tháng) | $115,200 (Ably 8M MAU) | $75,600 (Confluent $2.1K/tháng) |
| Nhân sự vận hành | $495,000 (1.0 FTE) | $49,000 (0.1 FTE) | $165,000 (0.33 FTE) |
| Engineering build | $180,000 (12 eng-months) | $60,000 (4 eng-months integration) | $105,000 (7 eng-months: hybrid + Confluent) |
| Chi phí ẩn *(ước lượng, confidence thấp)* | $150,000 (hot-partition incident risk) | $90,000 (exit + pricing change risk) | $35,000 (revisit engineering) |
| **TCO 3 năm** | **$911,400** | **$314,200** | **$380,600** |

**Bước 3 — Sensitivity analysis** — quyết định chỉ vững nếu thắng (hoặc thua có lý do được ghi nhận) dưới sai lệch hợp lý:

| Kịch bản sai lệch | A: Build | B: Buy | C: Hybrid | Winner |
|---|---|---|---|---|
| Base case (8M MAU) | $911,400 | $314,200 | $380,600 | B (TCO) — nhưng C thắng weighted score |
| MAU → 20M | $911,400 | $487,000 | $380,600 | **C** |
| Ably price +40% | $911,400 | $360,280 | $380,600 | B (gần hòa — cờ vàng) |
| Self-host cần 1.5 FTE | $1,158,900 | $314,200 | $380,600 | B |
| EU region-pin bắt buộc + E2EE custom trên vendor | $911,400 | $434,200 (+$120K custom) | $380,600 | **C** |

**Break-even point:** C thắng B khi MAU > **≈ 12.6M** HOẶC chi phí custom E2EE vendor > **$66K**. Kết luận đưa vào ADR: *"C không phải TCO thấp nhất ở base case, nhưng robust trước growth và compliance — đúng loại rủi ro của super-app fintech. Revisit date sẽ bắt sai lệch."*

> **Org metrics — measure quyết định như một system:** Principal không chỉ measure infrastructure, mà measure **chính process ra quyết định**. Sau 6 tháng tại Lumina: decision cycle **47 → 19 ngày**; re-litigation **8 → 0 lần/năm**; cross-team SLA violation **12 → 3/năm**; onboarding → first meaningful PR **18 → 11 ngày**; % decisions có revisit date **~10% → 100%** (áp dụng cho quyết định mới). Không measure thì không improve — và không có số thì không defend được việc đầu tư vào RFC/ADR practice.

### Templates: Design doc · RFC checklist · Decision framework cho real-time chat

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay, đã chỉnh cho context chat/real-time.

**Template A — Design doc 1 trang cho quyết định chat infra** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```
DESIGN DOC — Real-time Chat Decision (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   cost of delay = $X/tuần hoặc Y% GMV.
2. GOALS           3–5 bullet đo được (p99, battery,
                   cost/MAU, quota headroom).
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep. VD: "KHÔNG migrate
                   pipeline chat 1-1 cũ trong project này".
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm
                   + reversibility.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không PR hóa quyết định.
6. METRICS         2–3 số theo dõi sau khi ship
                   (p99 deliver, cost/MAU, battery delta).
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược quyết định).
7. REFERENCES      Link ADR, RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist cho multi-team real-time infrastructure** (tick hết mới gửi review):

```
RFC CHECKLIST — trước khi gửi review
□ Problem statement có cost of delay định lượng
  (mỗi tuần trì hoãn = mất bao nhiêu)
□ ≥ 3 options THẬT sự khác nhau — không phải
  1 real option + 2 strawman
□ Mỗi option có: TCO 3 năm + reversibility + exit cost
□ Stakeholder map: affected / consulted / informed —
  đã identify đủ chưa?
□ Đã review với ít nhất 1 team sẽ MẤT lợi ích
  (anti-chamberlain: không chỉ hỏi fan club)
□ Capacity plan bằng CON SỐ: connections, fan-out rate,
  Kafka partition, FCM quota, ulimit/GC — không adjective
□ SLA contract cross-team: ai serve latency p99,
  ai owns quota, ai on-call khi degrade
□ Compliance/security review nếu có PII / payment / EU data
□ Migration plan + ROLLBACK plan (one-way door bắt buộc)
□ Success metrics + revisit date + kill criteria
□ Review window: 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Decision framework cho real-time system** (classification + consultation + scoring):

```
DECISION FRAMEWORK — Real-time / Chat
────────────────────────────────────────────────────────
Bước 1 — CLASSIFY (ma trận 2×2):
              │ 1 team           │ nhiều team
  ────────────┼──────────────────┼───────────────────
  two-way     │ ADR nửa trang    │ ADR đầy đủ
              │ Tech Lead        │ Staff, 3–5 ngày
  one-way     │ Design doc       │ Design doc + RFC
              │ 1 trang + ADR    │ + TCO/sensitivity + ADR
              │ Staff, 1 tuần    │ Principal, 2–3 tuần
  Ví dụ chat: fan-out strategy = two-way (đổi data flow
  trong 1 quarter); protocol/E2EE/region/buy-vs-build
  = one-way door.

Bước 2 — CONSULTATION MATRIX:
  AGREE     = quyết định không hiệu lực nếu thiếu
  CONSULT   = bắt buộc gặp, ghi response vào RFC
  INFORM    = post-update, không block
  ★ Luôn CONSULT team sẽ MẤT lợi ích
    (Mobile đụng battery, Notification đụng quota…).

Bước 3 — WEIGHTED SCORING (agree trọng số TRƯỚC):
  UX/p99 + battery · TCO 3 năm · Ops · Reliability ·
  Compliance · Exit cost → chấm → TCO → sensitivity.

Bước 4 — REVISIT: metrics + revisit date + kill criteria.
  Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Áp dụng: two-way + 1 team → nhảy từ bước 1 sang ADR
         nửa trang, Tech Lead approve.
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định (ví dụ chat) | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team (đổi buffer size, retry policy, heartbeat interval) | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team (đổi ngưỡng push/pull fan-out) | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team (chọn DB cho presence, chọn compression) | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team (protocol, E2EE scope, region, buy vs build, Kafka managed) | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

**Nguyên tắc:** Senior tối ưu *code của mình*; Staff tối ưu *quyết định ảnh hưởng nhiều team*; Principal tối ưu *quyết định định hình tổ chức và product 2–3 năm tới* — và làm điều đó bằng *artifact + số liệu* (design doc, RFC, TCO, revisit date), không phải bằng quyền lực hay bullet checklist.

---

## PART 12 – Knowledge Assessment

*(Không có đáp án — tự làm trước khi check với peer/mentor.)*

### A. Câu hỏi hiểu biết (5)

1. WebSocket frame format gồm những field nào? Masking key dùng để làm gì, và tại sao chỉ client→server mới mask?
2. So sánh at-least-once và exactly-once delivery. Trong chat, bạn chọn cái nào cho message text, cái nào cho payment message? Vì sao?
3. Tại sao Cassandra phù hợp cho message storage hơn PostgreSQL? Trả lời từ góc độ *access pattern* và *write amplification*.
4. Presence system dùng heartbeat 30s. Server nên timeout sau bao lâu, tại sao là 3× chứ không phải 1.5×?
5. Push fan-out và Pull fan-out khác nhau thế nào? Khi nào dùng hybrid? Đưa ra một con số ngưỡng cụ thể và biện minh.

### B. Phân tích tình huống (3)

1. Hệ thống 1M users, 10% power user gửi 90% message. Bạn thiết kế partition strategy thế nào để tránh hot partition? Phân tích scenario nếu celebrity gửi 100 msg/giây vào 1 channel 1M members.
2. Server crash 10 giây, 50K connections reconnect cùng lúc, CPU 100%, nhiều timeout. Phân tích root cause chain (từ retry policy → spike → timeout → retry storm) và đề xuất giải pháp ở cả client lẫn server.
3. User A gửi message cho B. B nhận được nhưng A không thấy "delivered" receipt. Liệt kê tối thiểu 4 nguyên nhân có thể (phân tầng: network → gateway → fan-out → ACK path) và cách debug từng cái.

### C. Thiết kế hệ thống (2)

1. Thiết kế hệ thống chat enterprise (Slack-like): workspace, channel, thread, file sharing, search. Vẽ architecture, chọn tech stack với rationale, estimate capacity cho 50K MAU / 500 concurrent.
2. Thiết kế live streaming chat (Twitch-like): 1M viewers cùng lúc, 10K messages/sec. Xử lý fan-out như thế nào (pull model?), moderation đồng bộ hay bất đồng bộ, emote rendering ở client hay server?

### D. Bài tổng hợp (1)

Bạn được giao thiết kế hệ thống chat cho super app (Zalo-like): chat 1-1, group, channel 1M members, voice/video call, file sharing, payment. Viết design doc gồm: architecture diagram, data model, API design (REST + WS events), capacity planning (server/Redis/Kafka estimate), deployment strategy (multi-region), và migration plan từ monolith hiện có (strangler pattern). Đính kèm ít nhất 3 ADR — *đây là cầu nối sang lesson 44*.

---

## PART 13 – Flashcards

| # | Q | A |
|---|---|---|
| 1 | WebSocket khác HTTP ở điểm nào? | Full-duplex, persistent connection, frame overhead 2 byte (vs ~800 byte HTTP header), không còn mô hình request-response — sau handshake 101, data là binary frame. |
| 2 | Tại sao cần sticky session cho WebSocket? | Connection state nằm trên 1 server cụ thể; nếu request route sang server khác thì không tìm thấy socket. Sticky (consistent hashing theo userId) đảm bảo mọi traffic của user về đúng server đang giữ connection. |
| 3 | Redis Pub/Sub có persistent không? | Không. Không có subscriber = message drop; subscriber lag vượt output buffer limit = bị ngắt + drop. Dùng Redis Streams hoặc Kafka cho durable message. |
| 4 | At-least-once gây ra vấn đề gì? | Duplicate message. Giải quyết bằng idempotency key (client sinh UUIDv7, server dedup qua SETNX/dedup table), hoặc producer idempotence của Kafka. |
| 5 | Cassandra partition key cho message storage nên là gì? | `conversation_id` — mọi query theo conversation nằm trên cùng partition. Cluster by `message_id/timeuuid DESC` để lấy recent messages nhanh. Cẩn thận hot partition với conv lớn (xem Failure 6). |
| 6 | Thundering herd problem là gì? | Nhiều client reconnect cùng lúc sau sự kiện (restart, deploy) → spike CPU/handshake → timeout → retry nhiều hơn → cascade. Giải pháp: jittered exponential backoff (client), connection rate limiting (server), graceful drain. |
| 7 | Push vs Pull fan-out? | Push: ghi message vào inbox mọi recipient khi gửi (read nhanh, write ×N, tốn storage). Pull: compute inbox khi đọc (write O(1), read đắt hơn). Hybrid: push cho group <1K, pull cho group lớn/celebrity. |
| 8 | Signal Protocol dùng gì cho forward secrecy? | Double Ratchet: mỗi message derive key mới từ chain key. Key bị compromise → chỉ decrypt được message đó, không decrypt được lịch sử (forward secrecy) hay tương lai (future secrecy qua DH ratchet). |
| 9 | Làm sao biết user offline với 500K concurrent users? | Heartbeat: client ping 30s, server mark offline sau 90s không nhận (3×). Redis sorted set score = last heartbeat; detector quét `ZRANGEBYSCORE -inf (now-90s)` mỗi 5s. Connection close event = fast path, heartbeat = backstop. |
| 10 | Khi nào dùng gRPC streaming thay vì WebSocket? | Internal service-to-service (protobuf type-safety, multiplexing nhiều stream/1 conn), mobile (HTTP/2 + binary tiết kiệm battery/bandwidth). Browser cần grpc-web — nếu target chính là browser → WebSocket. |

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **WebSocket protocol**: HTTP Upgrade handshake → full-duplex binary frame; overhead 2 byte; masking chống cache poisoning; ping/pong control frames cho keep-alive.
- **Transport comparison**: WebSocket (chat/gaming) vs SSE (server-push feed) vs Long Polling (fallback) vs gRPC streaming (internal/mobile) — chọn theo *direction của data* và *environment*.
- **Message delivery**: at-least-once + idempotency key là default cho chat; ordering per conversation bằng Kafka partition key + monotonic seq; exactly-once chỉ cho financial side-effect.
- **Fan-out**: push/pull/hybrid — quyết định từ phân bố user (Pareto), không phải từ sự tiện lợi của code.
- **Storage tiering**: Redis (7 ngày) → Cassandra (1 năm) → S3 (lạnh) + Elasticsearch cho search; design theo *tuổi thọ và access pattern*.
- **Presence**: heartbeat 30s / timeout 90s / last-will / batch refresh — 500K users ≈ 16.7K heartbeat/sec (hoặc ~0 nếu server-batch).
- **Scale**: connection affinity, consistent hashing, graceful drain, capacity plan cụ thể.
- **Security**: TLS 1.3, E2EE Signal Protocol (X3DH + Double Ratchet), rate limit, async moderation.

### Key takeaways

1. **Real-time đảo ngược 3 giả định**: stateful connection (thay vì stateless), bidirectional stream (thay vì request-response), failure detection là first-class (thay vì TCP tự lo). Mọi design decision hệ quả từ đây.
2. **Không có free lunch**: latency ↔ reliability ↔ cost. Kafka cho durability = +10ms; exactly-once = +20–50% latency; push fan-out = read nhanh nhưng write ×N.
3. **Scale không chỉ là thêm server**: phải redesign data flow (fan-out strategy), partition strategy (hot partition), failure handling (thundering herd, degradation ladder).
4. **Graceful degradation**: component fail → system chạy degraded (Pub/Sub mất → Kafka còn đó để replay), không phải toàn bộ sập.
5. **Vai trò Staff/Principal**: không chỉ implement — mà *decide* (build vs buy), *trade-off* (protocol), *capacity plan* (spreadsheet trước khi viết code), *coordinate* (SLA cross-team).

### Checklist tự đánh giá

- [ ] Giải thích được WebSocket protocol internals (handshake 101, frame format, tại sao mask, control frames).
- [ ] So sánh WebSocket / SSE / Long Polling / gRPC streaming với trade-off cụ thể (direction, overhead, limit, hạ tầng).
- [ ] Thiết kế được architecture cho 1M concurrent connections (gateway, broker, fan-out, services) kèm capacity estimate.
- [ ] Implement được WebSocket server với reconnection (jittered backoff), heartbeat, offline message queue — chạy được 3 ví dụ PART 3.
- [ ] Thiết kế được Cassandra schema cho message storage và giải thích tại sao partition key = conversation_id.
- [ ] Giải thích được push vs pull vs hybrid fan-out, nêu được ngưỡng và biện minh.
- [ ] Thiết kế được presence system (heartbeat, last-will, crash cleanup) với accuracy > 99%.
- [ ] Phân tích được thundering herd: cơ chế sinh ra + giải pháp ở cả client (full jitter) lẫn server (rate limit, drain).
- [ ] Thiết kế được notification path cho online (WS) vs offline (FCM + queue) và sync protocol delta.
- [ ] Giải thích được Signal Protocol basics: X3DH, Double Ratchet, forward secrecy, multi-device sender key.
- [ ] Capacity planning được cho 500K DAU: số server, Redis node, Kafka partition (viết ra con số + giả định).
- [ ] Viết được design doc chat system với ≥3 ADR — và defend được từng quyết định trước peer.
- [ ] Hoàn thành 3 lab với acceptance criteria (p99 < 100ms, 0 loss 10 phút, reconnect < 5s, presence < 5s).
- [ ] Trả lời được ≥80% câu assessment (PART 12).

**Bài kế tiếp:** Lesson 44 — Technical Decision Making and ADRs. Bạn sẽ viết ADR cho chính các quyết định đã gặp ở bài này: "ADR: Dùng WebSocket thay vì SSE cho chat bidirectional", "ADR: Kafka + Redis Pub/Sub thay vì chỉ Redis Pub/Sub", "ADR: Push fan-out cho group <1K, pull cho channel lớn".

---

**Nguồn tham khảo (nguyên bản):**
- RFC 6455 — The WebSocket Protocol (ietf.org)
- Signal Protocol specification (signal.org/docs)
- Apache Kafka documentation — producer configs (`acks`, `min.insync.replicas`, idempotence)
- Discord Engineering Blog — reconnect/thundering herd & ScyllaDB adoption
- Cassandra Documentation — Data Modeling (partition key & clustering key)
- Redis documentation — Pub/Sub vs Streams, `ZRANGEBYSCORE` presence pattern
