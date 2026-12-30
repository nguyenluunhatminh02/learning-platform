# Answer Key — Lesson 43: System Design — Real-time Chat System

> Nguồn: `lessons/stage-06/lesson_43.html`. Tài liệu này dành cho giảng viên/peer-review — KHÔNG đưa thẳng cho học viên trước khi họ tự làm PART 12.

---

## 1. PART 12 — Đáp án Knowledge Assessment

### A. Câu hỏi hiểu biết (5)

**A1. WebSocket frame format gồm những field nào? Masking key dùng để làm gì, tại sao chỉ client→server mới mask?**

- **Fields**: `FIN(1 bit) | RSV(3) | Opcode(4)` → `MASK(1) | Payload length(7)` → [Extended length 16 hoặc 64 bit nếu length = 126/127] → [Masking key 4 bytes, chỉ có khi MASK=1] → Payload. Opcode: `0x1` text, `0x2` binary, `0x8` close, `0x9` ping, `0xA` pong. Frame header tối thiểu 2 byte.
- **Masking key**: XOR từng byte payload với 4-byte key ngẫu nhiên — chống **cache poisoning**: proxy HTTP không hiểu WebSocket frame nên có thể lẫn response của client với dữ liệu trung gian; mask khiến payload mang "noise" không đoán được, attacker không control được byte nào.
- **Chỉ client→server mask** (bắt buộc theo RFC 6455): client là bên không tin cậy đi qua shared infrastructure (proxy/cache) — server không cần mask vì client đã chủ động kết nối và tin server mà nó chọn; chi phí mask phía server cho hàng triệu connection là không cần thiết.

**A2. At-least-once vs exactly-once. Chat text chọn cái nào, payment chọn cái nào?**

- **At-least-once**: retry cho tới khi ACK → có thể **duplicate** (retry sau khi ACK mất). Giải quyết bằng idempotency key (UUIDv7 + Redis `SETNX`/dedup table).
- **Exactly-once**: trên lý thuyết = at-least-once + dedup; Kafka có idempotent producer + transactions nhưng chỉ **trong broker** — end-to-end vẫn cần idempotency key ở application. Chi phí **+20–50% latency**.
- **Chat text → at-least-once + idempotency key**: quan trọng là *đúng* (không trùng, không sai), không phải *đúng một lần*; duplicate chat message là lỗi UI chấp nhận được nếu dedup, còn mất message thì không.
- **Payment → exactly-once** (hoặc idempotency chặt chẽ ở mọi side-effect): duplicate charge = tổn thất tiền thật; latency +50% không đáng lo so với rủi ro tài chính.

**A3. Tại sao Cassandra phù hợp hơn PostgreSQL cho message storage? (access pattern + write amplification)**

- **Access pattern**: query mặc định là "lấy N message gần nhất của conversation Y" — Cassandra với `partition key = conversation_id`, `clustering message_id DESC` trả đúng partition trên 1 node, `LIMIT 50` = O(log N + M), không cần index scan toàn cục.
- **Write amplification**: chat là write-heavy (mỗi message 1 insert, group lớn ghi liên tục). Cassandra LSM-tree append-oriented, write-optimized, scale ngang theo partition; PostgreSQL B-tree update-in-place + VACUUM + bloat ở table hot, vertical limit ở ~10B rows, connection cost cao.
- **Đổi lại**: Cassandra không JOIN, phải thiết kế theo query trước — chấp nhận được vì access pattern chat rất ổn định.

**A4. Heartbeat 30s — timeout sau bao lâu, tại sao 3× chứ không phải 1.5×?**

- Timeout = **90s** (3× interval), detector quét mỗi 5s.
- **3×** = cho phép **2 heartbeat liên tiếp bị mất** (packet loss ngẫu nhiên, GC pause, jitter mạng) mà vẫn không mark offline → chống **false-offline**.
- **1.5× = 45s**: chỉ dư1 lần gửi — một heartbeat trễ hoặc lệch clock nhẹ đã gây false offline → user bị đá khỏi conversation, typing/presence nhấp nháy, mất niềm tin vào presence data. False-offline đau hơn trễ offline 45 giây vì nó tạo event sai (user:offline publish sai cho mọi người).

**A5. Push vs Pull fan-out? Khi nào dùng hybrid? Ngưỡng cụ thể + biện minh.**

