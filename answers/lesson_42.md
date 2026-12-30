# Answer Key — Lesson 42: System Design: URL Shortener at Scale

> Nguồn: `lessons/stage-06/lesson_42.html` (Stage 6 · Module Architecture · Lesson 42).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Vì sao 6 ký tự Base62 cho ~56,8 tỷ mã, và tính toán nó có đủ cho 10 năm growth không?**

- **Base62** = 10 chữ số + 26 chữ hoa + 26 chữ thường = 62 ký tự an toàn trong URL (không cần percent-encoding như Base64 có `+`, `/`, `=`).
- **6 ký tự**: 62^6 = **56.800.235.584** ≈ 56,8 tỷ mã (tự tính: 62 × 62 × 62 × 62 × 62 × 62).
- **Ước lượng 10 năm**: 10M link/ngày × 365 ngày × 10 năm = **36,5 tỷ link**.
- **So sánh**: 36,5 tỷ < 56,8 tỷ → **đủ cho ~15,6 năm** (56,8×10⁹ / (10×10⁶ × 365) = 15,6).
- **Sau năm thứ 16**: phải tăng lên 7 ký tự (62^7 ≈ 3,52 nghìn tỷ). Migration phải tính trước — đây là lý do capacity estimation phải có số liệu cụ thể, không cảm tính.
- **Liên hệ**: con số này quyết định data model (không gian mã nhỏ hơn không gian URL → bijection) và chiến lược sinh ID (PART 5.2).

**Câu 2 — So sánh 301 và 302 trong context analytics — hệ quả của việc browser cache 301 là gì?**

- **301 Moved Permanently** (RFC 7231):
  - Browser cache redirect **vĩnh viễn** (hoặc theo `Cache-Control` rất dài).
  - Lần sau cùng URL → browser tự redirect, **không gọi server**.
  - **Hệ quả**: mất click count (server không biết có click), không revoke được (đã cache thì không thu hồi), nhanh cho user (không network hop).
- **302 Found** (hoặc 307 Temporary Redirect):
  - Browser **không cache**, mỗi lần đều gọi server.
  - **Hệ quả**: track được mỗi click (analytics đúng), revoke có hiệu lực ngay, nhưng chậm hơn (mỗi click qua server).
- **Trade-off** (Bảng 4 PART 9):
  - Cần analytics/attribution → **302/307** (mặc định cho e-commerce, marketing).
  - Link tĩnh vĩnh viễn, không track → 301 (tiết kiệm tài nguyên).
- **Thực tế**: bit.ly, t.co dùng 302 vì cần track click; nếu dùng 301 thì mất toàn bộ analytics.

**Câu 3 — Birthday paradox áp dụng cho hash-truncate: tại 1M link, xác suất gặp ít nhất 1 collision là bao nhiêu? Và mỗi insert cụ thể có xác suất bao nhiêu? Vì sao hai con số này khác nhau rất nhiều?**

- **Không gian mã**: N = 62^6 = 56.800.235.584.
- **Xác suất ≥1 collision trong toàn tập n mã**: P ≈ 1 − e^(−n²/2N).
  - Với n = 1.000.000: P = 1 − e^(−(10⁶)²/(2 × 5,68×10¹⁰)) = 1 − e^(−8,80) ≈ **99,985%**.
  - Ngưỡng 50%: n ≈ √(2N·ln2) = **280.610** mã.
- **Xác suất mỗi insert cụ thể gặp trùng**: n/N = 10⁶ / 5,68×10¹⁰ ≈ **1,76×10⁻⁵** (0,00176%).
- **Vì sao khác nhau**:
  - "Toàn tập" = xác suất có **ít nhất 1 cặp** trùng trong 1M mã → rất cao vì có C(1M, 2) ≈ 5×10¹¹ cặp có thể trùng.
  - "Mỗi insert" = xác suất **1 mã cụ thể** trùng với 1M mã đã có → rất thấp vì chỉ so với N không gian.
  - **Lỗi diễn giải phổ biến**: nhầm "99,985%" thành "mỗi link có 99,985% khả năng trùng" → sai, thực tế mỗi link chỉ 0,00176%.
- **Hệ quả thiết kế**: retry bounded (6 lần trong code PART 3) là đủ — đo thực tế 1M URL: **13 lần retry** (khớp kỳ vọng lý thuyết ~8,80 cặp).

**Câu 4 — Vì sao cache-aside gần như "không cần invalidation" ở read path của URL shortener, và ngoại lệ nào phá vỡ giả định đó?**

- **Mapping bất biến**: shortCode → originalUrl **không đổi** sau khi tạo (invariant của aggregate `UrlEntry` từ bài 41).
  - Stale cache vẫn trả về đúng URL → không cần invalidation.
  - TTL dài (5–60 phút) hoặc vĩnh viễn (nếu không revoke) → hit rate cao, DB load thấp.
- **Ngoại lệ phá vỡ giả định**:
  1. **Revoke** (`is_active=false`): link bị thu hồi (refund, abuse) → cache phải invalidate chủ động, không chờ TTL.
     - Cơ chế: publish event `LinkRevoked(code)` → mọi node subscribe xóa key khỏi Redis.
     - Nếu dùng 301: browser đã cache vĩnh viễn → **phải dùng 302** cho link cần revoke.
  2. **Link expiry** (`expires_at`): link có thời hạn → check `expires_at` trong cache value, invalidate khi hết hạn.
  3. **Custom domain thay đổi**: nếu `domain` trong data model thay đổi → invalidate theo domain.
- **Bài học**: tính bất biến của dữ liệu quyết định caching strategy — đây là first principles, không phải rule cứng.

**Câu 5 — Hot-key link viral gây ra vấn đề gì ở tầng DB và 3 lớp mitigation theo thứ tự ưu tiên?**

- **Vấn đề**: 1 short link viral = 20K QPS, DB chỉ phục vụ 500 QPS → shard không giải được vì **1 key = 1 shard** (hash(shortCode) % N không đổi).
- **3 lớp mitigation theo thứ tự ưu tiên**:
  1. **CDN/Edge cache** (ưu tiên 1): absorb traffic ở edge, origin chỉ nhận miss. Rule: cache 60s tại edge cho hot link. Latency cực thấp, bandwidth rẻ.
  2. **Redis cluster** (ưu tiên 2): shared cache, hit rate cao, invalidate tập trung. 1 entry Redis cho hot link = đủ.
  3. **App LRU cache** (ưu tiên 3): local cache trong process, nhanh nhất (µs), nhưng mỗi node 1 cache → hit rate chia theo số node.
  4. **DB replica** (ưu tiên 4): read replica chịu miss, nhưng vẫn giới hạn 500 QPS.
