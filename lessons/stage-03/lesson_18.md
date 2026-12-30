# Lesson 18: Caching Patterns — Redis, Memcached và CDN: Ba Lớp Phủ Nền Cho Hệ Thống Tốc Độ Cao

**Stage 3 | Caching | Lesson 18**

> *"Có hai vấn đề khó trong khoa học máy tính: cache invalidation, naming things, và off-by-one errors."* — trích dẫn lan truyền (Jerry Weinberg / Phil Karlton). Bài này giải quyết vế đầu tiên ở mức độ *nền tảng*: làm sao dựng cache cho đúng, để Bài 19 đi sâu vào việc xóa cache cho đúng.

---

## PART 1 – Learning Objectives

### Tên bài
Caching Patterns: Redis, Memcached và CDN — Ba lớp phủ nền cho hệ thống tốc độ cao.

### Module
Caching (Stage 03) — Lesson 18.

### Objectives
Sau bài học, bạn có thể:

1. Mô tả được **kiến trúc 3 lớp cache** (CDN → in-process/application → distributed cache Redis/Memcached → DB) và data flow của một request xuyên qua các lớp đó.
2. Viết được code **cache-aside (lazy loading)** bằng Java 17 (Spring Boot 3 + Lettuce/`StringRedisTemplate`) và TypeScript (ioredis) — chạy được, có fallback khi Redis chết.
3. Phân biệt **Redis vs Memcached** theo data model, persistence, pub/sub, cluster, latency, use-case — chọn bằng data chứ không bằng trend.
4. Giải thích **CDN caching**: edge cache, TTL, `Cache-Control` headers (RFC 9111), purge/invalidation, signed URLs.
5. Nhận diện và xử lý **cache stampede, thundering herd, cache penetration, avalanche, hot key, cold start**.
6. Đọc được **hit ratio, p99 latency**, và quyết định TTL/eviction policy theo SLA của bài toán.

### Prerequisites
- **Bài 17 (Database Transactions and ACID Properties):** đã hiểu consistency vs performance, transaction isolation.
- HTTP caching cơ bản, REST API, basic Docker (`docker run redis`).
- Nên đã học lesson về database indexing (Bài 15) — cache là "index của tầng ứng dụng".

