# Answer Key — Lesson 19: Cache Invalidation Strategies and Pitfalls

> Nguồn: `lessons/stage-03/lesson_19.html` (Stage 3 · Module Caching · Lesson 19/20).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14 + câu hỏi mở PART 2).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt TTL-only invalidation với event-driven invalidation: mỗi bên giải quyết được vấn đề gì mà bên kia không?**

- **TTL-only**: write path KHÔNG đụng cache; staleness = TTL (tối đa). Giải quyết được: (a) **không cần coordination** — không bus, không idempotency, không theo dõi consumer; (b) **self-healing** — event có bị mất hay writer có bypass thì cache vẫn tự hết hạn, không bao giờ stale vô hạn; (c) chi phí write = 0. Không giải quyết được: **không kiểm soát được staleness** — TTL dài để giữ hit-rate thì stale window dài, TTL ngắn thì hit-rate tụt → DB load cao (trade-off không thể thắng). Phù hợp dữ liệu ít thay đổi (catalog, bài viết).
- **Event-driven**: write path ghi DB → publish `product:123:invalidated` → mọi node sub xóa. Giải quyết được: **staleness thấp kiểm soát được** (thường < 1s) — điều TTL-only không làm được, và nhanh theo từng key chứ không phải theo thời gian. Không giải quyết được: message loss / consumer down lúc publish / network partition → cần TTL backup; cần bus (Kafka/RabbitMQ), consumer idempotent, write amplification cho mỗi ghi.
- **Tóm tắt**: TTL-only thắng ở *đơn giản + an toàn tối hậu*; event-driven thắng ở *staleness thấp kiểm soát được*. Production thường **hybrid**: event cho nhanh, TTL làm safety net.

**Câu 2 — Timeline 6 bước tại sao "delete cache sau khi ghi DB" vẫn để lại stale kéo dài tới TTL hết (set-after-delete race):**

1. `Reader.get(key)` → **MISS**.
2. `Reader.read(DB)` → nhận giá trị **CŨ** (writer chưa update).
3. `Writer.write(DB, new_value)`.
4. `Writer.delete(key)` → cache trống.
5. `Reader.set(key, old_value)` → **ghi đè** — cache chứa giá trị CŨ.
6. `Reader.get(key)` → **HIT stale**.

Bước 2 (đọc DB) xảy ra TRƯỚC bước 4 (xóa), bước 5 (set lại) xảy ra SAU bước 4 → giá trị cũ "sống lại" trong cache và kéo dài cho tới khi TTL hết. Đây là bug **check-then-act** kinh điển; demo Code 1 scenario B chứng minh điều này bằng latch làm deterministic.

**Câu 3 — Double-delete thu hẹp race window thế nào? Vì sao vẫn không tuyệt đối?**

- **Cơ chế**: xóa cache **TRƯỚC** khi ghi DB → ghi DB → xóa **LẦN 2** sau ~RTT+processing (vd 500ms). Lần xóa thứ 2 bắt entry mà reader vừa "set-after-delete" (bước 5 của timeline ở Câu 2 xảy ra trong khoảng thời gian giữa 2 lần xóa).
- **Thu hẹp thế nào**: race window từ ∞ (kéo dài hết TTL, có thể hàng phút) xuống ~**RTT + processing time** (hàng trăm ms).
- **Vẫn không tuyệt đối vì**: (1) nếu reader **chậm hơn** RTT+processing (reader bị GC pause, network chậm, thread scheduling) thì entry cũ vẫn được set SAU lần xóa thứ 2 → race còn sót; (2) cần **2 round-trip** → write amplification, tăng latency ghi; (3) vẫn là heuristic về thời gian, không có guarantee mang tính hình thức. Muốn guarantee thật → versioned key (Câu 4) hoặc version-check khi SET (Lua/WATCH).

**Câu 4 — Versioned key hoạt động ra sao, đánh đổi điều gì?**