- **Push (fan-out on write)**: ghi message vào inbox mọi recipient khi gửi — read latency thấp nhất, nhưng write amplification ×N, storage ×N.
- **Pull (fan-out on read)**: compute inbox khi user mở conv — write O(1), read đắt hơn, celebrity-friendly.
- **Ngưỡng**: **1-1 & group < 1K → push; group 1K–100K → hybrid (push cho online, pull cho offline/history); > 100K (channel, celebrity) → pull.**
- **Biện minh**: Pareto — 1% user nhận 50% message; pre-push cho 99% user không đọc là lãng phí write ×N. Group 10K members: push = 10K delivery/message (O(N) write amplification); pull = mỗi client tự delta khi mở — hot partition biến mất.

### B. Phân tích tình huống (3)

**B1. 1M users, 10% power user gửi 90% message — partition strategy tránh hot partition? Phân tích celebrity 100 msg/s vào channel 1M members.**

- **Partition strategy**: Kafka `partitionKey = conversationId` (ordering per conversation) — nhưng celebrity conversation là hot key. Các biện pháp:
  1. **Fan-out on read** cho channel lớn: không pre-push; mỗi client pull delta khi mở conv.
  2. **Shard fan-out**: chia 1M recipient thành 20 batch × 50K, fan-out workers song song.
  3. **Dedicated cluster / shard-aware routing** cho conversation celebrity (tách khỏi cluster chung).
  4. Cassandra: tránh partition quá lớn — xem xét bucket hoặc tách message của conv lớn.
- **Phân tích celebrity 100 msg/s × 1M members**: nếu push = **100M deliveries/giây** (write amplification ×10K) → sập mọi gateway. Với pull: mỗi message chỉ ghi 1 bản (Kafka partition + Cassandra row); cost chuyển sang read khi 1M client mở conv — vẫn đau nhưng phân tán theo thời gian client mở app, và có thể paginate/cache. Hybrid: push cho member online đang mở conv (nhỏ hơn nhiều so với 1M), pull cho phần còn lại.

**B2. Server crash 10s, 50K connections reconnect cùng lúc, CPU 100%, timeout. Root cause chain + giải pháp client & server.**

- **Root cause chain**: backoff không jitter → mọi client cùng sequence delay (1s, 2s, 4s) → đồng bộ reconnect cùng lúc → spike CPU xử lý handshake → request timeout → client coi là fail → retry nhiều hơn → **retry storm** → cascade (Discord 2021).
- **Client**: **full jitter** `delay = random(0, min(cap, base·2^attempt))` (như code PART 3); tăng cap; SDK giảm aggressiveness; exponential backoff có jitter phân tán spike ra toàn bộ interval.
- **Server**: **connection rate limiting** cho handshake mới (token bucket per gateway); **graceful drain** thay vì kill (close frame 1001 → client reconnect có kế hoạch); stagger rolling restart theo batch; monitor `reconnection_rate`, handshake latency, CPU steal.
- **Phân tầng**: jitter giải quyết *đồng bộ hóa* (nguyên nhân gốc), rate limiting giải quyết *hệ quả* (CPU spike), drain giải quyết *trigger* (đừng kill 500K connection cùng lúc).

**B3. B nhận message nhưng A không thấy "delivered" — tối thiểu 4 nguyên nhân (network → gateway → fan-out → ACK path) + cách debug.**

1. **Gateway của B (network/gateway)**: B nhận qua gateway khác nhưng ACK frame bị drop/route sai → check log `ACK {msgId}` tại Gateway 2; trace theo `msgId` trong log gateway.
2. **Fan-out path**: Redis Pub/Sub drop do subscriber lag (Failure 3) — nhưng B vẫn nhận được nên nếu B *đã* nhận thì fan-out OK; trường hợp B nhận từ history/pull thay vì live push → check có phải delta sync không. (Hoặc: message đến B qua push nhưng ACK của B về nhầm instance.)
3. **ACK path — delivered mark fail**: B gửi ACK nhưng `HSET delivered:{msgId}` Redis fail/timeouts → check Redis error log, key `delivered:{msgId}` có tồn tại không.
4. **A subscribe sai / registry sai**: connection registry (`conn:user:A`) trỏ sai server sau reconnect → update delivered về sai gateway, không gửi về gateway của A → check `HGETALL conn:user:A`, TTL có hết hạn chưa.
5. **Race/ghi nhận**: A nhìn UI trước khi ACK round-trip về (UI chưa update, không phải mất) — chờ > p99 rồi mới coi là bug; check client-side state machine `sent→delivered`.
- **Cách debug chung**: trace `msgId` end-to-end (gateway A → Kafka offset → fan-out log → gateway B → ACK → Redis HSET) — đúng kỹ thuật lesson 42/43: log theo correlation id, không đoán.