- **Ước lượng hit rate cần**: 1 − 500/20.000 = **≥97,5%** (đã tính PART 5). Nếu CDN + Redis + app LRU đạt 99% hit → DB chỉ nhận 200 QPS, an toàn.
- **Bổ sung**: rate limit (token bucket per IP) để chống DDoS amplification; circuit breaker nếu DB quá tải → fallback serve stale từ cache (vẫn đúng vì mapping bất biến).

---

### Part B — 3 câu phân tích tình huống

**Câu 6 — Đơn hàng refund cần thu hồi short link đang viral trong SMS — phân tích race condition và đề xuất cơ chế (`is_active` + cache invalidation/pub-sub) kèm code fragment.**

- **Race condition**:
  - Click đến **đúng lúc** `is_active` đổi từ `true` → `false`.
  - Nếu click đã qua cache check trước khi invalidate → click thành công dù link đã revoke.
  - Window race: thời gian giữa `UPDATE is_active=false` và `DELETE cache key`.
- **Cơ chế đề xuất**:
  1. **Data model**: thêm cột `is_active` (boolean, default true), `revoked_at` (timestamptz, nullable).
  2. **Write path** (revoke):
     ```java
     @Transactional
     public void revokeLink(String shortCode) {
         // 1. Update DB (source of truth)
         urlEntryRepo.update(shortCode, e -> e.setActive(false).setRevokedAt(Instant.now()));
         
         // 2. Publish domain event (async)
         eventPublisher.publish(new LinkRevoked(shortCode, Instant.now()));
         
         // 3. Optimistic: invalidate local cache ngay (không chờ event)
         cache.invalidate(shortCode);
     }
     ```
  3. **Read path** (resolve):
     ```java
     public String resolve(String code) {
         CachedEntry entry = cache.get(code);
         if (entry != null) {
             if (!entry.isActive()) return null; // revoked
             if (entry.getExpiresAt() != null && entry.getExpiresAt().isBefore(Instant.now())) {
                 cache.invalidate(code); // expired
                 return null;
             }
             return entry.getUrl();
         }
         // Cache miss → query DB
         UrlEntry dbEntry = urlEntryRepo.findByCode(code);
         if (dbEntry == null || !dbEntry.isActive()) return null;
         cache.put(code, new CachedEntry(dbEntry.getUrl(), dbEntry.isActive(), dbEntry.getExpiresAt()));
         return dbEntry.getUrl();
     }
     ```
  4. **Event consumer** (pub-sub):
     ```java
     @EventListener
     public void onLinkRevoked(LinkRevoked event) {
         cache.invalidate(event.getShortCode());
         // Nếu dùng Redis cluster: publish to Redis channel, mọi node subscribe
         redis.publish("link:revoked", event.getShortCode());
     }
     ```
  5. **Mitigation race**:
     - TTL cache ngắn hơn window revoke (ví dụ TTL 60s, revoke window < 1s).
     - Check `is_active` trong cache value (không chỉ key existence).
     - Nếu dùng 301: browser đã cache vĩnh viễn → **phải dùng 302** cho link cần revoke.
- **Audit trail**: ghi log `revoked_at` để trace khi nào revoke, so sánh với click log để phát hiện race.

**Câu 7 — Đội growth báo click count sai lệch 15% so với Google Analytics — chẩn đoán nguyên nhân (301 cache, ad-blocker, bot, event loss) và cách đo lại.**

- **4 nguyên nhân chính**:
  1. **301 browser cache** (phổ biến nhất):
     - Nếu dùng 301, browser cache redirect vĩnh viễn → lần sau không gọi server → mất click count.
     - **Chẩn đoán**: so sánh cohort dùng 301 vs 302; nếu 301 cohort có count thấp hơn 15–30% → đây là nguyên nhân.
     - **Fix**: đổi sang 302/307 cho link cần analytics.
  2. **Ad-blocker / privacy tool**:
     - Chặn request đến domain short link (nếu domain bị blacklist) hoặc chặn tracking script.
     - **Chẩn đoán**: so sánh click count theo domain (custom domain ít bị chặn hơn domain chung);
     - **Fix**: dùng custom domain (brand.com/x thay vì bit.ly/xxx).
  3. **Bot / crawler**:
     - Bot click link (SEO crawler, social media preview) → inflate count.
     - **Chẩn đoán**: filter User-Agent; nếu count giảm sau khi filter bot → bot là nguyên nhân.
     - **Fix**: filter bot trong analytics pipeline (User-Agent regex, CAPTCHA cho suspicious IP).
  4. **Event loss** (async pipeline):
     - Fire-and-forget click event mất trên đường đến Kafka/consumer (network error, queue full, consumer crash).
     - **Chẩn đoán**: so sánh `edge count` (CDN log) vs `consumer count` (Kafka consumer lag); nếu lag cao → event loss.
     - **Fix**: outbox pattern (ghi DB trước, publish sau), durable queue (Kafka với ack=all), idempotent consumer.
- **Cách đo lại**:
  1. **Baseline**: đo cùng period với cả 2 hệ thống (short link count vs GA count).
  2. **Cohort test**: A/B test 301 vs 302 cho cùng URL, so sánh count.
  3. **Filter bot**: apply User-Agent filter, so sánh trước/sau.
  4. **Check pipeline**: đo Kafka consumer lag, check error rate trong consumer.
  5. **Reconcile**: so sánh `redirect count` (server log) vs `click event count` (Kafka) → nếu lệch → event loss.
- **Expected outcome**: sau khi fix 301 → 302 và filter bot, sai lệch giảm từ 15% xuống < 3% (3% còn lại do ad-blocker, không fix được).

**Câu 8 — Dịch chuyển từ 1 DB MySQL sang sharded Cassandra mà không downtime — các bước migration, dual-write, backfill, cutover.**