- **Cơ chế**: key mang version — `product:123:v{N}`. Writer ghi DB kèm **bump version** (N → N+1) → viết vào key MỚI. Reader luôn đọc theo version **hiện tại** từ DB/version store. Key cũ thành "mồ côi": không reader nào còn trỏ tới nó → không bao giờ phục vụ dữ liệu sai. Staleness = **0** vì không cần xóa (không có bước delete → không có race set-after-delete).
- **Đánh đổi**: (1) **RAM**: entry cũ vẫn chiếm bộ nhớ tới khi TTL GC → cần TTL ngắn cho old version; (2) **key space phình to** — mỗi update sinh key mới, cần chuẩn namespace + giới hạn version; (3) phải **đọc version hiện tại** mỗi read (thêm 1 truy vấn/đọc hoặc cache version riêng) — nếu version store sai thì hỏng theo cách khác. Phù hợp: read-heavy, ghi ít, sẵn sàng trả RAM.

**Câu 5 — Trong 3-tier caching (local/Redis/CDN), tại sao chỉ purge Redis là không đủ?**

- Vì **mỗi tầng có replica và TTL riêng**: local cache Caffeine (5s, trong từng JVM), Redis (60s), CDN (300s, nhiều edge PoPs). Purge Redis chỉ xóa tầng giữa; tầng local ở các app node vẫn trả giá cũ tới 5s, CDN edge (kể cả edge Singapore theo `Accept-Encoding` variant) vẫn trả giá cũ tới 5 phút — đúng failure mode trong postmortem của Problem First (xóa key `/product/123` nhưng CDN cache theo variant và edge không nhận purge).
- **Đúng cách làm**: sau khi ghi DB phải có **invalidation coordinator** 3 tầng: (1) xóa Redis key, (2) publish invalidate để mọi node xóa local cache, (3) gọi CDN purge API theo **Cache-Tag/Surge-Key** (chính xác hơn wildcard), và (4) **TTL safety net** cho cả 3 tầng phòng khi purge thất bại.

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Flash sale stale 10 phút, lỗ 2 tỷ: chuỗi lỗi từ TTL → CDN + 2 giải pháp ngắn hạn + 1 dài hạn.**

- **Chuỗi lỗi**: (1) giá cập nhật trong DB nhưng **không có invalidation event** cho Redis/CDN → rely hoàn toàn vào TTL; (2) TTL CDN quá dài (300s) và purge **không đồng bộ** — purge theo key `/product/123` nhưng CDN cache theo variant `Accept-Encoding`, edge Singapore không nhận purge → stale thực tế 10 phút chứ không phải TTL; (3) **không có consistency audit** nên không ai phát hiện cho tới khi support báo; (4) không có SLO staleness cho risk class "giá".
- **Ngắn hạn (2 giải pháp)**: (1) **Anti-cache tức thì**: trong giờ sale, không cache giá — set TTL ~1s cho giá/CDN edge compute (Cloudflare Workers serve từ KV TTL 1s), hoặc purge toàn bộ theo hostname/tag + ép short TTL; (2) **Bật invalidation ngay cho giá**: double-delete (xóa trước, ghi DB, xóa sau 500ms) + publish invalidate Redis/pub-sub + CDN purge theo `Cache-Tag: product-123`, kèm alert `cache_age_seconds > 5s`.
- **Dài hạn (1 giải pháp)**: **Invalidation coordinator chuẩn hóa theo risk class** — event-driven (CDC/Debezium hoặc outbox + Kafka) cho dữ liệu nhạy cảm, TTL safety net tối đa cho mọi key, purge CDN theo tag, **SLO staleness** ("giá < 5s") + consistency audit job sample 1% so sánh cache vs DB, alert khi vượt SLO.

**Câu 7 — Sau failover, cache rebuild bằng dữ liệu replication-lag: CDC/outbox/SLO nào ngăn tái diễn? Vì sao application event thua binlog?**

- **Ngăn tái diễn bằng 3 cơ chế (kết hợp)**:
  1. **CDC/binlog (Debezium)**: đọc MySQL binlog → invalidate CHỈ KHI commit đã thực sự replicate tới replica mà read path dùng → cache không bao giờ rebuild từ dữ liệu cũ.
  2. **Outbox pattern**: ghi event invalidate **CÙNG transaction** với dữ liệu, rồi publish async → không mất event khi crash giữa ghi DB và publish; consumer idempotent.
  3. **SLO staleness + audit job**: định nghĩa rõ "staleness < 5s", audit sample đối chiếu cache vs DB ở mọi region → phát hiện lệch thay vì âm thầm.