### C. Thiết kế hệ thống (2)

**C1. Chat enterprise Slack-like (50K MAU / 500 concurrent).**

- **Architecture** (bản chất lesson 43 cấp thấp hơn vì scale nhỏ):
  - LB (consistent hash userId) → **WS Gateway** (stateful) → Chat Service (validate, seq, persist) → **Kafka** (durable log) → Fan-out workers → Redis Pub/Sub → Gateways.
  - Services: Presence, Notification, Storage (PostgreSQL sharding theo `workspace_id` — 500 concurrent không cần Cassandra), Search (Elasticsearch), File (S3 + presigned URL).
- **Tech stack rationale**: 500 concurrent ≈ vài gateway node; PostgreSQL + partition theo workspace (Slack/Vitess pattern nhưng đơn giản hơn); Redis cho presence/registry/hot cache; Kafka optional — có thể thay bằng Redis Streams ở scale này (ADR-worthy).
- **Capacity estimate** (500 concurrent): 1–2 gateway node (10K–50K conn/node), 1 Redis (presence+registry, <1K ops/s), 1 Kafka cluster 3 broker (hoặc Streams), app servers stateless 3 replicas, ES 1 node, S3 cho files. RAM: 500 × 32KB ≈ 16MB connection state — không phải bottleneck.
- **Data model**: `workspace`, `channel(workspace_id, …)`, `message(channel_id, seq, …)`, `thread(parent_id)`, `file(message_id, s3_key)`.
- **API**: REST cho CRUD/history/search; WS events: `message.send`, `message.ack`, `typing.start/stop`, `receipt.read`, `presence.update`.

**C2. Live streaming chat Twitch-like: 1M viewers, 10K msg/s.**

- **Fan-out: pull model** (fan-out on read) — như Twitter timeline: viewer mở/làm mới chat → delta fetch theo `last_seen_seq`. Push chỉ cho viewer đang active + throttle. 1M pre-push = không khả thi; 10K msg/s write vào Kafka/Cassandra là O(1) mỗi message.
- **Moderation: bất đồng bộ** — message → Kafka → moderation service (ML + rules) → flag/delete event → broadcast moderation action. Đồng bộ sẽ thêm latency vào hot path và ML down = chat down (xem PART 5.8). Có thể đồng bộ *nhẹ* (blocklist keyword in-process) cho delay thấp nhất.
- **Emote rendering: client** — server chỉ send token/text (ví dụ `Kappa`); client resolve token → sprite/emote (CDN). Giảm bandwidth 10K msg/s × hàng trăm emote; server không render ảnh. Có thể push emote metadata qua separate lightweight protocol/broadcast channel.
- **Khác biệt so với chat thông thường**: rate limit theo viewer, slow-mode, fan-out on read bắt buộc, hot channel = celebrity partition đã được xử lý ngay từ đầu.

### D. Bài tổng hợp (1) — Design doc super app (Zalo-like)

Outline đáp án (đánh giá theo sự đầy đủ của 6 phần + ≥3 ADR):

1. **Architecture diagram**: Multi-region active-active; LB → Gateway (WS, connection affinity theo userId+region) → Chat/Call/File/Payment services → Kafka → Fan-out → Redis Pub/Sub; Storage: Redis hot / Cassandra-SQL warm / S3 cold; ES search; Presence; Notification (FCM/APNs); Call = WebRTC (data plane riêng, signaling qua WS).
2. **Data model**: user, device (multi-device keys), conversation (1-1/group/channel), member, message (seq per conv), receipt, file, payment transaction — partition theo `conversation_id`/`workspace_id`.
3. **API design**: REST (CRUD, history delta sync `last_seen_ts`, file upload presigned) + WS events (`message.*`, `typing.*`, `receipt.*`, `presence.*`, `call.*`, `payment.*`) với idempotency key.
4. **Capacity planning** (ví dụ, 10M DAU giả định): ~100 gateway node × 100K conn (ulimit+GC tune), 3–6 Redis cluster node, Kafka 6–12 broker, Cassandra cluster theo write throughput, spreadsheet với giả định RAM ~32KB/conn.
5. **Deployment multi-region**: user pinned theo region (routing), async replication cho search/analytics, message LWW không ổn → theo region routing + queue cross-region; failover + degradation ladder (Kafka down → Redis Pub/Sub at-most-once).
6. **Migration từ monolith (strangler pattern)**: facade route cũ → dần tách Gateway trước (stateful, khó nhất nhưng tách abstraction `Connection` interface sớm) → Chat service → Storage; feature flag per domain, dual-write + verify, rollback plan.
7. **≥3 ADR** (cầu nối lesson 44), ví dụ:
   - ADR-001: WebSocket thay vì SSE/Long Polling cho bidirectional chat.
   - ADR-002: Kafka (durable) + Redis Pub/Sub (fast pipe) thay vì chỉ Pub/Sub.
   - ADR-003: Push fan-out < 1K members, pull/hybrid cho channel lớn.
   - (tùy chọn) ADR-004: Cassandra/ScyllaDB thay vì PostgreSQL cho message history; ADR-005: E2EE Signal Protocol optional theo region/compliance.