- **Bước 1: Setup parallel infrastructure** (1–2 ngày):
  - Deploy Cassandra cluster (3–5 nodes, replication factor 3).
  - Create schema: `url_entries` table với partition key `short_code`, clustering column `created_at`.
  - Setup monitoring: latency, error rate, replication lag cho cả MySQL và Cassandra.
- **Bước 2: Dual-write** (1 tuần):
  - App service ghi **cả 2 DB** trong cùng transaction (hoặc eventual consistency với retry).
  - **Write path**:
    ```java
    public void createLink(String code, String url) {
        // 1. Write MySQL (source of truth cũ)
        mysqlRepo.insert(code, url);
        
        // 2. Write Cassandra (source of truth mới)
        try {
            cassandraRepo.insert(code, url);
        } catch (Exception e) {
            // Log error, retry async, alert nếu fail rate cao
            asyncRetryQueue.enqueue(new LinkCreateEvent(code, url));
            log.error("Cassandra write failed for {}", code, e);
        }
    }
    ```
  - **Read path**: vẫn đọc MySQL (chưa switch).
  - **Validation**: chạy job so sánh MySQL vs Cassandra mỗi giờ, alert nếu lệch > 0,1%.
- **Bước 3: Backfill data cũ** (2–3 ngày):
  - Job đọc MySQL theo batch (10K rows/batch), ghi vào Cassandra.
  - **Idempotent**: dùng `INSERT IF NOT EXISTS` hoặc check existence trước khi insert.
  - **Progress tracking**: ghi last processed ID, resume khi crash.
  - **Verify**: sau backfill, so sánh count MySQL vs Cassandra → phải khớp 100%.
- **Bước 4: Switch read path** (1 ngày):
  - Change flag: `readFromCassandra = true` (feature flag, rollback được).
  - Monitor: latency p99, error rate, cache hit rate.
  - Nếu ổn → giữ 24h; nếu có vấn đề → rollback flag về `false`.
- **Bước 5: Cutover write path** (1 ngày):
  - Change flag: `writeToMySQL = false` (chỉ ghi Cassandra).
  - Monitor: collision rate, write latency, error rate.
  - Giữ MySQL chạy 1 tuần để rollback nếu cần.
- **Bước 6: Decommission MySQL** (1 tuần sau):
  - Backup MySQL, archive.
  - Drop dual-write code, chỉ giữ Cassandra.
- **Rủi ro & mitigation**:
  - **Data inconsistency**: dual-write có thể lệch nếu 1 DB fail → dùng outbox pattern hoặc transactional outbox.
  - **Performance regression**: Cassandra query pattern khác MySQL → test load trước khi cutover.
  - **Rollback plan**: giữ feature flag, có thể switch back MySQL trong < 1 phút.
- **Timeline tổng**: 2–3 tuần (không downtime, rollback được).

---

### Part C — 2 câu thiết kế hệ thống

**Câu 9 — Thiết kế URL shortener đa region (3 region: SG, US, EU) cho 1B redirect/ngày — vẽ kiến trúc, chọn primary region cho write, giải quyết replication lag cho read, GDPR data residency cho click logs.**

**Ước lượng capacity**:
- 1B redirect/ngày = 11.574 QPS trung bình, peak ×5 = **57.870 QPS** (~58K QPS).
- 100M link mới/ngày = 1.157 QPS write.
- Storage: 100M × 200B = 20GB/ngày = 7,3TB/năm.

**Kiến trúc đa region**:
```
[Client] → [GeoDNS / Route53] → [Region: SG / US / EU]
                                       ↓
                              [CDN Edge (CloudFront)]
                                       ↓
                              [API Gateway + Rate Limiter]
                                       ↓
                              [App Cluster (link-svc)]
                              /                    \
                    [Redis Cluster]          [Cassandra Cluster]
                    (cache, shared)          (primary storage)
                              ↓
                    [Kafka: link.clicks]
                              ↓
                    [Analytics Workers]
                              ↓
                    [Data Warehouse (region-local)]
```

**Chọn primary region cho write**:
- **Option 1: Single-primary (SG)**:
  - Ưu: đơn giản, strong consistency cho write.
  - Nhược: latency cao cho US/EU write (200–300ms), single point of failure.
- **Option 2: Multi-primary (active-active)**:
  - Ưu: latency thấp cho tất cả region, high availability.
  - Nhược: conflict resolution (2 region cùng tạo link), replication lag.
- **Recommendation**: **Single-primary (SG)** cho write, multi-region cho read.
  - Lý do: write hiếm (1.157 QPS), read frequent (11.574 QPS) → tối ưu read latency quan trọng hơn.
  - Write latency 200–300ms chấp nhận được (user không nhạy cảm với write latency bằng read latency).
  - Nếu cần multi-primary: dùng **CRDT** hoặc **last-write-wins** với timestamp, nhưng phức tạp hơn.

**Giải quyết replication lag cho read**:
- **Vấn đề**: write ở SG, read ở US/EU → replication lag 100–500ms → user tạo link ở SG, click ngay ở US → miss.
- **Giải pháp**:
  1. **Cache-aside với TTL ngắn** (5–10s): nếu miss → query local Cassandra replica (có thể stale nhưng vẫn đúng vì mapping bất biến).
  2. **Read-your-writes consistency**: sau khi create, trả về `shortCode` + `originalUrl` → client cache locally, lần đầu click không cần query DB.
  3. **Geo-routing cho read**: DNS route read request đến region gần user nhất, nhưng nếu miss → fallback đến primary region (SG).
  4. **Async replication**: Cassandra multi-region replication (async, eventual consistency) → lag 100–500ms chấp nhận được.

**GDPR data residency cho click logs**:
- **Yêu cầu**: click logs của EU user phải lưu ở EU, không transfer sang US/SG.
- **Giải pháp**:
  1. **Region-local Kafka**: mỗi region có Kafka cluster riêng, click event chỉ ghi vào region-local Kafka.
  2. **Region-local Data Warehouse**: EU click logs → EU warehouse (Frankfurt), US → US, SG → SG.
  3. **Anonymization**: hash IP (không lưu IP thô), remove PII trước khi cross-region transfer (nếu cần global analytics).
  4. **Data contract**: schema Kafka phải ổn định, không chứa PII (chỉ `ip_hash`, `geo`, `referrer`).
  5. **Compliance check**: audit log cho cross-region data transfer, DPO approval.