- **Vì sao application event thua binlog**: application event được emit ngay sau khi **primary commit**, nhưng replica có thể **chưa replicate** → invalidate đến TRƯỚC khi replica có dữ liệu mới → reader rebuild cache bằng chính dữ liệu lag cũ → stale lại được "chốt" vào cache. Binlog/CDC phát sinh event đúng lúc dữ liệu **đã** nằm trên replica. Ngoài ra: app event dễ bị bypass bởi writer legacy/multi-writer không đi qua service layer, và mất event khi crash giữa ghi DB và publish (outbox sửa phần này).

**Câu 8 — QPS 50k/s, 1 hot key 40% traffic, Redis node A quá tải: metric chẩn đoán, 3 biện pháp theo ưu tiên, biện pháp KHÔNG nên làm.**

- **Chẩn đoán bằng metric**: (1) `redis-cli --hotkeys` (cần `maxmemory-policy allkeys-lfu`) — xác định key nào chiếm phần lớn; (2) `INFO commandstats` — xem GET/SET nhiều nhất, phân bố theo node; (3) metric `key_access_distribution` + CPU từng node (node A 100%, các node khác idle); (4) miss rate `keyspace_hits` để loại trừ stampede.
- **3 biện pháp theo thứ tự ưu tiên**:
  1. **Local cache L1 (Caffeine) TTL 1s** cho hot key — chặn phần lớn traffic trước khi chạm Redis; đơn giản nhất, effect ngay.
  2. **Key replication**: `product:123:shard:{0-9}` (10 bản sao) + client chọn ngẫu nhiên → phân tán read sang nhiều node.
  3. **Partition/expand**: tách hot key ra shard riêng hoặc pre-warm + rate limit; đo lại trước khi làm tiếp.
- **KHÔNG nên làm**: (a) **"Không cache hot key" (anti-cache)** — 40% QPS = 20k/s thẳng vào DB → DB sập, đây là cái bẫy "TTL=0" trong Tình huống 1 Part 7; (b) chỉ **shard theo hash** thông thường — 1 key vẫn nằm trên 1 node nên không giải quyết gì; (c) ** tăng TTL** — không giảm tải node A, chỉ tăng staleness.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Invalidation scheme cho wallet/balance service (read-your-writes, 10M user, key layout, invalidate, Redis-down degradation).**

**Key layout** (namespace theo user, chuẩn hóa):
```
wallet:{userId}:balance          # entry {balance, version}
wallet:{userId}:balance:v{N}     # (hoặc) versioned key variant
session:{sessionId}:version      # version cá nhân cho read-your-own-writes
```
TTL balance = **5s** (risk class cao); shard theo `userId` nếu Redis cluster.

**Cơ chế invalidate + read-your-own-writes** (đúng snippet Part 7):
- **Write**: `db.deposit()` → `cache.set(key, newBalance, newBalance.version)` (write-through với version) → `sessionStore.bumpVersion(userId)`.
- **Read**: lấy `sessionVersion` của session hiện tại; nếu `entry == null || entry.version < sessionVersion` → **đọc DB** (user luôn thấy số dư của chính mình sau khi ghi), ngược lại dùng cache. Kết hợp **event-driven key-scoped invalidation** (`invalidate wallet:{userId}:balance` — không đụng cache user khác) + **double-delete** chống race set-after-delete.
- **10M user**: key per user tự nhiên, không fanout toàn cục; TTL ngắn 5s + version check đảm bảo SLO staleness < 5s, read-your-own-writes tức thì.