**Rubric tổng hợp (D)**: architecture đúng 3 đặc điểm (stateful gateway duy nhất, Kafka là source of truth, bus 1 chiều) — 30%; data model + API đầy đủ event — 20%; capacity có con số + giả định — 20%; multi-region + migration thực tế — 15%; ≥3 ADR defend được — 15%.

---

## 2. PART 10 — Đáp án / Gợi ý chi tiết từng Lab + Rubric

### Lab 1 — Production-adjacent WebSocket chat server

**Ước lượng thời gian: 60–90 phút** (starter code đã có, phần khó là sync + receipt; nếu chưa quen ws/Redis: 120 phút).

**Gợi ý/đáp án chi tiết (5 TODO):**

1. **Connection registry**: parse auth token (JWT → `userId`) trong URL query hoặc first message; `conns.get(userId).add(ws)`; đồng thời `HSET conn:user:{userId} {serverId} {ts}` với TTL (heartbeat refresh) để cross-instance route. Đúng close event → `conns.delete`, `HDEL`.
2. **Fan-out qua Pub/Sub**: nhận message → gán `msgId` (UUIDv7) + `seq` (Redis `INCR seq:{convId}`) → `LPUSH conv:{convId}:msgs` (persistence) → `pub.publish("chat", JSON.stringify({convId, msgId, seq, to, body, ts}))`.
3. **Nhận Pub/Sub → local send**: `sub.on("message")` → parse → chỉ send tới local sockets của recipient (`conns.get(userId)`); đừng gửi lại qua publish (tránh vòng lặp).
4. **Typing indicator TTL 3s**: nhận `typing:start` → publish `typing` event ngay; set timeout 3s → publish `typing:stop` (hoặc client tự ẩn sau timeout — server publish stop là chắc hơn). KHÔNG persist.
5. **Read receipt**: client gửi `ack {msgId}` → `HSET delivered:{msgId} {userId:ts}`; khi user mở conv → `HGETALL delivered:{msgId}` → server gửi receipt state `sent→delivered→read`. Reconnect sync: client gửi `last_seen_seq` → server `LRANGE`/`ZRANGE` seq > last_seen → gửi delta.

**Test cases — cách verify:**
- 2 tab: gửi `typing:start` → tab kia hiện; sau 3s tự ẩn.
- Load 1000 msg/s × 60s: sender đếm unique `msgId` đã ACK vs receiver đếm — mismatch = loss.
- Kill server: client dùng outbox + reconnect jitter; sau restart verify count message khớp (không mất do Redis LPUSH).

**RUBRIC Lab 1**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (50)** | 5 TODO chạy được; 2 tab real-time OK; typing hiện/ẩn; receipt `sent→delivered→read`; reconnect sync trả đúng delta; 0 loss trong test 60s | Thiếu ≥2 TODO; typing persist nhầm; sync gửi full history thay vì delta |
| **Performance (25)** | p99 < 100ms (k6/artillery); 10K connections giữ trên 1 node (`ss -s`); 1000 msg/s sustained | p99 ≥ 100ms; connection leak (count tăng sau disconnect); fan-out vòng lặp trong-process thay vì Pub/Sub |
| **Code quality (25)** | Registry có TTL/heartbeat; heartbeat ping/pong 30s; không gửi lại Pub/Sub message (vòng lặp); outbox flush đúng; typing không persist; tách lớp message handler | Magic numbers không giải thích; leak timer/interval; broadcast tới mọi người thay vì recipient; thiếu close-event cleanup |