**Trade-off**:
- Single-primary write: đơn giản nhưng latency cao cho remote write.
- Multi-primary: latency thấp nhưng conflict resolution phức tạp.
- Region-local storage: compliance tốt nhưng chi phí cao (3× infrastructure).

**Failure mode**:
- Primary region (SG) down → write fail, read vẫn OK (cache + replica).
- Cassandra replication lag → stale read, nhưng vẫn đúng (mapping bất biến).
- Kafka region down → click event loss, dùng outbox pattern + retry.

---

**Câu 10 — Thiết kế hệ thống short link cho payment: mỗi giao dịch tạo link thanh toán QR hết hạn 15 phút, anti-replay, link không được đoán được (unguessable), audit trail — tích hợp với bounded context Payment (liên hệ DDD bài 41).**

**Requirements**:
- Functional: tạo link thanh toán cho mỗi giao dịch, hết hạn 15 phút, redirect đến QR page.
- Non-functional: unguessable (không đoán được shortCode), anti-replay (không dùng lại link cũ), audit trail (ai click, khi nào), latency < 100ms.

**Data model**:
```sql
CREATE TABLE payment_links (
    short_code VARCHAR(12) PRIMARY KEY,  -- 12 ký tự Base62 (62^12 ≈ 3.2×10^21, unguessable)
    transaction_id UUID NOT NULL,         -- FK to Payment bounded context
    original_url VARCHAR(500) NOT NULL,   -- QR page URL
    user_id UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,      -- created_at + 15 phút
    is_used BOOLEAN DEFAULT FALSE,        -- anti-replay: đánh dấu đã dùng
    used_at TIMESTAMPTZ,                  -- khi nào được dùng
    ip_hash VARCHAR(64),                  -- audit: ai click (hash IP)
    status VARCHAR(20) DEFAULT 'ACTIVE'   -- ACTIVE, USED, EXPIRED, REVOKED
);

CREATE INDEX idx_payment_links_expires ON payment_links(expires_at);
CREATE INDEX idx_payment_links_transaction ON payment_links(transaction_id);
```

**Short code generation**:
- **Strategy**: **Secure random + Base62** (không dùng auto-increment vì leak thứ tự, không dùng hash vì deterministic).
- **Implementation**:
  ```java
  public String generateShortCode() {
      SecureRandom random = new SecureRandom();
      byte[] bytes = new byte[9]; // 72 bit → 12 ký tự Base62
      random.nextBytes(bytes);
      BigInteger num = new BigInteger(1, bytes);
      return base62Encode(num).padLeft(12, '0'); // 62^12 ≈ 3.2×10^21, unguessable
  }
  ```
- **Unguessable**: 62^12 ≈ 3,2×10²¹ mã → brute-force không khả thi (10⁹ guess/s → 10¹² năm).
- **Anti-collision**: retry với bounded loop (6 lần), nếu fail → throw exception (rất hiếm).

**Anti-replay**:
- **Mechanism**: `is_used` flag, set `true` khi link được dùng lần đầu.
- **Implementation**:
  ```java
  public String resolve(String code, String clientIp) {
      PaymentLink link = repo.findByCode(code);
      if (link == null) throw new NotFoundException();
      
      // Check expiry
      if (link.getExpiresAt().isBefore(Instant.now())) {
          link.setStatus("EXPIRED");
          repo.save(link);
          throw new LinkExpiredException();
      }
      
      // Check replay
      if (link.isUsed()) {
          auditLog.log("REPLAY_ATTEMPT", code, clientIp);
          throw new LinkAlreadyUsedException();
      }
      
      // Mark as used (atomic)
      link.setUsed(true);
      link.setUsedAt(Instant.now());
      link.setIpHash(hashIp(clientIp));
      repo.save(link);
      
      auditLog.log("LINK_USED", code, clientIp, link.getTransactionId());
      return link.getOriginalUrl();
  }
  ```
- **Race condition**: 2 request cùng click link cùng lúc → 1 request succeed, 1 fail (atomic UPDATE với `WHERE is_used = false`).

**Audit trail**:
- **Event**: publish `PaymentLinkUsed` event sau khi link được dùng.
- **Consumer**: ghi vào audit log table (immutable, append-only).
- **Schema**:
  ```sql
  CREATE TABLE payment_link_audit (
      id BIGSERIAL PRIMARY KEY,
      event_type VARCHAR(50),      -- CREATED, USED, EXPIRED, REVOKED, REPLAY_ATTEMPT
      short_code VARCHAR(12),
      transaction_id UUID,
      user_id UUID,
      ip_hash VARCHAR(64),
      occurred_at TIMESTAMPTZ,
      metadata JSONB               -- extra info (user-agent, geo)
  );
  ```

**Tích hợp DDD (bài 41)**:
- **Bounded context**: Payment (aggregate `Transaction`, `PaymentLink`).
- **Aggregate**: `PaymentLink` với invariant:
  - `shortCode` unique, unguessable.
  - `expiresAt` = `createdAt` + 15 phút.
  - `isUsed` = false → true (one-way transition).
- **Domain events**: `PaymentLinkCreated`, `PaymentLinkUsed`, `PaymentLinkExpired`.
- **Integration**: Payment context publish event khi transaction created → Link context subscribe, tạo link.

**Cache strategy**:
- **Redis**: cache link info (TTL 15 phút = expiry time).
- **Invalidation**: khi link được dùng → delete cache key (anti-replay).
- **Stampede protection**: single-flight cho miss.

**Failure mode**:
- DB down → link creation fail, return 503 (payment flow retry).
- Cache down → fallback DB, latency tăng nhưng vẫn OK.
- Replay attack → detect qua `is_used` flag, alert security team.
- Brute-force → rate limit per IP (100 guess/s), block sau 10 lần fail.

**Trade-off**:
- 12 ký tự Base62: unguessable nhưng dài hơn 6 ký tự → UX kém hơn (nhưng payment không cần short).
- Anti-replay strict: 1 link chỉ dùng 1 lần → nếu user refresh page → fail (accept trade-off cho security).
- Audit trail chi tiết: tốn storage nhưng cần cho compliance (PCI-DSS).

---