**Handling Redis down (degradation policy)**:
1. **Fail-open sang read-through DB** với circuit breaker + connection pool giới hạn + rate limit (không để mọi request cùng hammer DB).
2. **Tắt local cache cho số dư** trong degraded mode (stale không chấp nhận được cho tiền) — khác với catalog.
3. **Write vẫn ghi DB** (nguồn sự thật), cache set best-effort; bật lại cache khi Redis healthy + audit đối chiếu sample.
4. **Không bao giờ dùng "TTL=0 vĩnh viễn"** làm hotfix (bài đã cảnh báo: Redis hammer, DB sập).
- **SLO**: staleness ≤ 5s bình thường; degraded mode: staleness = DB latency, availability ưu tiên trên cache hit-rate.

**Câu 10 — CMS multi-region, 500 microservices subscribe thay đổi content: pub/sub hay Kafka, idempotency, ordering, dead-letter, onboard service mới.**

- **Chọn Kafka** (không phải Redis pub/sub): 500 subscriber → pub/sub **fire-and-forget** mất message khi subscriber down/restart, không replay được. Kafka cho: **durable log + retention**, consumer group scale ngang, **replay** (service mới backfill), partitioning cho ordering. (Redis pub/sub chỉ hợp fanout trạng thái ngắn hạn "xóa ngay, mất cũng không sao".)
- **Idempotency**: consumer ghi nhận `processed_event_id` (hoặc so sánh version content) → invalidate lặp lại vô hại (`DEL` idempotent), nhưng side-effect khác (gửi email...) phải dedupe.
- **Ordering**: **partition theo `content_id`** → mọi thay đổi của cùng 1 content xử lý đúng thứ tự; không cần global ordering.
- **Dead-letter**: retry với exponential backoff sau N lần fail → **DLQ** topic; alert khi DLQ tăng; poison message không chặn partition (commit offset + chuyển DLQ).
- **Onboard service mới**: tạo consumer group mới, **backfill** từ topic retention (hoặc snapshot từ DB qua CDC) rồi join live — không cần chủ sở hữu cũ "nhả" gì.
- **Multi-region**: Kafka MirrorMaker/cluster replication giữa region → region B có thể trễ ~2s; bù bằng TTL safety net + SLO staleness rõ ràng từng region.

---

### Part D — 1 bài tổng hợp

**Câu 11 — "Cache Invalidation Decision Record" (một trang) cho hệ thống e-commerce.**

**Context**: e-commerce đa tier (local/Redis/CDN), flash sale, payment. Mọi quyết định theo **risk class** — không có chiến lược thắng tuyệt đối (Part 9).

| Dữ liệu | Risk class | Chiến lược | SLO staleness | Audit |
|---|---|---|---|---|
| **Giá** | Cao (P0 nếu sai) | Event-driven invalidate (CDC/outbox) + TTL 5s safety net; checkout **không cache** (read-through verify); CDN purge theo `Cache-Tag` | **< 5s** (checkout: 0s, verify DB) | Sample 1%/10s, alert `cache_age > 5s` |
| **Tồn kho** | Cao (oversell) | Event-driven khi stock thay đổi + TTL 10s; hot key → L1 + key replication | **< 10s**; reserve/checkout verify DB | Sample 1% đối chiếu stock |
| **Mô tả sản phẩm** | Thấp | **TTL-only 60s** (self-healing, không cần bus) | **< 60s** | Sample 0.1% hàng ngày |
| **Quyền user** | Cực cao | **Không cache** (hoặc cache nhưng **verify token/permission mỗi request**) — invalidation khi role đổi, key-scoped `user:{id}:*` | **0s** (verify mỗi read) | Audit permission drift định kỳ |
| **Session / cart** | Trung–cao | TTL 60s + **invalidate ngay khi logout/revoke** theo `session:{id}:*` | **< 60s**; logout: 0s | Log invalidate theo user namespace |