### Lab 2 — Message storage & query system (10B messages, search < 100ms)

**Ước lượng thời gian: 60–90 phút** (CQL + pipeline + ES query; phần extension optional +30 phút).

**Đáp án Task 1 — CQL hoàn chỉnh:**

```sql
CREATE TABLE messages_by_conversation (
  conversation_id uuid,
  message_id     timeuuid,   -- clustering: theo thời gian, insert được
  sender_id      uuid,
  body           text,
  created_at     timestamp,
  PRIMARY KEY (conversation_id, message_id)
) WITH CLUSTERING ORDER BY (message_id DESC);
```

- **partition key = conversation_id**: mọi query theo conversation (lấy recent, search scope) chạm CÙNG node → không scatter-gather.
- **clustering = message_id (timeuuid) DESC**: lấy 50 message gần nhất = seek đầu partition, không sort; insert theo thời gian tự nhiên.
- Cẩn thận: group 10K+ members → partition lớn → xem Failure 6 (bucket hoặc fan-out on read).

**Các task còn lại — gợi ý:**
2. **Sync pipeline**: Cassandra CDC (Debezium) → Kafka topic `messages.cdc` → ES bulk indexer (`_id = message_id`), idempotent upsert.
3. **Search pagination**: `search_after` với `sort: [_score, message_id]` + PIT; KHÔNG dùng `from+size` lớn (depth limit, O(n) cost).
4. **TTL**: Redis `EXPIRE`/`ZADD` + cron nightly migrate 7d → Cassandra; compaction job 1y → S3 parquet.
5. **Deletion GDPR**: `deleted_at` soft flag (update row) → hard delete sau 30 ngày (job), ES delete by query theo `message_id`.

**Test cases**: fuzzy `fuzziness: AUTO`; `range` query theo `created_at`; concurrent write 10K/s (Cassandra write path không deadlock — LSM append); pagination qua 10K kết quả không trùng/không sót (search_after stable sort).

**RUBRIC Lab 2**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (50)** | Schema đúng PK + clustering DESC + giải thích; CDC→Kafka→ES chạy được; search < 100ms có fuzzy + time range + pagination ổn định; TTL 3 tầng + GDPR delete | Partition key sai (e.g. message_id rời rạc → mỗi message 1 partition, không query được theo conv); dùng from+size; không có sync pipeline |
| **Performance (25)** | search p99 < 100ms; write > 10K msg/s; EXPLAIN/plan xác nhận không query toàn table | Scan full partition không LIMIT; ES deep pagination |
| **Code quality (25)** | CQL có comment giải thích tại sao; pipeline idempotent (upsert theo `_id`); delete có soft→hard; migration job có log/monitor | Schema không giải thích; sync không idempotent (duplicate doc); TTL hardcode không theo policy |

### Lab 3 — Presence system distributed heartbeat

**Ước lượng thời gian: 45–60 phút** (5 TODO đơn giản hơn 2 lab kia; test crash case cần kiên nhẫn).

**Đáp án 5 TODO:**

1. **Heartbeat collector**: client WS ping (protocol) hoặc app-level `{type:"ping"}` mỗi 30s → gateway `ZADD presence {Date.now()} {userId}` (**score trước, member sau** — sai thứ tự = sai command). Tối ưu: batch pipeline mỗi 5s/gateway (giữ ~16.7K ZADD/s nhưng giảm round-trip Redis từ 16.7K/s → ~0.2 pipeline/s).
2. **Detector**: `setInterval` 5s → `ZRANGEBYSCORE presence -inf (Date.now() - 90_000)` → mỗi userId trả về = expired → publish offline.
3. **Publisher**: `PUBLISH presence:events {userId, status:"offline"}` (và `status:"online"` khi heartbeat mới nhất lần đầu).
4. **Crash handling**: `ws.on("close")` → publish offline **ngay** (last-will/last-seen path) + `ZREM presence userId`. Heartbeat timeout chỉ là **backstop** cho `kill -9` (không có close event).
5. **Last seen**: `SET lastseen:{userId} {Date.now()} EX 86400` (24h).

**Test cases**: 10K hb/s qua redis-benchmark/script — Redis single node ~100K ops/s OK; graceful shutdown → offline ngay < 5s; `kill -9` → offline ≤ 90s + 5s scan; clock skew → dùng **server clock** (không client clock) → không false offline.

**RUBRIC Lab 3**