### Estimated time
75–90 phút (đọc lý thuyết 35' + code lab 40' + assessment 15').

### Liên hệ bài trước / bài sau
- **Bài trước (lesson_17):** DB transaction ACID là *"đúng nhưng chậm"* — mỗi `SELECT` trả về dữ liệu đã được isolation level cam kết. Cache là *"nhanh nhưng có thể sai (stale)"*. Mâu thuẫn **đúng-vs-nhanh** này chính là trục của cả Stage 03.
- **Bài sau (lesson_19 — Cache Invalidation Strategies and Pitfalls):** đi sâu *"khi nào xóa cache"* — write-through vs write-behind, event-driven invalidation, dual-write problem, "who deletes the cache".

---

## PART 2 – Problem First

### Tình huống: Flash-sale Black Friday

Bạn là backend engineer cho một sàn e-commerce. Endpoint:

```
GET /api/products/{id}
```

Hiện tại **mỗi request** đều chạy `SELECT ... FROM products WHERE id = $1` trên PostgreSQL. Trong ngày flash-sale:

| Metric | Giá trị hiện tại | Yêu cầu |
|---|---|---|
| Traffic | 12.000 req/s | giữ nguyên |
| p99 latency | 180 ms | **< 20 ms** |
| DB CPU | 85%, connection pool sắp exhausted | DB nhận **< 5%** traffic đọc |

Phân tích nhanh: 95% request đọc **cùng một tập khoảng 200 sản phẩm hot** trong 10 giây đầu của flash-sale. Mỗi lần tính lại `SELECT` là tốn 40–150ms CPU + I/O trên DB — trong khi kết quả **không đổi** trong hàng chục giây.

### Câu hỏi mở đầu (Socratic)

> *"Nếu 95% request đọc cùng 1 sản phẩm trong 10 giây, bạn nên tính lại kết quả 12.000 lần/giây, hay lưu kết quả 1 lần rồi đọc 11.999 lần còn lại? Cái giá của việc lưu đó là gì — và làm sao để biết khi nào giá trị lưu đã cũ?"*

Ba câu hỏi con bắt buộc phải trả lời trước khi viết code:
1. **Cái gì được chia sẻ?** — Khi 1000 request cùng đọc `product:42`, họ cần *cùng một giá trị*. Đó là tiền đề để gộp 1000 phép tính thành 1.
2. **Cái gì bị đánh đổi?** — Bộ nhớ (RAM cho bản sao) + **sai số** (stale window TTL giây). Bạn mua thời gian bằng *độ chính xác theo thời gian*.
3. **Khi nào bản sao hết giá trị?** — TTL, invalidation event, hay version — và điều gì xảy ra khi bạn *quên* việc đó (đó là Lesson 19).

### Liên hệ bài 17

ACID đảm bảo dữ liệu **đúng tại thời điểm commit**. Cache đặt ra một câu hỏi mà transaction không trả lời được: *"Làm sao 10.000 client đọc được cùng một snapshot đúng, mà không phải 10.000 lần query?"* Câu trả lời là **copy có kiểm soát** — và toàn bộ phần sau của bài học là về *kiểm soát* đó: TTL, eviction, invalidation, fallback.

---

## PART 3 – Runnable Code First

### Code mẫu A — TypeScript/Node.js + ioredis (cache-aside product API)

**Cách chạy:**

```bash
# 1. Redis trên máy local
docker run -d --name redis-l18 -p 6379:6379 redis:7-alpine

# 2. Cài dependencies (thư mục lab)
npm init -y && npm i ioredis tsx typescript @types/node

# 3. Chạy benchmark
npx tsx product-cache.ts
```

**Source — `product-cache.ts`:**

```typescript
import Redis from "ioredis";

// ---------- Redis client (graceful degradation: không crash khi Redis chết) ----------
const redis = new Redis({
  host: "127.0.0.1",
  port: 6379,
  lazyConnect: true,
  maxRetriesPerRequest: 1,     // sau 1 lần retry失败 -> ném lỗi, caller fallback DB
  enableOfflineQueue: false,   // không xếp hàng lệnh khi Redis mất kết nối
});
redis.on("error", (e) => console.warn("[redis]", e.message));

// ---------- Mock DB: mỗi query tốn ~40ms (mô phỏng SELECT thật) ----------
interface Product { id: number; name: string; price: number; stock: number; }
const DB: Record<string, Product> = {
  "1": { id: 1, name: "Áo thun Cotton 320gsm", price: 199_000, stock: 500 },
  "2": { id: 2, name: "Giày chạy bộ UltraBoost", price: 2_490_000, stock: 42 },
  "3": { id: 3, name: "Tai nghe ANC Pro", price: 1_890_000, stock: 0 },
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function dbGetProduct(id: string): Promise<Product | null> {
  await sleep(40); // giả lập I/O DB
  return DB[id] ?? null;
}

// ---------- Cache-aside: app điều khiển toàn bộ luồng ----------
async function getProduct(id: string): Promise<Product | null> {
  const key = `product:${id}`;
  const t0 = performance.now();

  // Bước 1: thử đọc cache
  try {
    const cached = await redis.get(key);
    if (cached !== null) {
      const ms = (performance.now() - t0).toFixed(1);
      if (cached === "NULL") {
        console.log(`  [NEG ] HIT  -> ${ms}ms (id không tồn tại, đã negative-cache)`);
        return null;
      }
      console.log(`  [HIT ]      -> ${ms}ms`);
      return JSON.parse(cached) as Product;
    }
  } catch (err) {
    // Bước 2a: Redis down -> graceful degradation, vẫn trả data từ DB
    console.warn(`  [WARN] Redis lỗi: ${(err as Error).message} -> fallback DB`);
  }

  // Bước 2b: MISS -> load source of truth
  const tDb = performance.now();
  const product = await dbGetProduct(id);
  const dbMs = (performance.now() - tDb).toFixed(1);

  // Bước 3: ghi lại cache (không chặn response quá lâu — trong code thật có thể fire-and-forget)
  try {
    if (product) {
      await redis.set(key, JSON.stringify(product), "EX", 60); // TTL 60s
    } else {
      await redis.set(key, "NULL", "EX", 30); // negative caching 30s chống penetration
    }
  } catch { /* cache ghi lỗi không được phép làm request fail */ }

  console.log(`  [MISS] DB ${dbMs}ms, set TTL ${product ? 60 : 30}s`);
  return product;
}

// ---------- Benchmark 1000 request: 95% lặp lại id hot, 5% random ----------
async function benchmark() {
  const latencies: number[] = [];
  let hits = 0, misses = 0;

  for (let i = 0; i < 1000; i++) {
    // 95% đọc id=1,2 (hot); 5% id random có thể không tồn tại (penetration)
    const id = i % 20 === 19 ? String(9999) : (i % 2 === 0 ? "1" : "2");
    const t = performance.now();
    await getProduct(id);
    latencies.push(performance.now() - t);
    // phân loại HIT/MISS theo latency: <10ms gần như chắc chắn HIT/NEG
    if (latencies[i] < 10) hits++; else misses++;
  }

  const sorted = [...latencies].sort((a, b) => a - b);
  const p = (q: number) => sorted[Math.floor((q / 100) * sorted.length)].toFixed(1);
  console.log(`\n=== Kết quả sau 1000 req ===`);
  console.log(`hit ratio: ${((hits / 1000) * 100).toFixed(1)}%  (HIT=${hits}, MISS=${misses})`);
  console.log(`p50: ${p(50)}ms   p99: ${p(99)}ms`);
}

async function main() {
  try {
    await redis.connect();   // lazyConnect: chờ socket sẵn sàng trước khi benchmark
  } catch (e) {
    console.warn("[redis] không kết nối được, fallback DB:", (e as Error).message);
  }
  await benchmark();
  await redis.quit();
}
main();
```

**Expected output (minh họa — bạn phải tự chạy để verify số liệu trên máy mình):**

```
  [MISS] DB 41.2ms, set TTL 60s
  [HIT ]      -> 0.6ms
  [HIT ]      -> 0.5ms
  [NEG ] HIT  -> 0.7ms (id không tồn tại, đã negative-cache)
  ...
=== Kết quả sau 1000 req ===
hit ratio: 96.4%  (HIT=964, MISS=36)
p50: 0.7ms   p99: 44.1ms (cold misses)
```

**Giải thích từng bước:**
1. **Key naming `product:{id}`** — namespace theo loại object, đủ thông tin để invalidate theo pattern (`SCAN product:*`), tránh va key với dữ liệu khác. Đây là "tên biến" của cache; Bài 19 sẽ nói tại sao tên sai = bug âm thầm.
2. **TTL 60s** — cửa sổ stale tối đa 60 giây. Chọn theo SLA business: giá thay đổi 60s có chấp nhận được không?
3. **`JSON.stringify/parse`** — cache lưu *serialized value*, không lưu object. Trade-off: schema phải ổn định; field thứ tự đổi có thể làm key hash đổi (xem Failure #7).
4. **Fallback khi Redis down** (`try/catch` quanh `redis.get`) — cache là *tăng tốc*, không phải *điều kiện tiên quyết*. App phải chạy được khi cache chết: graceful degradation.
5. **Negative caching (`"NULL"`)** — id không tồn tại cũng được cache 30s, chặn cache penetration (xem PART 8).

### Code mẫu B — Java 17 / Spring Boot 3 + Lettuce

**Cách chạy:** Spring Boot 3.x, JDK 17, Redis chạy local (docker như trên).

```java
// src/main/java/com/example/cache/ProductService.java
package com.example.cache;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;

@Service
public class ProductService {
    private static final Logger log = LoggerFactory.getLogger(ProductService.class);
    private static final String KEY_PREFIX = "product:";
    private static final Duration TTL = Duration.ofSeconds(60);

    private final StringRedisTemplate redis;   // Lettuce connection pool mặc định
    private final ProductRepository repo;       // JPA/ JDBC repository
    private final ObjectMapper mapper = new ObjectMapper();

    public ProductService(StringRedisTemplate redis, ProductRepository repo) {
        this.redis = redis;
        this.repo = repo;
    }

    /** Cache-aside viết tay để lộ internals (so với @Cacheable — xem phần so sánh dưới). */
    public Product getProduct(long id) {
        String key = KEY_PREFIX + id;
        long t0 = System.nanoTime();

        // 1) Thử đọc cache
        String cached = null;
        try {
            cached = redis.opsForValue().get(key);
        } catch (Exception e) {
            log.warn("Redis lỗi, fallback DB: {}", e.getMessage()); // graceful degradation
        }
        if (cached != null) {
            log.info("HIT {} in {:.1f}ms", key, (System.nanoTime() - t0) / 1e6);
            try {
                return mapper.readValue(cached, Product.class);
            } catch (JsonProcessingException e) {
                log.error("Serialization bug, coi như MISS: {}", e.getMessage());
            }
        }

        // 2) MISS -> load từ DB (source of truth)
        Product product = repo.findById(id).orElse(null);
        long dbMs = (System.nanoTime() - t0) / 1_000_000;

        // 3) Ghi cache — TTL có jitter ±10% chống stampede
        try {
            if (product != null) {
                long ttlWithJitter = 60_000 + (long) (Math.random() * 12_000 - 6_000);
                redis.opsForValue().set(key, mapper.writeValueAsString(product),
                        Duration.ofMillis(ttlWithJitter));
            } else {
                redis.opsForValue().set(key, "NULL", Duration.ofSeconds(30)); // negative
            }
        } catch (Exception e) {
            log.warn("Không ghi được cache (không block response): {}", e.getMessage());
        }

        log.info("MISS {} -> DB {}ms", key, dbMs);
        return product;
    }
}
```

**Cách kiểm chứng:**

```bash
# 1) Xem lệnh Redis thực tế khi app chạy
redis-cli MONITOR
# ->看到 "get" "product:1", "set" "product:1" ... "ex" "66"

# 2) Xem TTL đếm ngược
redis-cli TTL product:1
# -> 58 (giây còn lại)

# 3) Đo hit ratio qua INFO stats
redis-cli INFO stats | grep keyspace
# -> keyspace_hits:964 / keyspace_misses:36  => hit ratio = hits/(hits+misses)

# 4) Fault injection: dừng Redis giữa chừng -> app vẫn trả data (fallback DB), log WARN
docker stop redis-l18
```

**Tại sao viết tay thay vì `@Cacheable`?** `@Cacheable(cacheNames="products", key="#id")` ngắn hơn nhiều, nhưng: (1) bạn không thấy được RETRY/fallback semantics khi Redis chết (Spring Cache mặc định ném异常 ra ngoài), (2) khó thêm negative caching, (3) khó đo HIT/MISS per-call. **Senior rule:** dùng `@Cacheable` cho đường đơn giản, viết tay khi cần kiểm soát degradation — và luôn biết *cái gì* framework đang giấu.

---

## PART 4 – First Principles Explanation

### Bản chất: đổi bộ nhớ lấy thời gian

Cache dựa trên bất biến **memoization**: *"tính toán lại tốn kém hơn đọc một bản sao"*. Không có gì thần thánh — cache chỉ là **bản sao của dữ liệu, đặt gần client hơn, với hạn sử dụng (TTL)**. Toàn bộ sự phức tạp đến từ chữ *"bản sao"*: bản sao có thể **sai** (stale), có thể **thiếu** (miss), có thể **phân mảnh** (key sai), và có thể **chết** (Redis down).

### Lifecycle của một entry cache

```
miss -> load (source of truth = DB) -> set (kèm TTL) -> hit -> hết hạn / bị evict / bị invalidate
```

Mỗi trạng thái có failure mode riêng: *miss* quá nhiều = penetration; *set* đồng loạt = stampede; *hết hạn* đồng loạt = avalanche; *không bao giờ invalidate* = stale data.

### Data flow nhiều lớp (TTL giảm dần)

```
Browser/CDN (Cache-Control: public, max-age=86400)
   -> API Gateway / edge
      -> App in-process cache — Caffeine (TTL 5s)
         -> Redis / Memcached phân tán (TTL 60s)
            -> DB primary / replica (source of truth)
```

**Nguyên tắc TTL giảm dần khi xuống dưới:** lớp càng gần client càng sống lâu (CDN 24h vì content public ít đổi), lớp càng gần DB càng sống ngắn (vì cần freshest). Nếu TTL đảo ngược (Redis 24h, CDN 5s) thì bạn đang *tự bắn vào chân*: dữ liệu cũ ở tầng dưới sẽ bị tầng trên cache vĩnh viễn.

### Internals Redis (tại sao "single-threaded mà vẫn nhanh")

- **Single-threaded event loop** cho *command processing*: mọi `GET/SET/DEL` atomic trên 1 core — không cần lock nội bộ. Network I/O dùng **multiplexing** (ép kiểu event-driven), nên 1 thread xử lý hàng trăm nghìn kết nối. CPU-bound command duy nhất (`SORT`, `KEYS`, `FLUSHALL`) là lý do ta tránh chúng trên hot path.
- **Protocol RESP** — text-based, parse rất rẻ.
- **Memory structures:** primary dict (hash table) + **expires** (skiplist theo timestamp → `TTL` O(log n), active expire cycle quét dần). Mỗi entry ~50–100B overhead (key + dict entry + object header).
- **Persistence:** RDB (snapshot nhị phân, fork copy-on-write) và AOF (gappend command log; `appendfsync everysec`). Đây là "avalanche protection" khi restart — xem PART 8.

### Internals Memcached

- **Multi-threaded** (pthread per core) — scale vertical bằng RAM/CPU, không cần sharding phía server.
- **Slab allocator:** chia memory thành slab class cố định (chunk size 32B, 64B, ... 1MB). Ưu: không fragmentation external. Nhược: **wasted memory** (slab 96B chứa value 90B → 6B chết), slab growth factor gây "dead classes".
- **Chỉ string/bytes**, get/set/delete/incr/decr/CAS. Không persistence, không data structure phức tạp, không pub/sub.

### CDN: shared cache ở edge

- **PoP (Point of Presence)** cache object theo **cache key = URL** (host + path + query, có thể `Vary` theo header).
- **Pull vs push origin:** pull (lazy — edge fetch từ origin khi miss) vs push (origin push asset lên edge trước event).
- **Signed URL** cho file private: query param `?expires=...&sig=HMAC(...)` — CDN verify rồi serve, không cần app.

### Giả định & giới hạn (phải nhớ mỗi khi design)

1. Cache **không phải source of truth** — DB vẫn là.
2. Dữ liệu phải **serialize được** và **định danh được** (key chứa mọi biến thể ảnh hưởng kết quả: user, locale, version, currency).
3. Stale là **bằng chứng của việc trade-off**, không phải bug — *nếu* nó nằm trong SLA.
4. Cache value lớn (>10KB) = network bound → xem lại design (compress, fragment, hoặc trả reference).

### Memory/Performance budget

| Thành phần | Latency typical | Ghi chú |
|---|---|---|
| In-process (Caffeine) | ~0.01 ms | 0 network RTT, nhưng mỗi instance 1 bản |
| Redis intra-AZ | 0.5–1 ms | RTT network + serialize |
| Memcached | ~0.5 ms | Tương đương Redis cho string |
| CDN edge | 5–50 ms | Vẫn nhanh hơn DB origin |
| DB (query đơn giản) | 5–50 ms | Phụ thuộc index/lock/IO |

---

## PART 5 – Deep Technical Exploration

### Kiến trúc cache patterns

| Pattern | Ai điều khiển luồng | Mô tả |
|---|---|---|
| **Cache-aside (lazy)** | App | App check cache → miss → load DB → ghi cache. DB không biết cache tồn tại. |
| **Read-through** | Cache library | App gọi cache.get() → cache tự load từ DB nếu miss. Code app gọn hơn. |
| **Write-through** | App/cache | Write ghi **cả** DB lẫn cache đồng bộ → luôn freshest sau write. |
| **Write-behind (write-back)** | App/cache | Write ghi cache ngay (buffer), flush về DB sau (batch/async). Nhanh nhưng *có thể mất data khi crash*. |
| **Refresh-ahead** | Background | Tự reload key *trước* khi TTL hết, dựa trên access pattern → gần như không thấy miss. |

### Algorithm & data structures eviction

- **Redis:** `maxmemory-policy` → `allkeys-lru` (xóa LRU giữa mọi key), `volatile-lru`, `allkeys-lfu` (Freq approx — dùng cho hot/cold), `volatile-ttl`. Redis dùng **approximated LRU** (sample 16 key, chọn eviction) — tiết kiệm CPU, chấp nhận sai số nhỏ.
- **Memcached:** **LRU per-slab** — từng slab class có LRU riêng; slab hết sạch thì evict, không cross-slab.
- **In-process (Caffeine):** **TinyLFU + segmented LRU (W-TinyLFU)** — gần optimal cho workload có locality, dùng frequency sketch để phân biệt hot/cold. Mention: đây là lý do Caffeine thắng Guava Cache trong benchmark.

### Concurrency: race giữa các thread cùng MISS

200 request cùng thấy MISS cùng một lúc → **cùng load DB 200 lần** (thundering herd / stampede). Giải pháp:

1. **Mutex khi rebuild:** `SET lock:product:1 token NX PX 5000` — chỉ 1 request được rebuild, các request khác poll/sleep ngắn rồi retry cache.
2. **Singleflight / local debounce:** trong 1 process, gộp các call trùng key thành 1 Promise (Go `singleflight`, JS `Map<key, Promise>`).
3. **TTL jitter:** `TTL = 60s ± random(0,10%)` → phân tán thời điểm hết hạn, giảm xác suất đồng loạt.
4. **Probabilistic early expiration (XFetch):** refresh sớm với xác suất `1 - sqrt(Δt/TTL)` — mỗi request tự quyết định.
5. **Redlock** (multi-node lock) — có controversy (Martin Kleppmann vs Antirez, 2016); dùng khi *thiệt hại của double-build* thấp hơn cost của distributed lock.

### Failure handling & scalability

- **Redis down →** circuit breaker (Resilience4j) + fallback DB có rate-limit + optional stale local copy.
- **Replication lag** (read replica) → stale đọc từ replica: chấp nhận theo SLA hoặc read-your-write routing.
- **Redis Cluster:** 16384 **hash slots**, key → `CRC16(key) % 16384` → slot → node; client-side routing (Jedis/Lettuce Cluster). Resharding = migrate slot.
- **Redis Sentinel:** automatic failover + service discovery cho primary-replica.
- **Memcached consistent hashing:** node join/leave chỉ remap ~1/n key (không phải toàn bộ, như modulo hashing).
- **CDN origin shielding:** 1 edge region "shield" origin, các PoP khác pull từ shield → giảm load origin 10–100x.

### Các bệnh kinh điển của cache (mở rộng cho PART 8)

- **Penetration:** request cho id *không tồn tại* luôn MISS → negative caching + bloom filter (đặt trước cache: "key có *có thể* tồn tại không?").
- **Hot key:** 1 key chiếm 50% traffic → 1 node trong cluster quá tải. Xử lý: local cache 1s + nhân bản key (`product:42:{1..N}` random) + monitor `--hot-keys`.
- **Big key:** value 50MB → block network (single command chiếm bandwidth), làm timeout cluster failover. Xử lý: split key, hash field, gzip, hoặc lưu reference (id) thay vì object.

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Kiến trúc 3 lớp cache (flowchart LR)

```mermaid
flowchart LR
    C[Client / Browser] -->|HTTP GET /api/products/1| CDN[CDN Edge Cache<br/>TTL 24h · Cache-Control: public]
    CDN -->|MISS| LB[Load Balancer]
    LB --> APP[App Server<br/>in-process Caffeine TTL 5s]
    APP -->|HIT trả về ngay<br/>~0.01ms| C[Client]
    APP -->|MISS| REDIS[(Redis / Memcached<br/>TTL 60s · ~0.5-1ms)]
    REDIS -->|HIT| APP
    REDIS -->|MISS| DB[(DB Primary / Replica<br/>source of truth · 5-50ms)]
    DB -->|SELECT| REDIS
    REDIS -->|SET EX 60| REDIS
    style CDN fill:#1f6feb,stroke:#fff,color:#fff
    style APP fill:#238636,stroke:#fff,color:#fff
    style REDIS fill:#9e6a03,stroke:#fff,color:#fff
    style DB fill:#da3633,stroke:#fff,color:#fff
```

**Giải thích:** mỗi mũi tên HIT là một "lối thoát" càng sớm càng tốt — request dừng ở lớp gần nhất có dữ liệu. Đường đỏ (MISS xuyên tới DB) là đường *tốn tiền*: mục tiêu kiến trúc là biến 95% request thành HIT ở lớp CDN/Redis. **Atomicity:** `SET EX 60` là single command → atomic (không thể có phiên bản "đã set nhưng chưa có TTL" — TTL gắn trong chính command).

### Sơ đồ 2 — Cache-aside sequence (kèm nhánh Redis down)

```mermaid
sequenceDiagram
    participant App as App Server
    participant Cache as Redis
    participant DB as PostgreSQL
    App->>Cache: GET product:1
    alt HIT
        Cache-->>App: JSON (0.6ms)
        App-->>Client: 200 OK
    else MISS
        Cache-->>App: nil
        App->>DB: SELECT * FROM products WHERE id=1
        DB-->>App: row (40ms)
        App->>Cache: SET product:1 json EX 60
        Cache-->>App: OK
        App-->>Client: 200 OK
    else Redis down (timeout)
        Cache--xApp: ConnectionError
        Note over App: circuit breaker mở, log WARN
        App->>DB: SELECT ... (fallback, rate-limited)
        DB-->>App: row
        App-->>Client: 200 OK (slow nhưng không fail)
    end
```

**Giải thích:** nhánh `else Redis down` là phần tạo nên *tính production* của pattern — cache chết không được phép kéo sập API. Lưu ý: ghi cache (`SET`) xảy ra *sau* DB read → có race window nhỏ 2 thread cùng load (giải pháp ở PART 5).

### Sơ đồ 3 — Quyết định chọn công nghệ (flowchart TD)

```mermaid
flowchart TD
    Q1{Cần data structure phức tạp<br/>sorted set / pub-sub / persistence?} -->|Có| REDIS[Redis]
    Q1 -->|Không, chỉ string value<br/>đơn giản, đa luồng, rẻ?| Q2{Infra đã có Memcached<br/>hoặc team rành?}
    Q2 -->|Có| MEM[Memcached]
    Q2 -->|Không| REDIS
    Q3{Nội dung static / public<br/>cùng cho mọi user?} -->|Có| CDN[CDN shared cache]
    Q3 -->|Không — user-specific<br/>/ private| Q4{Cần sub-ms latency<br/>và dữ liệu nhỏ?}
    Q4 -->|Có| LOCAL[In-process: Caffeine]
    Q4 -->|Không| REDIS
    style REDIS fill:#9e6a03,color:#fff
    style MEM fill:#238636,color:#fff
    style CDN fill:#1f6feb,color:#fff
    style LOCAL fill:#6e40c9,color:#fff
```

**Giải thích:** câu hỏi *đầu tiên* luôn là data model (Redis vs Memcached), *thứ hai* là privacy/sharing (CDN chỉ cho public). Chọn sai nhánh = vận hành phức tạp vô ích (ví dụ: dùng Redis cluster cho cache HTML fragment thuần string = overkill).

### Sơ đồ 4 — Stack nhiều lớp với TTL giảm dần (CSS)

```html
<div class="cache-stack" style="font-family:sans-serif;max-width:520px">
  <div style="background:#1f6feb;color:#fff;padding:12px;border-radius:8px 8px 0 0"
       title="Edge cache: cùng URL = cùng nội dung cho mọi user">
    CDN Edge — <b>TTL 24h</b> · offload ~90% traffic static
  </div>
  <div style="background:#238636;color:#fff;padding:12px;margin-top:4px"
       title="Mỗi JVM/node 1 bản riêng, không network">
    In-process (Caffeine) — <b>TTL 5s</b> · ~0 network RTT
  </div>
  <div style="background:#9e6a03;color:#fff;padding:12px;margin-top:4px"
       title="Một nguồn chung cho mọi instance — nhất quán giữa các node">
    Redis / Memcached — <b>TTL 60s</b> · 0.5–1ms · shared
  </div>
  <div style="background:#da3633;color:#fff;padding:12px;margin-top:4px;border-radius:0 0 8px 8px"
       title="Source of truth — luôn đúng, luôn chậm nhất">
    DB — source of truth · 5–50ms
  </div>
  <p style="font-size:13px;color:#666;margin-top:8px">
    Nguyên tắc: TTL giảm dần khi xuống dưới. Càng gần client càng sống lâu;
    càng gần DB càng phải freshest. Hover từng lớp để xem lý do tồn tại.
  </p>
</div>
```

**Giải thích:** tại sao vẽ *dọc giảm dần* — dữ liệu cũ ở tầng dưới mà tầng trên còn sống lâu = "poison cache" (CDN giữ giá cũ 24h dù Redis đã refresh). Sơ đồ trực quan hóa invariant: **TTL[CDN] ≥ TTL[Redis] ≥ TTL[local]** *chỉ đúng khi* invalidation event có thể xuyên thấu mọi lớp — đó chính là chủ đề Lesson 19.

### Sơ đồ 5 — So sánh latency (bảng CSS / xychart)

```mermaid
xychart-beta
    title "Latency typical theo lớp cache (ms, log-scale approx)"
    x-axis [In-process, Redis, Memcached, CDN edge, DB]
    y-axis "ms" 0 --> 50
    bar [0.01, 1, 0.5, 25, 20]
```

**Giải thích:** chú ý Redis và Memcached *gần bằng nhau* (~0.5–1ms) — khác biệt giữa chúng không nằm ở latency mà ở **data model & operational model** (PART 9). CDN chậm hơn Redis nhưng vẫn offload được phần lớn traffic vì *nó nằm ngoài datacenter* — mỗi HIT ở CDN tiết kiệm cả RTT lẫn load toàn bộ stack bên dưới.

---

## PART 7 – Real-World Engineering

### Case 1 — E-commerce flash-sale (production-grade)

**Kiến trúc đọc product detail:**

| Lớp | Nội dung | TTL | Invalidation |
|---|---|---|---|
| CDN | HTML shell + JSON catalog tĩnh | 5 phút (`s-maxage=300`) | Purge URL khi deploy |
| Redis | `product:{id}` (cache-aside) | 60s + jitter | Pub/Sub event `product.updated` khi admin sửa |
| App local | Chỉ reference data (danh mục ngành hàng) | 30s | Đọc lại khi pub/sub báo đổi |
| DB | Source of truth | — | — |

**Kết quả đo được (minh họa — tự verify bằng script PART 3 + k6):**

- DB load: **giảm 94%** (từ 12k query/s xuống ~720/s)
- p99: **180ms → 6ms** (HIT path)
- Hit ratio: **96%** ổn định; miss spike chỉ trong 60s đầu (cold start)
- Metrics phải lên dashboard: `hit_ratio`, `miss_latency_p99`, `evicted_keys`, `expired_keys`, DB QPS

### Case 2 — High-traffic API: Leaderboard bằng Redis Sorted Set

```
ZADD leaderboard 9850 "user:42"        # O(log N)
ZREVRANGE leaderboard 0 9 WITHSCORES   # top 10, O(log N + M)
```

So sánh nếu làm bằng SQL mỗi request: `SELECT ... ORDER BY score DESC LIMIT 10` — cần index, sort 10k rows, network roundtrip, connection pool. Với Redis: **in-memory, không lock, O(log N)**, và pub/sub để push cập nhật real-time cho client. Đây là lý do "leaderboard" là canonical example của Redis — **chọn công nghệ theo data structure cần dùng** (sorted set), không theo trend.

### Case 3 — CDN cho static assets (CloudFront/Fastly style)

```
# Asset có hash trong filename -> immutable, cache 1 năm
Cache-Control: public, max-age=31536000, immutable

# HTML shell -> luôn revalidate để lấy version mới
Cache-Control: no-cache

# Catalog API -> stale-while-revalidate: trả ngay bản cũ, refresh nền
Cache-Control: public, max-age=60, stale-while-revalidate=300
```

Sau mỗi deploy: **purge API** (`/*` hoặc theo path) — nhưng *không purge* asset hash (chúng đã khác URL). Bài học: **cache key = URL**; đổi filename hash = tự invalidate, pattern "cache busting" rẻ nhất mà không cần purge.

### Quyết định production thật

Chọn **Redis** khi: cần TTL + data structure (sorted set/hash) + pub/sub invalidate + persistence (chống avalanche khi restart). Chọn **Memcached** khi: workload chỉ string-value thuần (HTML fragment cache kiểu cũ), infra đã có Memcached cluster, team muốn operational đơn giản. Cấu hình Redis production cơ bản:

```
maxmemory 8gb
maxmemory-policy allkeys-lru
latencystats r 100        # percentile latency per command
appendonly everysec        # AOF chống mất data khi crash
requirepass <secret>       # bắt buộc — xem Failure #8
```

---

## PART 8 – Failure Scenarios

| # | Lỗi | Triệu chứng | Nguyên nhân | Phát hiện | Xử lý |
|---|---|---|---|---|---|
| 1 | **Cache stampede / thundering herd** | DB QPS spike ngay sau TTL hết của hot key; 10k request cùng MISS | Nhiều client rebuild đồng loạt khi key hot hết hạn | Metric `expired` + DB QPS correlation; log MISS burst | Mutex `SET NX PX` khi rebuild; TTL jitter ±10%; probabilistic refresh; refresh-ahead |
| 2 | **Cache penetration** | Request cho id không tồn tại luôn MISS, luôn chạm DB | Key không tồn tại không bao giờ được cache | Log dãy MISS cùng key lạ; DB query cho id 404 | Negative caching TTL 30s; Bloom filter; validate input |
| 3 | **Cache avalanche** | Toàn bộ cache trống sau restart; p99 spike kéo dài | (a) Redis restart không persistence; (b) 10k key cùng TTL | `keys` đột ngột ≈ 0 sau deploy; hit ratio ~0 | AOF/RDB; warm-up script khi deploy; TTL phân tán ngay từ đầu |
| 4 | **Stale data** | User sửa giá nhưng 60s vẫn thấy giá cũ → complaint | Không invalidate khi write; hoặc TTL quá dài | Log so sánh cache vs DB (sample); user report | Event-driven invalidate; version key → Lesson 19 |
| 5 | **Hot key / big key** | 1 node cluster quá tải; network timeout với key 50MB | 1 key 50% traffic; value quá lớn | `redis-cli --hot-keys`; `MEMORY USAGE`; node CPU lệch | Split key; local cache 1s; nhân bản key; compress; lưu reference |
| 6 | **Redis down / pool exhausted** | App timeout hàng loạt, 5xx spike | Redis crash; connection pool hết; network partition | Health check fail; `INFO clients`; circuit breaker metric | Circuit breaker + fallback DB rate-limited; graceful degradation; stale local copy |
| 7 | **Serialization bug** | Miss liên tục dù data không đổi; hoặc parse lỗi runtime | JSON field order/schema đổi; non-deterministic serializer | Log `SerializationException`; hit ratio drop sau deploy | Schema version prefix; stable serializer; coi deserialize lỗi = MISS |
| 8 | **Security: Redis expose公网** | Redis bị SCAN/FLUSHALL từ internet | Không auth, bind 0.0.0.0 | Log command lạ; `INFO clients` unknown IP | `requirepass`/ACL, bind nội bộ, TLS, IAM/auth proxy |

**Cách verify tổng thể (fault injection):**

```bash
docker stop redis-l18            # -> app phải fallback, không 5xx
k6 run --vus 100 --duration 10s load.js   # load test hit ratio/p99
redis-cli --latency              # RTT tới Redis
redis-cli INFO stats | grep keyspace      # hit/miss ratio
redis-cli MEMORY USAGE product:1          # phát hiện big key
```

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh chính

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Cache-aside (lazy)** | Đơn giản, app kiểm soát, chỉ load khi cần | Stale window, cold start, penetration | Thấp | HIT rất nhanh | Thấp | Đọc nhiều, chấp nhận stale vài giây (product catalog) |
| **Read-through** | Code app gọn, tập trung logic load | Khó thấy DB load, khó debug | Trung bình | Tương đương cache-aside | Thấp | Service cache riêng |
| **Write-through** | Data luôn đúng sau write, ít stale | Write chậm, ghi cả DB lẫn cache | Trung bình | Write tăng latency | Trung bình | Tài chính, inventory |
| **Write-behind** | Write cực nhanh (buffer) | Có thể mất data khi crash, phức tạp | Cao | Write nhanh nhất | Trung bình | Analytics, logging |
| **CDN (shared/public)** | Offload lớn nhất, latency edge thấp | Khó invalidate, không dùng cho private data | Thấp–TB | Giảm tải origin 90%+ | Trung bình (bandwidth) | Static/semi-static public content |
| **In-process (Caffeine)** | 0 network RTT | Mỗi instance 1 bản, stampede đa node | Thấp | Nhanh nhất | Rất thấp | Reference data nhỏ, đổi ít |
| **Redis** | Data structure + TTL + pub/sub + cluster | Phức tạp hơn, cần HA | Trung bình | ~0.5–1ms | Trung bình (RAM) | Đa mục đích |
| **Memcached** | Đa luồng, đơn giản, ổn định | Không persistence, chỉ string | Thấp | ~0.5ms, linear scale | Thấp | Object cache thuần, infra sẵn Memcached |

### Bảng bổ sung — Redis vs Memcached chi tiết

| Tiêu chí | Redis | Memcached |
|---|---|---|
| Data model | String, List, Set, Hash, Sorted Set, Stream... | Chỉ string/bytes (slab) |
| Persistence | RDB + AOF | Không có |
| Pub/Sub + Lua script | Có (dùng cho invalidate, atomic counter) | Không |
| Cluster / HA | Cluster (16384 slots) + Sentinel | Consistent hashing (client-side) |
| Mô hình thread | Single-threaded command (atomic free) | Multi-threaded per core |
| Memory efficiency | Higher overhead/entry, nhiều tính năng | Slab allocator — ít overhead cho value cố định |
| Best use-case | Leaderboard, session, rate-limit, cache đa dạng | HTML fragment cache, object cache thuần |

**Nguyên tắc chọn:** *data structure quyết định trước, operational preference quyết định sau.* Không chọn Memcached chỉ vì "nó nhanh hơn" — benchmark cho thấy ~ngang bằng cho workload string.

---

## PART 10 – Hands-on Labs

### LAB 1 (core) — Xây Cache-Aside Product API bằng Node.js + Redis

**Problem:** API sản phẩm chậm (40ms/query), cần cache-aside TTL 60s + đo hit ratio.

**Requirements:** key `product:{id}`; TTL; fallback khi Redis down (try/catch); log HIT/MISS + latency; negative caching.

**Starter code (TODO phần cache):**

```typescript
import Redis from "ioredis";
const redis = new Redis({ host: "127.0.0.1", port: 6379, maxRetriesPerRequest: 1 });

async function dbGetProduct(id: string) {
  await new Promise((r) => setTimeout(r, 40)); // mock DB 40ms
  return id === "1" ? { id: 1, name: "Áo thun", price: 199000 } : null;
}

export async function getProduct(id: string) {
  const key = `product:${id}`;
  // TODO 1: GET key; nếu HIT -> parse + return (phân biệt "NULL" negative)
  // TODO 2: MISS -> dbGetProduct -> SET key JSON EX 60 (hoặc SET "NULL" EX 30)
  // TODO 3: try/catch quanh Redis để fallback DB khi Redis chết
  throw new Error("TODO");
}
```

**Tasks:** (1) hoàn thành cache-aside; (2) script benchmark 1000 req in hit ratio/p50/p99; (3) thêm negative caching.

**Expected behavior:** lần đầu MISS (~41ms), các lần sau HIT <2ms; sau `redis-cli DEL product:1` → MISS lại.

**Test cases:**
- Hit ratio ≥90% với 95% request lặp cùng id.
- `docker stop redis` → vẫn trả data từ DB (fallback) trong <100ms, không throw ra client.
- TTL hết (đặt `EX 2` để test nhanh) → tự reload từ DB.

**Hints:** `SET key value EX 60`; `JSON.stringify/parse`; đo bằng `performance.now()`.

**Acceptance:** benchmark output đúng format (hit ratio, p50, p99), 3/3 test pass.

**Extension:** thêm jitter random cho TTL: `EX 60 + Math.floor(Math.random()*12 - 6)`.

### LAB 2 (gần production) — Flash-sale API: Redis hot-path + chống stampede

**Problem:** 50k req/s vào `GET /flash-sale/stock/{sku}`, chỉ 1 SKU hot, DB không chịu nổi.

**Requirements:** (a) local Caffeine cache 1s trước Redis (2 lớp); (b) singleflight: chỉ 1 request rebuild, các request khác chờ; (c) TTL jitter ±20%; (d) metric hit ratio per layer.

**Starter code (Node.js/Express — Java dùng Caffeine `LoadingCache` tương tự):**

```typescript
import Redis from "ioredis";
const redis = new Redis({ port: 6379 });
const inflight = new Map<string, Promise<number>>(); // singleflight

let dbQueryCount = 0;
async function dbGetStock(sku: string): Promise<number> {
  dbQueryCount++;
  await new Promise((r) => setTimeout(r, 30));
  return 100;
}

export async function getStockWithSingleflight(sku: string): Promise<number> {
  const key = `stock:${sku}`;
  // TODO 1: local cache (Map với expiresAt = Date.now() + 1000)
  // TODO 2: nếu inflight.has(key) -> await promise đó (chỉ 1 DB call)
  // TODO 3: nếu không -> tạo promise dbGetStock + SET redis (jitter), put vào inflight
  // TODO 4: finally: inflight.delete(key)
  throw new Error("TODO");
}
```

**Tasks:** viết `getStockWithSingleflight`; chạy load test (autocannon/k6 10s); chứng minh DB được query <10 lần thay vì 1000.

**Test:**
- 100 request đồng thời cùng key → **chỉ 1 DB call** (assert `dbQueryCount`).
- Kill Redis giữa chừng → local cache vẫn phục vụ trong 1s.
- 2-layer hit ratio >95%, không request nào fail.

**Acceptance:** log chứng minh "chỉ 1 query DB xảy ra"; load test 0 error.

**Extension:** đổi sang Redis Lua script cho counter tồn kho:

```lua
-- atomic: nếu stock > 0 thì trừ 1, trả về stock mới
local s = tonumber(redis.call('GET', KEYS[1]) or '0')
if s > 0 then redis.call('DECR', KEYS[1]) return s - 1 end
return -1
```

### LAB 3 (CDN config) — Cấu hình HTTP caching cho static + API

**Problem:** asset 2MB tải lại mỗi trang; API JSON bị cache nhầm khi user login.

**Tasks (Node.js middleware):**

```typescript
import { Router } from "express";
const router = Router();

// Asset có hash filename -> immutable 1 năm
router.use("/static", (req, res, next) => {
  res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  next();
});

// User-specific -> KHÔNG bao giờ shared cache lưu
router.get("/api/me", (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json(req.user);
});

// Catalog public -> stale-while-revalidate
router.get("/api/catalog", (req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  res.json(catalog);
});

// Purge endpoint (giả lập CDN API)
router.post("/admin/purge", async (req, res) => {
  await cdn.purge(req.body.paths); // ví dụ: ["https://cdn.example.com/api/catalog*"]
  res.json({ purged: req.body.paths });
});
```

**Test:** request `/static/app.abc123.js` 2 lần → lần 2 mock cache layer trả `X-Cache: HIT`; response `/api/me` **không** được cache (unit test assert header `private, no-store` — nếu sai → fail).

**Extension (signed URL cho file private):**

```
GET /media/report.pdf?expires=1735689600&sig=<HMAC-SHA256(secret, path+expires)>
```

CDN verify `sig` + `expires` trước khi serve → không cần app roundtrip, file vẫn private.

**Acceptance:** 3 header đúng cho 3 loại nội dung; test `X-Cache` pass; signed URL verify đúng/sai chữ ký.

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì:** implement được cache-aside đúng (key naming, TTL, fallback), set TTL hợp lý theo SLA business, đọc được metric hit ratio/latency, tránh được các failure mode cơ bản (penetration, stampede). Senior làm *tốt cái đã biết*.

**Staff cần sâu hơn:**
- Thiết kế **multi-layer cache nhất quán** — TTL giảm dần, invalidation phải xuyên thấu mọi lớp (CDN purge + Redis DEL + local expire cùng event).
- Chọn Redis vs Memcached **bằng data** (volume, data structure, team ops), không bằng trend hay bài blog.
- **Capacity planning:** RAM cho cache + replication overhead + eviction headroom (~20–30% trống để eviction hoạt động không thrash); cost RAM cloud vs instance DB lớn hơn — tính bằng tiền, không bằng cảm tính.
- **Hot key mitigation** và **zero-downtime cache migration** (double-write/phase shift khi đổi key namespace hoặc đổi engine).
- Quan hệ giữa **invalidation và consistency** — mở bài cho Lesson 19.
- Đánh giá **rủi ro business khi stale**: giá sai 60 giây = mất tiền thật; tin tức cũ 60 giây = ổn. TTL không phải con số kỹ thuật thuần — nó là câu hỏi *P&L*.

**Principal quan tâm chiến lược:**
- Cache là **infra dùng chung nhiều team** → standardized key namespace, TTL policy, ownership rõ ràng (ai sở hữu `product:*`? ai được purge?).
- **Cost & make-vs-buy:** ElastiCache/Managed Redis vs self-host — operational burden vs control.
- **Privacy:** cache nào được phép chứa dữ liệu user nhạy cảm (GDPR: TTL, encryption, region).
- **SLA staleness theo domain:** real-time trading cần ms, catalog có thể 60s — định nghĩa *rõ ràng* trước khi build.
- **Tránh distributed system phức tạp không cần** — giữ đơn giản khi team nhỏ; complexity phải được trả bằng tiền, không bằng hype.

**Câu hỏi quyết định (không phải checklist):**
- *"Ai sở hữu key namespace này, và ai được quyền purge nó?"*
- *"Điều gì xảy ra khi Redis mất 5 phút — user thấy gì, DB chịu gì?"*
- *"Stale 60 giây ảnh hưởng P&L bao nhiêu? 600 giây thì sao?"*

---

## PART 12 – Knowledge Assessment

***(Không có đáp án trong bài — tự suy luận, đối chiếu với code và sơ đồ bạn đã đọc.)***

### 5 câu hiểu biết

1. Giải thích nguyên lý cache-aside và vì sao nó được gọi là *"lazy loading"*; so sánh với read-through.
2. Liệt kê 5 khác biệt cốt lõi giữa Redis và Memcached, và chọn cái nào cho leaderboard cần sorted set — vì sao?
3. TTL 60s nghĩa là gì về phương diện stale data? Hậu quả nếu toàn bộ key cùng TTL?
4. CDN hoạt động ở layer nào của HTTP, và tại sao `Cache-Control: private` không được shared cache lưu?
5. Vì sao Redis được mô tả là single-threaded nhưng vẫn xử lý hàng trăm nghìn ops/giây?

### 3 câu phân tích tình huống

6. Flash-sale: 10k request trùng key vừa hết TTL — phân tích điều gì xảy ra nếu không có mitigation, và đề xuất tối thiểu 2 kỹ thuật.
7. Hệ thống có hit ratio 40% dù dữ liệu đọc 95% là lặp — liệt kê 5 nguyên nhân có thể (key sai, TTL quá ngắn, serialization, phân mảnh key, write invalidate liên tục) và cách chẩn đoán từng cái bằng metric/log.
8. Sau khi thêm CDN, user báo *"thấy giá cũ 30 phút"* — truy nguyên từ header nào, cache key nào, và cách purge đúng mà không ảnh hưởng user khác.

### 2 câu thiết kế hệ thống

9. Thiết kế cache nhiều lớp cho API tin tức 50k req/s (bài viết, feed): chọn công nghệ từng lớp, TTL, invalidation khi editor publish, cách đo hit ratio; vẽ sơ đồ và nêu trade-off.
10. Thiết kế hệ thống cache cho session/auth token phân tán đa-region: yêu cầu invalidate tức khi logout, chống hot key, tolerable stale — chọn Redis architecture (cluster/sentinel/global replication) và giải thích failure mode.

### 1 bài tổng hợp

11. **From-scratch:** từ service product đơn giản (DB + API), nâng cấp dần qua 3 phase — (a) thêm Redis cache-aside, (b) thêm CDN, (c) chống stampede + multi-layer — với mỗi phase: thay đổi code, metric trước/sau, rủi ro mới phát sinh, và câu hỏi *"khi nào nên ngừng thêm cache?"*

---

## PART 13 – Flashcards

1. **Q:** Cache-aside là gì? **A:** App tự kiểm soát: check cache → miss thì load DB → ghi cache; source of truth vẫn là DB.
2. **Q:** Khác biệt TTL và eviction policy? **A:** TTL = hạn sống theo thời gian; eviction = cách chọn key xóa khi hết RAM (LRU/LFU/volatile-*).
3. **Q:** Redis vs Memcached — 3 điểm khác chính? **A:** Redis có data structure + persistence + pub/sub; Memcached đa luồng, chỉ string, không persistence; Redis single-threaded command processing.
4. **Q:** Cache stampede khác thundering herd thế nào? **A:** Cùng bản chất (nhiều client rebuild đồng loạt khi key hot hết hạn); stampede nhấn mạnh việc rebuild làm overload DB/origin.
5. **Q:** Vì sao cần negative caching? **A:** Chặn cache penetration — request cho resource không tồn tại không được tính lại mỗi lần.
6. **Q:** CDN cache key gồm những gì? **A:** Thường là URL (host + path + query), có thể vary theo header (Accept-Encoding, cookie); thay đổi cache key → cache riêng biệt.
7. **Q:** Khi Redis down, behavior đúng của app? **A:** Graceful degradation — fallback DB có rate-limit/circuit breaker, không crash, log cảnh báo, có thể dùng stale local copy.
8. **Q:** Phân biệt HIT ratio và invalidation? **A:** HIT ratio đo hiệu quả đọc; invalidation đảm bảo tính đúng đắn khi dữ liệu nguồn đổi — cao hit ratio không có nghĩa dữ liệu đúng.
9. **Q:** Vì sao TTL nên có jitter? **A:** Phân tán thời điểm hết hạn của các key hot, tránh cùng lúc một loạt miss (chống avalanche/stampede).
10. **Q:** Khi nào chọn Memcached thay Redis? **A:** Khi workload chỉ cần cache string value đơn giản, infra đã có Memcached, không cần persistence/pub-sub/data structure — tối giản vận hành.

---

## PART 14 – Summary & Completion Criteria

### Core concepts
- Cache patterns: **cache-aside / read-through / write-through / write-behind / refresh-ahead**.
- Multi-layer: **CDN → in-process → distributed (Redis/Memcached) → DB** với TTL giảm dần.
- **Redis vs Memcached vs CDN** — chọn theo data model và privacy, không theo hype.
- **TTL + eviction** (LRU/LFU/volatile-*), **approximated LRU**.
- Failure modes: **stampede, penetration, avalanche, hot key, big key, stale, serialization, security**.
- **Graceful degradation** và metrics: **hit ratio, p99, keyspace_hits/misses, expired keys**.

### Takeaways
1. **Cache là bản sao có thể sai** — "the hard part is invalidation" (dẫn đến Lesson 19).
2. **Luôn có fallback khi cache chết** — cache tăng tốc, không phải điều kiện tiên quyết.
3. **TTL phân tán** (jitter), không để đồng loạt — chống avalanche/stampede.
4. **Đo trước khi tối ưu** — hit ratio là metric quan trọng nhất; p99 quyết định SLA.
5. **Chọn công nghệ theo data structure cần dùng** — sorted set → Redis; fragment HTML thuần → Memcached; content public → CDN.

### Checklist tự đánh giá
- [ ] Mô tả được data flow 3 lớp (CDN → local → distributed → DB) và TTL giảm dần.
- [ ] Chạy được Lab 1 (benchmark hit ratio/p50/p99) và Lab 2 (singleflight chứng minh chỉ 1 DB call).
- [ ] Giải thích được khi nào dùng Redis vs Memcached vs CDN (chọn bằng câu hỏi data model).
- [ ] Chỉ ra 4 failure mode + mitigation (stampede, penetration, avalanche, hot key).
- [ ] Viết được `Cache-Control` đúng cho 3 loại nội dung (static immutable / private no-store / public SWR).
- [ ] Trả lời được câu assessment 6–11 (tự chấm theo suy luận, đáp án không có trong bài).

### Liên hệ bài sau
**Lesson 19 — Cache Invalidation Strategies and Pitfalls:** write-through vs cache-aside invalidation, event-driven purge, dual-write problem, *"who deletes the cache"* ownership. Bài 18 dựng được cache *đúng cấu trúc*; Bài 19 giữ cho cache *đúng sự thật*.

---

## Tài liệu tham khảo

- Redis documentation — Data types, Persistence (RDB/AOF), Eviction policies, Redis Cluster (16384 hash slots): https://redis.io/docs/latest/
- Memcached — Protocol specification & wiki (multi-threaded, slab allocator, CAS): https://github.com/memcached/memcached/wiki
- RFC 9111 — HTTP Caching (`Cache-Control`, `Vary`, shared vs private cache): https://datatracker.ietf.org/doc/html/rfc9111
- Martin Kleppmann — *Designing Data-Intensive Applications*, chương Caching & cache invalidation: https://dataintensive.net/
- Google SRE Book — Chapter 5: Avoiding Overload (latency percentiles, caching): https://sre.google/sre-book/avoiding-overload/
- Redis Labs / AWS engineering blogs — scaling Redis (hot keys, cluster): https://aws.amazon.com/blogs/database/
- Cloudflare Blog — CDN caching internals & cache purge: https://blog.cloudflare.com/