**Cơ chế chung**:
1. **Write path**: ghi DB (nguồn sự thật) + publish invalidate **cùng transaction (outbox)**; double-delete cho tier cần chắc chắn.
2. **Read path**: cache-aside, mọi key **bắt buộc TTL** (safety net tối đa 60s cho mọi risk class).
3. **3-tier fanout**: coordinator xóa Redis → pub/sub để mọi node xóa L1 → CDN purge theo tag; TTL bao phủ tầng nào purge thất bại.
4. **Guard rails**: consistency audit job (sample so sánh cache vs DB, alert > SLO), metric hit-rate/stale-age/cache_rebuilds_per_second, runbook cho 7 pitfall (stale, stampede → single-flight/lock/early-expiry, penetration → negative cache + Bloom, hot key → L1 + replication, race → double-delete/versioned, key explosion → normalize + TTL bắt buộc, failover → CDC + TTL + SLO).
5. **Khi không thể invalidate kịp (flash sale giá)**: **không cache** — anti-cache/realtime push (Part 7, Tình huống 2).

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — "Sửa bug stale price" (Java 17, near-production)

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng task:**

1. **Tái hiện bug bằng test** (`testStaleRead` có sẵn trong starter): `getPrice` cache = 100 → `updatePrice(p1, 200)` chỉ ghi DB (BUG: quên `cache.delete`) → `getPrice` trả 100 ≠ 200 → `staleHitCount = 1`. Đúng hành vi "giá cũ trong 30 giây (TTL 30s)".
2. **Sửa bằng delete-after-write**: trong `updatePrice` → `db.setPrice(...)` rồi `cache.delete(productId)`. Bug biến mất ở test tuần tự — nhưng **chưa đủ** (xem task 3).
3. **Chứng minh race còn sót bằng test concurrency**: dùng `CyclicBarrier(2)` (đã có starter) để writer và reader xuất phát cùng lúc; để race deterministic hơn, **đặt barrier giữa `db.setPrice` và `cache.set`** (hint trong bài): reader đọc được giá cũ từ DB trước khi writer xóa, rồi set lại giá cũ SAU khi writer đã xóa → `price == 100` → `raceWindowStillStale` **fail trước khi có double-delete** (staleHitCount > 0), chạy 1000 iteration vẫn có thể fail tùy interleaving — sau khi fix phải pass 1000/1000.
4. **Sửa bằng double-delete hoặc versioned key**:
   - **Double-delete**: `updatePrice` = `cache.delete(key)` → `db.setPrice(...)` → `Thread.sleep(500)` (hoặc scheduled delay) → `cache.delete(key)` lần 2. Lần xóa thứ 2 bắt entry "set-after-delete" của reader.
   - **Versioned key** (thay thế): key = `p1:v{N}`, bump version trong `updatePrice`, `getPrice` đọc theo version hiện tại — không còn bước delete nên không còn race; key cũ tự GC theo TTL.
5. **Metric `staleHitCount`**: đếm mỗi lần trả giá ≠ DB — sau fix phải = 0.
6. **Extension (L1 local cache)**: thêm Caffeine-like map trong mỗi "node" (2 instance service dùng chung DB/Redis) → double-delete trên Redis chưa đủ vì node B còn L1 cũ → chứng minh cần **broadcast invalidate** (pub/sub) tới mọi node — đây chính là lý do của Lab 3.

**Expected behavior**: `staleHitCount = 0` sau fix; test race 1000 iteration không fail; stale window < 100ms (log timestamp diff).

**Test cases**: (a) happy path — update rồi đọc ngay → giá mới; (b) race path — 2 thread, 1 update 1 read → giá mới; (c) cache empty path — đọc khi cache trống → đọc DB; (d) TTL expiry path — đọc sau TTL → đọc DB.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | Test tái hiện bug staleRead đúng (10) · delete-after-write có + chứng minh race còn sót bằng barrier (15) · Fix double-delete hoặc versioned key, `staleHitCount = 0` (15) · 4/4 test pass, race 1000 iteration xanh (10) |
| **Performance** | 15 | Stale window < 100ms sau fix (log diff) (10) · Double-delete delay hợp lý (500ms), không block write path sync quá lâu (5) |
| **Code quality** | 35 | Race test deterministic (barrier đặt đúng chỗ, không `sleep` mù) (15) · Có comment giải thích set-after-delete (10) · Code tái sử dụng được, không sửa starter bừa bãi (10) |

**Extension (đáp án tóm tắt)**: L1 local cache mỗi JVM → invalidate phải đi qua pub/sub broadcast; chỉ xóa Redis central là không đủ (giống Câu 5 PART 12).