### Part D — 1 bài tổng hợp

**Câu 11 — Viết design doc 1 trang cho "Short link cho nền tảng e-commerce nội bộ". Chấm theo rubric: có số liệu estimation (30%), trade-off table (30%), failure mode ≥ 5 (30%), còn lại 10% cấu trúc.**

**Design doc mẫu** (1 trang):

---

# Design Doc: Short Link for Internal E-commerce Platform

## Problem

Internal teams (marketing, growth, payment) cần short link cho campaign, order tracking, payment QR. Hiện tại dùng manual Google Sheet → không track được, không scale được, không secure.

## Requirements

- Functional: tạo short link, redirect, track click, revoke link, custom expiry.
- Non-functional: 10M redirect/ngày, 1M link mới/ngày, p99 < 100ms, availability 99.9%, anti-abuse.

## Estimation (30%)

- **QPS**: 10M redirect/ngày = 116 QPS avg, peak ×5 = 580 QPS.
- **Write**: 1M link/ngày = 12 QPS.
- **Storage**: 1M × 200B = 200MB/ngày = 73MB/năm.
- **Bandwidth**: 116 QPS × 1KB = 119KB/s.
- **Cache hit rate target**: 95% → DB chỉ nhận 6 QPS (116 × 5%).

## API

```
POST /api/v1/shorten
  Request: {url, expiresAt?, customCode?}
  Response: {shortCode, shortUrl}

GET /:code
  Response: 302 Location: original_url

DELETE /api/v1/links/:code
  Response: 204 (revoke)
```

## Data Model

```sql
CREATE TABLE url_entries (
    short_code VARCHAR(8) PRIMARY KEY,
    original_url VARCHAR(500) NOT NULL,
    user_id UUID,
    created_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    is_active BOOLEAN DEFAULT true,
    click_count BIGINT DEFAULT 0
);

CREATE TABLE click_events (
    id BIGSERIAL PRIMARY KEY,
    short_code VARCHAR(8),
    clicked_at TIMESTAMPTZ,
    ip_hash VARCHAR(64),
    referrer VARCHAR(200),
    user_agent VARCHAR(500)
);
```

## Architecture

```
[Client] → [CDN] → [API Gateway] → [link-svc] → [Redis Cache]
                                              ↓
                                         [PostgreSQL Primary]
                                              ↓
                                         [Read Replica]
                                              ↓
                                         [Kafka: link.clicks]
                                              ↓
                                         [Analytics Workers]
```

## Trade-offs (30%)

| Decision | Option A | Option B | Choice | Reason |
|---|---|---|---|---|
| ID generation | Auto-increment | Hash truncate | Hash truncate | Stateless, phân tán được, dedupe tự nhiên |
| DB | MySQL | PostgreSQL | PostgreSQL | Better JSON support, better indexing |
| Cache | Local LRU | Redis shared | Redis shared | Hit rate cao, invalidate tập trung |
| Redirect | 301 | 302 | 302 | Cần analytics, revoke được |
| Dedupe | Unique URL | Allow duplicate | Allow duplicate | Write nhanh, tracking theo ngữ cảnh |

## Failure Modes (30%)

1. **Code collision**: hash truncate tạo mã trùng → retry với salt (bounded 6 lần).
2. **Cache stampede**: nhiều request miss cùng lúc → single-flight + jitter TTL.
3. **DB failover**: primary down → replica promotion (Patroni), cache serve stale vẫn đúng.
4. **Hot link viral**: 1 link = 10K QPS → CDN cache + Redis + rate limit.
5. **Spam/malware**: abuse link → Safe Browsing API + rate limit per user/IP.
6. **Analytics data loss**: fire-and-forget mất event → outbox pattern + idempotent consumer.
7. **Link expiry race**: click đến đúng lúc expire → check `expires_at` trong cache value.

## Roadmap

- Phase 1 (1 tháng): MVP với PostgreSQL + Redis, 302 redirect, basic analytics.
- Phase 2 (2 tháng): custom domain, link expiry, revoke, abuse detection.
- Phase 3 (3 tháng): multi-region, advanced analytics dashboard, A/B testing.

---

**Rubric chấm**:
- Estimation (30%): ✅ có QPS, storage, bandwidth, cache hit rate.
- Trade-off table (30%): ✅ 5 decisions với option A/B, choice, reason.
- Failure mode ≥ 5 (30%): ✅ 7 failure modes với mitigation.
- Cấu trúc (10%): ✅ problem → requirements → estimation → API → data model → architecture → trade-offs → failure → roadmap.

**Điểm**: 10/10.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — Xây URL Shortener với 3 chiến lược ID (Java 17, ~45–60 phút)

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng requirement:**

1. **Hoàn thành Base62Codec (encode/decode):**
   ```java
   class Base62Codec {
       private static final String ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
       private static final int BASE = 62;
       
       public static String encode(long num) {
           if (num == 0) return "0";
           StringBuilder sb = new StringBuilder();
           while (num > 0) {
               sb.append(ALPHABET.charAt((int)(num % BASE)));
               num /= BASE;
           }
           return sb.reverse().toString();
       }
       
       public static long decode(String s) {
           long num = 0;
           for (int i = 0; i < s.length(); i++) {
               int idx = ALPHABET.indexOf(s.charAt(i));
               if (idx < 0) throw new IllegalArgumentException("bad char: " + s.charAt(i));
               num = num * BASE + idx;
           }
           return num;
       }
   }
   ```

2. **Implement HashStrategy với retry:**
   ```java
   class HashStrategy implements IdStrategy {
       private final Set<String> used = new HashSet<>();
       int collisions = 0;
       
       @Override
       public String next(String url) {
           for (int attempt = 0; attempt < 6; attempt++) {
               String input = attempt == 0 ? url : url + "#" + attempt;
               String code = sha256Base62(input, 6);
               if (used.add(code)) return code; // add returns false if already present
               collisions++;
           }
           throw new IllegalStateException("cannot find unique code for " + url);
       }
       
       private String sha256Base62(String input, int len) {
           try {
               MessageDigest md = MessageDigest.getInstance("SHA-256");
               byte[] digest = md.digest(input.getBytes(StandardCharsets.UTF_8));
               long v = 0;
               for (int i = 0; i < 6; i++) v = (v << 8) | (digest[i] & 0xFFL);
               String enc = Base62Codec.encode(v);
               return enc.length() >= len ? enc.substring(enc.length() - len)
                       : String.format("%" + len + "s", enc).replace(' ', '0');
           } catch (NoSuchAlgorithmException e) {
               throw new IllegalStateException(e);
           }
       }
   }
   ```