| Tiêu chí | Đạt (Pass) | Không đạt |
|---|---|---|
| **Functional (50)** | Đủ 5 TODO; close event → offline ngay; kill -9 → detect ≤ 95s; accuracy > 99%, false-offline < 0.1%; batch refresh hoạt động | Detector sai timeout (1.5×); dùng client clock; không có close-event fast path |
| **Performance (25)** | 10K heartbeat/s không mất event; detection < 5s khi có close; batch pipeline giảm round-trip Redis (verify bằng MONITOR/metrics) | Mỗi heartbeat 1 round-trip không batch; detector quét quá chậm (> 5s) |
| **Code quality (25)** | ZADD đúng score/member; TTL đúng (90s = 3×30s) có comment; interval được clearInterval khi shutdown; publisher tách hàm | Timeout magic number không giải thích; leak interval; false offline do clock client |

**Tổng thời gian 3 labs: ~3–4.5 giờ** (nếu làm tuần tự trong 1 buổi học mở rộng; với lesson slot 90 phút thì labs là bài tập về nhà / phần code 30' chỉ là chạy thử PART 3).

---

## 3. Ước lượng thời gian tóm tắt

| Hạng mục | Thời gian |
|---|---|
| Đọc bài (PART 1–9, 11, 14) | 40 phút |
| Chạy/hiểu 3 ví dụ PART 3 | 15–20 phút |
| PART 12 assessment (tự làm) | 20–25 phút |
| Lab 1 — WS chat server | 60–90 phút |
| Lab 2 — Storage & search | 60–90 phút |
| Lab 3 — Presence heartbeat | 45–60 phút |
| **Tổng self-study (bài + assessment + labs)** | **~4–5.5 giờ** |

---

## 4. Đáp án nhanh — Câu tự kiểm (Flashcards PART 13)

1. **WebSocket khác HTTP?** Full-duplex persistent, frame overhead 2 byte (vs ~800 byte header HTTP), sau handshake 101 data là binary frame — không còn request-response.
2. **Cần sticky session?** Connection state nằm trên 1 server; consistent hashing theo userId để mọi traffic về đúng server giữ socket; thêm/bớt server chỉ ~K/N connection migrate.
3. **Redis Pub/Sub persistent?** Không — không subscriber = drop, lag vượt output buffer = ngắt + drop. Durable → Redis Streams hoặc Kafka.
4. **At-least-once gây ra gì?** Duplicate → idempotency key (UUIDv7 + SETNX/dedup table) hoặc Kafka idempotent producer.
5. **Cassandra partition key cho message?** `conversation_id`, clustering `message_id/timeuuid DESC`; cẩn thận hot partition với conv lớn.
6. **Thundering herd?** Nhiều client reconnect cùng lúc sau restart/deploy → CPU/handshake spike → timeout → retry storm → cascade. Giải pháp: full jitter (client), connection rate limiting + graceful drain (server).
7. **Push vs Pull fan-out?** Push: ghi ×N khi gửi (read nhanh, tốn storage). Pull: compute khi đọc (write O(1), read đắt). Hybrid: push < 1K, pull cho group lớn/celebrity.
8. **Signal Protocol forward secrecy?** Double Ratchet: mỗi message derive key mới từ chain key — compromise key chỉ decrypt được message đó, không lịch sử (và DH ratchet bảo vệ tương lai).
9. **Detect offline 500K users?** Heartbeat 30s, timeout 90s (3×), `ZRANGEBYSCORE -inf (now-90s)` mỗi 5s trên Redis sorted set; close event = fast path, heartbeat = backstop cho crash.
10. **Khi nào gRPC streaming thay vì WebSocket?** Internal service-to-service (protobuf, multiplexing) và mobile (HTTP/2, binary); browser cần grpc-web → target browser = WebSocket.

**Checklist tự đánh giá (PART 14)** — các mốc kiểm tra nhanh: giải thích được handshake 101 + frame + mask; so sánh 4 protocol theo direction/overhead/limit; capacity 1M conn ra con số (≈10 gateway × 100K, ~32GB RAM/10 node…); chạy được 3 ví dụ PART 3; partition key = conversation_id; ngưỡng push/pull 1K/100K; presence 30/90s; thundering herd 2 phía; delta sync `last_seen_ts`; X3DH + Double Ratchet; ≥3 ADR defend được; labs đạt acceptance (p99 < 100ms, 0 loss 10', reconnect < 5s, presence < 5s/≤95s).