---

### Lab 2 — "Chống cache stampede cho flash sale" (TypeScript/Node.js)

**Ước lượng thời gian: 40–60 phút.**

**Gợi ý lời giải từng task:**

1. **Tái hiện stampede**: `loadTest(5000)` với starter `getPrice` — 5000 request cùng miss → `dbCalls ≈ 5000` (mỗi request 1 lần gọi DB, 50ms) → DB replica chết. In `dbCalls` + elapsed.
2. **`getWithSingleFlight`**:
   ```ts
   const inFlight = new Map<string, Promise<number>>();
   // hit → return; nếu inFlight.has(key) → return inFlight.get(key)!
   // không thì: const p = fakeDbGet(id).then(v => { cache.set(...); inFlight.delete(key); return v; });
   // inFlight.set(key, p); return p;
   ```
   **Điểm mấu chốt** (hint của bài): share **Promise đang in-flight**, không chỉ cache kết quả cuối — 999 request đầu chờ cùng 1 promise.
3. **`getWithLock` (SET NX EX mô phỏng)**: `locks` Map với `lockExp = now + LOCK_TTL_MS (300ms)`. Request thấy lock còn hạn → `await 60ms` rồi đọc lại cache (holder đã rebuild) hoặc fallback DB; không thấy lock → tự set lock, rebuild, xóa lock. Đúng tinh thần Redis `SET key val NX EX 300`.
4. **`getWithEarlyExpiry` (probabilistic early expiration, Alex Xu)**: entry có `createdAt`; `shouldRefresh` = `age > ttl * (0.75 + random*0.25)` → refresh **background** khi age > ngưỡng ngẫu nhiên trong `[0.75·TTL, TTL]`, kèm `earlyInFlight` dedup. Reader luôn trả giá trị hiện tại (không miss) → **0 miss spike**.
5. **Benchmark**: chạy `benchmark()` cho 4 chế độ, in bảng Before/After `dbCalls`, `elapsed`, `correct`.

**Expected**: `dbCalls` từ ~5000 → **1** (đúng lý thuyết: cold start single-flight/lock = 1 rebuild; early expiry = 1 background refresh); p99 không tăng > 20%; `correct = 5000/5000` (không request nào nhận giá sai).

**Test cases**: (a) cold start — cache trống, 5000 req → dbCalls = 1; (b) warm hit — cache có sẵn → dbCalls = 0; (c) expiry burst — TTL 2s, chờ 3s, 5000 req → dbCalls = 1; (d) lock contention — work 300ms > lock TTL 300ms → cần refresh lock hoặc **fencing token** (extension).

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 55 | Reimplement stampede + 3 fix chạy đúng (15) · Single-flight share Promise, dbCalls = 1 cold start (15) · Lock NX EX + early expiry đúng cơ chế (15) · Mọi request nhận đúng giá (10) |
| **Performance** | 25 | Bảng benchmark Before/After trong lab report (10) · dbCalls 5000 → ≤ 5 (10) · p99 không tăng > 20% (5) |
| **Code quality** | 20 | Test cases 4 kiểu (cold/warm/expiry/lock) có assert (10) · Code TS rõ ràng, tách hàm, có comment (5) · Extension fencing token được giải thích (5) |

**Extension (đáp án)**: fencing token tăng mono; cache chỉ nhận `set` nếu `token ≥ current_token` → stale lock holder (chậm, bị pause) không thể ghi đè entry mới.

---

### Lab 3 — "3-tier invalidation: App → Redis → CDN" (multi-component)

**Ước lượng thời gian: 50–70 phút.**

**Gợi ý lời giải từng task:**

1. **`handlePurgeFailure` (retry + exponential backoff + dead-letter)** — starter đã có khung, hoàn thiện:
   ```java
   private void handlePurgeFailure(String url) {
       for (int i = 0; i < 3; i++) {            // 3 lần retry
           Thread.sleep((long) Math.pow(2, i) * 1000); // 1s, 2s, 4s
           if (cdn.purge(url)) return;           // thành công → thoát
       }
       // log/queue dead-letter: "Dead-letter: purge failed for " + url
       // + metric alert purge_dead_letter_total
   }
   ```
   Điểm đạt: backoff thực sự exponential, có DLQ + alert, sau DLQ vẫn còn TTL safety net (CDN 300s) bao phủ.