3. **Đo collision rate với 100K URL ngẫu nhiên:**
   ```java
   HashStrategy hs = new HashStrategy();
   long t0 = System.nanoTime();
   for (int i = 0; i < 100_000; i++) {
       hs.next("https://shop.example.com/p/" + i);
   }
   long ms = (System.nanoTime() - t0) / 1_000_000;
   System.out.printf("collisions=%d, time=%dms, throughput=%d ops/s%n",
       hs.collisions, ms, 100_000 * 1000 / Math.max(ms, 1));
   ```
   - **Expected**: collisions ≈ 0–3 (lý thuyết: n²/2N = 10¹⁰ / 1,136×10¹¹ ≈ 0,09).

4. **Benchmark 3 strategy:**
   ```java
   // Auto-increment
   AutoIncrementStrategy auto = new AutoIncrementStrategy();
   long t0 = System.nanoTime();
   for (int i = 0; i < 100_000; i++) auto.next("https://a.com/" + i);
   long autoMs = (System.nanoTime() - t0) / 1_000_000;
   
   // Hash
   HashStrategy hash = new HashStrategy();
   t0 = System.nanoTime();
   for (int i = 0; i < 100_000; i++) hash.next("https://a.com/" + i);
   long hashMs = (System.nanoTime() - t0) / 1_000_000;
   
   // Pre-generated
   PreGeneratedStrategy pre = new PreGeneratedStrategy();
   t0 = System.nanoTime();
   for (int i = 0; i < 100_000; i++) pre.next("https://a.com/" + i);
   long preMs = (System.nanoTime() - t0) / 1_000_000;
   
   System.out.printf("auto=%dms, hash=%dms, pre=%dms%n", autoMs, hashMs, preMs);
   ```

5. **TokenBucket rate limit:**
   ```java
   class TokenBucket {
       private final Deque<Long> window = new ArrayDeque<>();
       private final int maxRequests;
       private final long windowMs;
       
       TokenBucket(int maxRequests, long windowMs) {
           this.maxRequests = maxRequests;
           this.windowMs = windowMs;
       }
       
       public synchronized boolean allow() {
           long now = System.currentTimeMillis();
           while (!window.isEmpty() && now - window.peekFirst() > windowMs) {
               window.pollFirst();
           }
           if (window.size() >= maxRequests) return false;
           window.addLast(now);
           return true;
       }
       
       public synchronized boolean allowAfter(long delayMs) {
           try { Thread.sleep(delayMs); } catch (InterruptedException e) {}
           return allow();
       }
   }
   ```

**Test cases:**
```java
// Base62 round-trip
assertEquals(12345, Base62Codec.decode(Base62Codec.encode(12345)));
assertEquals(0, Base62Codec.decode(Base62Codec.encode(0)));
assertEquals(61, Base62Codec.decode(Base62Codec.encode(61)));

// Hash strategy
HashStrategy hs = new HashStrategy();
assertEquals(6, hs.next("https://a.com/x").length());
assertTrue(hs.collisions <= 3); // với 100K URL

// Token bucket
TokenBucket tb = new TokenBucket(10, 1000);
for (int i = 0; i < 10; i++) assertTrue(tb.allow());
assertFalse(tb.allow()); // lần thứ 11
assertTrue(tb.allowAfter(1000)); // sau 1s
```

**Rubric chấm:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional**: Base62 round-trip đúng, hash retry hoạt động, rate limit chặn đúng | ✅ Tất cả test xanh | ❌ Test fail, round-trip sai |
| **Performance**: benchmark in ra console, so sánh 3 strategy | ✅ Có bảng so sánh ops/ms | ❌ Không benchmark |
| **Code quality**: code sạch, có comment, không hardcode | ✅ Dễ đọc, có giải thích | ❌ Code rối, magic number |
| **Extension**: thêm expiry, check `resolve` trả null khi hết hạn | ✅ Có TTL check | ❌ Không làm extension |

**Điểm**: 10/10 nếu tất cả test xanh + benchmark + extension.

---

### Lab 2 — Read path với cache nhiều tầng & 302 tracking (TypeScript/Node.js, ~40–55 phút)

**Ước lượng thời gian: 40–55 phút.**

**Gợi ý lời giải từng requirement:**

1. **LruTtlCache với jitter:**
   ```typescript
   class LruTtlCache {
     private cache = new Map<string, {url: string, expiresAt: number}>();
     private readonly maxSize: number;
     private readonly defaultTtlMs: number;
     
     constructor(maxSize = 10_000, defaultTtlMs = 5 * 60 * 1000) {
       this.maxSize = maxSize;
       this.defaultTtlMs = defaultTtlMs;
     }
     
     get(code: string): string | undefined {
       const entry = this.cache.get(code);
       if (!entry) return undefined;
       if (Date.now() > entry.expiresAt) {
         this.cache.delete(code); // expired
         return undefined;
       }
       // Move to end (most recently used)
       this.cache.delete(code);
       this.cache.set(code, entry);
       return entry.url;
     }
     
     set(code: string, url: string): void {
       if (this.cache.size >= this.maxSize) {
         // Delete oldest (first key)
         const firstKey = this.cache.keys().next().value;
         this.cache.delete(firstKey);
       }
       const jitter = this.defaultTtlMs * 0.1 * (Math.random() * 2 - 1); // ±10%
       const ttlMs = this.defaultTtlMs + jitter;
       this.cache.set(code, {url, expiresAt: Date.now() + ttlMs});
     }
   }
   ```