2. **Consistency-audit job**: mỗi N giây, **sample 1% key** (vd `SCAN` + lấy mẫu) → so sánh giá trị cache cả 3 tầng (local/Redis/CDN-đại diện) với DB; nếu `stale_age > SLO 5s` → **alert** (log có cấu trúc / webhook) + đếm `stale_detected_total`. Cài đặt "stale có chủ đích" (test seed 1 key sai) để chứng minh audit bắt được.
3. **`invalidate(key, url)` flow hoàn chỉnh** (outbox đã có): `outbox.add(key)` (ghi event cùng transaction dữ liệu) → async: `redis.delete` → `local.delete` (mỗi node nhận qua pub/sub — bổ sung nếu chưa) → `cdn.purge(url)` → fail thì `handlePurgeFailure`. Thứ tự: tầng nào xóa trước cũng được, nhưng **phải xóa hết cả 3** + TTL bao phủ phần còn lại.
4. **Test cases**: purge success / fail→retry thành công / retry exhausted→DLQ; app node chết khi nhận event (reconnect + TTL cover); clock skew mô phỏng (audit dùng DB làm nguồn sự thật).

**Expected**: sau update, giá đúng cả 3 tầng < 1s với 90% purge success; 10% failure tự phục hồi < 10s (backoff 1+2+4s); audit phát hiện stale case được seed.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 45 | Coordinator invalidate đủ 3 tầng (Redis + local broadcast + CDN) (15) · Retry exponential backoff + dead-letter đúng (15) · Audit job sample 1% + alert > SLO 5s, bắt được stale seed (15) |
| **Performance** | 25 | Giá đúng 3 tầng < 1s (p90 purge success) (10) · Failure tự phục hồi < 10s (10) · Audit không làm sập hệ thống (sample rate hợp lý) (5) |
| **Code quality** | 30 | Outbox: ghi event cùng transaction dữ liệu, không tách 2 transaction (10) · Có diagram sequence lab nộp kèm (10) · DLQ + metric alert có cấu trúc (10) |

**Extension (đáp án)**: multi-region → invalidation qua Kafka mirror; region B trễ ~2s do replication lag giữa region — bù bằng TTL safety net + SLO staleness theo region (đối chiếu Câu 7 PART 12).

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Sửa bug stale price | Cơ bản, Java concurrency | **45–60 phút** | 15' tái hiện bug + metric, 15' delete-after-write + race test barrier, 15–30' double-delete/versioned key + 1000 iteration |
| **Lab 2** — Chống cache stampede | Production-near, TypeScript | **40–60 phút** | 15' tái hiện stampede, 20' single-flight + lock, 15' early expiry, 10' benchmark bảng Before/After |
| **Lab 3** — 3-tier invalidation | Gần production, multi-component | **50–70 phút** | 20' retry/DLQ, 20' audit job + SLO alert, 15' pub/sub local broadcast, 15' test failure modes + diagram |
| **Tổng 3 lab** | — | **2,5–3,5 giờ** | khớp với "Estimated time 90–120 phút" của bài (làm tuần tự 2 buổi) |

Ước lượng cho Part 12 (assessment): **30–40 phút** cho 11 câu (đọc 5' + hiểu biết 10' + tình huống 10' + thiết kế/tổng hợp 10–15').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q8)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | "Hard problem in cache" Phil Karlton ám chỉ gì? | **Cache invalidation** — giữ bản sao khớp với nguồn sự thật khi nguồn thay đổi (distributed coherence). |
| **Q2** | TTL được tính từ lúc nào trong Redis? | Từ lúc **SET/EXPIRE**; **lazy expiry** (xóa khi truy cập) + **active expire cycle** (mỗi 100ms sample ~20 key, >25% hết hạn → lặp); hết hạn → giải phóng RAM. |
| **Q3** | Stale window của TTL-only strategy? | **Bằng TTL** (tối đa) — dữ liệu mới ngay sau SET vẫn bị trả cũ tới TTL giây. |
| **Q4** | Double-delete là gì? | Xóa cache **trước** khi ghi DB, ghi DB, rồi **xóa lại sau ~RTT+processing** — lần xóa thứ 2 bắt race set-after-delete. |
| **Q5** | Phân biệt stampede / penetration / hot key? | **Stampede**: nhiều req cùng rebuild 1 miss key → DB burst. **Penetration**: query key **không tồn tại** liên tục chạm DB. **Hot key**: 1 key tập trung quá nhiều traffic → 1 node quá tải. |
| **Q6** | Single-flight guarantee gì, không guarantee gì? | Guarantee: chỉ **1 rebuild in-flight per key** (999 req share Promise). Không guarantee: giá trị vừa rebuild là **mới nhất** (vẫn cần version/TTL). |
| **Q7** | Tại sao event-driven vẫn cần TTL? | Consumer có thể **down/lag/mất message** khi publish (at-most-once, partition) → TTL là **safety net** chống stale vô hạn. |
| **Q8** | Outbox pattern giải quyết gì cho invalidation? | Ghi event invalidate **cùng transaction** với dữ liệu DB rồi publish async → **không mất event** khi crash giữa ghi DB và publish. |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Mô tả timeline set-after-delete race**: reader đọc DB (giá cũ) trước khi writer xóa → writer xóa → reader set lại giá cũ → cache stale tới khi TTL hết (6 bước ở Câu 2).
- ☑ **Chạy 2 code demo và giải thích output**: Code 1 Java — A stale (WRONG), B race (WRONG), C double-delete (OK), D versioned key (OK, key cũ mồ côi); Code 2 TS — simple dbCalls=1000 → single-flight/lock/early-expiry dbCalls=1.
- ☑ **Chọn chiến lược cho 5 loại dữ liệu**: giá → event-driven + TTL 5s; tồn kho → event-driven + TTL 10s; mô tả → TTL-only 60s; quyền → không cache/verify mỗi request; session → TTL 60s + invalidate khi logout.
- ☑ **Thiết kế invalidation cho payment có SLO**: key-scoped invalidate theo user, read-your-own-writes bằng session version, SLO staleness < 5s, Redis down → read-through DB có rate limit/circuit breaker (không TTL=0).
- ☑ **Nhận diện stampede/penetration/hot key từ symptoms**: DB CPU spike khi TTL hết = stampede; miss rate cao theo key không tồn tại = penetration; 1 node CPU 100%, các node idle = hot key (`--hotkeys`).
- ☑ **Giải thích invalidation → message queue (dẫn sang L20)**: event-driven invalidation dùng Kafka/RabbitMQ làm invalidate bus; outbox ghi event cùng transaction rồi publish — chính là tiền đề cho L20 Message Queues.

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **Ai sở hữu "sự thật" — DB hay cache?** → **DB** là nguồn sự thật; cache chỉ là replica. Hai bên lệch → tin DB; mọi chiến lược invalidation đều nhằm thu hẹp khoảng cách replica ↔ truth.
- **Xóa cache trước hay sau khi ghi DB? Vì sao cả hai đều sai?** → Cả hai đều có race: **xóa trước** → reader có thể đã đọc DB cũ và set lại sau khi xóa (set-after-delete); **xóa sau** → cửa sổ giữa ghi DB và xóa vẫn phục vụ dữ liệu cũ, và reader vẫn có thể set lại giá trị đọc được trước đó. → Cần double-delete / versioned key / event-driven + TTL safety net.
- **Làm sao biết cache nào cần xóa khi 1 thay đổi ảnh hưởng 50 derived keys?** → **Tag-based invalidation** (`tags:product:123 → keys set`, SMEMBERS + pipeline DEL) hoặc **invalidation coordinator** tập trung sở hữu key/namespace ("ai sở hữu key nào" — Part 11); vẫn cần TTL safety net cho các key bị bỏ sót.

---

*Answer key tạo cho Lesson 19 — không sửa file HTML gốc.*