2. **Cache-aside + single-flight:**
   ```typescript
   const inFlight = new Map<string, Promise<string>>();
   
   app.get("/:code", async (req, res) => {
     const code = req.params.code;
     
     // Rate limit (token bucket per IP)
     if (!rateLimiter.allow(req.ip)) {
       return res.status(429).json({error: "rate limit exceeded"});
     }
     
     // Cache hit
     const cachedUrl = cache.get(code);
     if (cachedUrl) {
       metrics.cacheHits++;
       setImmediate(() => clickQueue.push({code, ts: Date.now(), ref: req.headers.referer}));
       return res.redirect(302, cachedUrl);
     }
     
     // Cache miss
     metrics.cacheMisses++;
     
     // Single-flight: nếu đang có request khác cùng miss key này → chờ
     if (inFlight.has(code)) {
       const url = await inFlight.get(code)!;
       return res.redirect(302, url);
     }
     
     // Query DB
     const queryPromise = (async () => {
       const url = await db.queryUrl(code);
       if (!url) throw new NotFoundException();
       cache.set(code, url);
       return url;
     })();
     
     inFlight.set(code, queryPromise);
     try {
       const url = await queryPromise;
       setImmediate(() => clickQueue.push({code, ts: Date.now(), ref: req.headers.referer}));
       res.redirect(302, url);
     } catch (e) {
       res.status(404).json({error: "not found"});
     } finally {
       inFlight.delete(code);
     }
   });
   ```

3. **Metrics endpoint:**
   ```typescript
   const metrics = {cacheHits: 0, cacheMisses: 0, p99Ms: 0};
   const latencies: number[] = [];
   
   app.get("/metrics", (req, res) => {
     const hitRate = metrics.cacheHits / (metrics.cacheHits + metrics.cacheMisses) || 0;
     res.json({
       cacheHitRate: hitRate.toFixed(4),
       cacheHits: metrics.cacheHits,
       cacheMisses: metrics.cacheMisses,
       p99Ms: metrics.p99Ms
     });
   });
   ```

4. **Test cases:**
   ```typescript
   // Cold cache: miss → populate
   const url1 = await request(app).get("/abc123");
   expect(url1.status).toBe(302);
   expect(cache.get("abc123")).toBeDefined();
   
   // Warm cache: hit < 1ms
   const t0 = Date.now();
   await request(app).get("/abc123");
   const t1 = Date.now();
   expect(t1 - t0).toBeLessThan(1);
   
   // Expired key: miss → repopulate
   cache.set("xyz", "https://old.com", Date.now() - 1000); // expired
   const url2 = await request(app).get("/xyz");
   expect(url2.status).toBe(302);
   expect(url2.headers.location).toBe("https://new.com");
   
   // Single-flight: 100 concurrent miss → DB query 1 lần
   let dbQueryCount = 0;
   db.queryUrl = async (code) => {
     dbQueryCount++;
     await sleep(100);
     return "https://example.com";
   };
   await Promise.all(Array(100).fill(0).map(() => request(app).get("/newcode")));
   expect(dbQueryCount).toBe(1);
   ```

5. **Load test:**
   ```bash
   npx autocannon -c 100 -d 10 http://localhost:3000/aB3xY9
   ```
   - **Expected**: hit rate > 90%, p99 < 10ms.

**Rubric chấm:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional**: cache hit/miss/expired đúng, single-flight hoạt động | ✅ 4 test pass | ❌ Test fail, single-flight không hoạt động |
| **Performance**: p99 giảm ≥ 5× sau khi bật cache | ✅ p99 trước 50ms, sau < 10ms | ❌ p99 không cải thiện |
| **Code quality**: code sạch, có error handling, không block response | ✅ Dễ đọc, có comment | ❌ Code rối, block response |
| **Extension**: mô phỏng CDN với `Cache-Control` header | ✅ Có header, giải thích 301 vs 302 | ❌ Không làm extension |

**Điểm**: 10/10 nếu 4 test pass + p99 giảm ≥ 5× + extension.

---

### Lab 3 — Đối phó hot link & phân phối ID (Java 17, ~30–45 phút)

**Ước lượng thời gian: 30–45 phút.**

**Gợi ý lời giải từng requirement:**

1. **Ước lượng cache size cho hot set:**
   - Hot link 20K QPS, DB chỉ 500 QPS → hit rate cần ≥ 97,5%.
   - Hot set = 1 link → 1 entry Redis = đủ.
   - Cache size = 1 entry × 200B = 200B (rất nhỏ).
   - **Kết luận**: không cần cache lớn, chỉ cần 1 entry cho hot link.

2. **HiLoIdGenerator + test concurrency:**
   ```java
   class HiLoIdGenerator {
       private long lo, hi;
       private final long step = 1000;
       private final AtomicLong dbSequence = new AtomicLong(0);
       
       public synchronized long next() {
           if (lo >= hi) fetchNewBlock();
           return hi * step + (lo++);
       }
       
       private void fetchNewBlock() {
           hi = dbSequence.getAndIncrement();
           lo = 0;
       }
   }
   
   // Test concurrency
   HiLoIdGenerator gen = new HiLoIdGenerator();
   Set<Long> ids = ConcurrentHashMap.newKeySet();
   int numThreads = 100;
   int idsPerThread = 1000;
   
   ExecutorService executor = Executors.newFixedThreadPool(numThreads);
   CountDownLatch latch = new CountDownLatch(numThreads);
   
   for (int i = 0; i < numThreads; i++) {
       executor.submit(() -> {
           for (int j = 0; j < idsPerThread; j++) {
               ids.add(gen.next());
           }
           latch.countDown();
       });
   }
   
   latch.await();
   executor.shutdown();
   
   assertEquals(numThreads * idsPerThread, ids.size()); // 0 trùng
   ```

3. **Sequence diagram failure khi Redis down:**
   ```mermaid
   sequenceDiagram
       participant C as Client
       participant S as link-svc
       participant CB as CircuitBreaker
       participant R as Redis
       participant DB as DB Replica
       
       C->>S: GET /abc123
       S->>CB: check state
       CB-->>S: OPEN (Redis down)
       S->>DB: SELECT by code
       DB-->>S: original_url
       S->>S: app LRU cache.put(code, url)
       S-->>C: 302 Location
       Note over S,DB: fallback: DB replica + app LRU
   ```

4. **Runbook:**
   ```bash
   [ ] Redis down? -> circuit breaker OPEN: read path chuyển sang DB replica + app LRU
   [ ] DB replica quá tải? -> bật 429 cho create, giữ redirect qua cache cũ (stale vẫn đúng)
   [ ] Hot link 20K QPS? -> CDN rule: cache 60s tại edge, origin chỉ nhận miss
   [ ] Stampede sau khi Redis hồi? -> jitter TTL + single-flight, không warm toàn bộ 1 lần
   [ ] Sau sự cố: review error budget đã tiêu (99.99% tháng này còn bao nhiêu?)
   ```

**Rubric chấm:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional**: HiLo generator không trùng ID (100 thread) | ✅ 0 trùng | ❌ Có trùng ID |
| **Design**: có sequence diagram failure | ✅ Diagram rõ ràng | ❌ Không có diagram |
| **Runbook**: có checklist xử lý sự cố | ✅ 5 items | ❌ Không có runbook |
| **Explanation**: giải thích trade-off AP cho read path | ✅ Stale OK, ghi không được mất | ❌ Không giải thích |

**Điểm**: 10/10 nếu test concurrency pass + diagram + runbook + explanation.

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — URL Shortener với 3 chiến lược ID (Java 17) | Cơ bản, tự viết Base62 + hash retry | **45–60 phút** | 15' Base62Codec, 15' HashStrategy + retry, 10' benchmark, 5–20' test + extension |
| **Lab 2** — Read path với cache nhiều tầng (TypeScript) | Trung cấp, gần production | **40–55 phút** | 15' LruTtlCache + jitter, 15' cache-aside + single-flight, 10' metrics + load test, 0–15' extension |
| **Lab 3** — Hot link + HiLo allocator (Java 17) | Gần production, concurrency | **30–45 phút** | 10' ước lượng cache size, 15' HiLo + concurrency test, 5–10' diagram + runbook, 0–10' extension |
| **Tổng 3 lab** | — | **2–3 giờ** | khớp với "code lab 50'" mở rộng của Part 1 (làm tuần tự 2 buổi) |

Ước lượng cho Part 12 (assessment): **35–45 phút** cho 11 câu (đọc câu 5' + hiểu biết 10' + tình huống 10' + thiết kế 10' + tổng hợp 5–10').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | URL shortener về bản chất là dịch vụ gì? | Key-value mapping service với read/write asymmetric (10:1), bản chất là bijection giữa không gian nhỏ (6 ký tự) và lớn (URL vài trăm byte). |
| **Q2** | 62^6 bằng bao nhiêu và ý nghĩa? | 56.800.235.584 ≈ 56,8 tỷ mã — dư cho ~15,6 năm ở 10M link/ngày (36,5 tỷ < 56,8 tỷ). |
| **Q3** | Birthday bound là gì trong context hash truncate? | Xác suất ≥1 collision ≈ 1 − e^(−n²/2N); ngưỡng 50% ở n ≈ √(2N ln2) ≈ 280.610 mã; tại 1M: 99,985% nhưng mỗi insert chỉ 1,76×10⁻⁵ → retry là đủ (đo 1M: 13 retry). |
| **Q4** | 301 khác 302 thế nào? | 301 cache vĩnh viễn bởi browser (mất analytics, không revoke được), 302 không cache (track được mỗi click) — theo RFC 7231. |
| **Q5** | Cache stampede và 2 cách chống? | Nhiều request miss cùng lúc khi TTL hết; dùng single-flight/lock + jitter TTL. |
| **Q6** | Vì sao read path có thể chấp nhận stale? | Mapping bất biến (idempotent) — stale vẫn trả về đúng URL; ngoại lệ: revoke (`is_active=false`) bắt buộc invalidate chủ động. |
| **Q7** | Hot-key link viral xử lý thế nào? | CDN/edge cache → app cache → DB với replica; bật rate limit; cần hit ≥ 97,5% nếu origin chỉ nhận 500/20.000 QPS. |
| **Q8** | Click event nên ghi thế nào? | Async fire-and-forget qua queue (Kafka/outbox) → rollup, không ghi đồng bộ DB (100M click/ngày sẽ bóp nghẹt primary). |
| **Q9** | DDD aggregate của URL shortener? | `UrlEntry` (shortCode unique invariant, bất biến) + domain event `LinkClicked` — như đã dựng ở bài 41. |
| **Q10** | Khi nào dùng auto-increment Base62 thay vì hash? | Khi không lo leak thứ tự, đơn node/ít node, cần không-collision tuyệt đối (không chấp nhận retry). |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Ước lượng được QPS/storage/bandwidth**: 100M redirect/ngày = 1.157 QPS avg, peak 5.787 QPS; 10M link/ngày × 200B = 2GB/ngày = 0,73TB/năm; bandwidth 1,19MB/s.
- ☑ **Giải thích 3 ID strategy và chọn 1**: auto-increment (đơn giản, leak thứ tự), hash truncate (stateless, collision retry), pre-generated (tách khỏi request path); chọn hash truncate cho multi-region, không lo leak thứ tự.
- ☑ **Vẽ 2 sequence diagram không nhìn bài**: write path (POST /shorten → validate → generate ID → INSERT → 201), read path (GET /:code → cache → DB → 302 + async click event).
- ☑ **Kể ≥5 failure mode**: collision, sequence hotspot, cache stampede, DB failover, link expiry race, spam/malware, amplification DDoS, analytics data loss, 301 browser-cache nuốt click.
- ☑ **Hoàn thành Lab 1 & Lab 2**: 6/6 test Lab 1, 4/4 test Lab 2, p99 giảm ≥ 5×.
- ☑ **Viết design doc 1 trang theo rubric**: có estimation (30%), trade-off table (30%), failure mode ≥ 5 (30%), cấu trúc (10%).

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **500K thiết bị bấm cùng short link trong 2 phút → hệ thống sụp ở đâu trước tiên?** → Không phải CPU, không phải code viết link → sụp ở **DB** (nếu không cache) hoặc **Redis single node** (nếu hot-key không distribute được). Bottleneck là ô đỏ (MASTER) trong Diagram 1.
- **1.2K QPS × 1KB = 1.2MB/s — con số rất nhỏ, vậy tại sao vẫn cần cache?** → Cache ở đây không tối ưu bandwidth, mà tối ưu (a) p99 latency (LRU ~2µs vs DB ~20ms), (b) tải DB (95% hit → chỉ 58 QPS chạm DB), (c) chi phí DB (point-query đắt hơn cache hit).

---

*Answer key tạo cho Lesson 42 — không sửa file HTML gốc.*
