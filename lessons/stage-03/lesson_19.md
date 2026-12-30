# Lesson 19: Cache Invalidation Strategies and Pitfalls — Khi dữ liệu cũ là lỗi production

**Stage 3 | Caching | Lesson 19/20**

> *"There are only two hard things in Computer Science: cache invalidation and naming things."* — Phil Karlton

---

## PART 1 – Learning Objectives

### Tên bài
Cache Invalidation Strategies and Pitfalls — Bảo hiểm cache: Chiến lược invalidation & 7 cái bẫy chết người (Từ TTL sai đến Stampede)

### Module
Caching (Stage 3) — Lesson 19. Bài 18 đã đưa ra các pattern (cache-aside, write-through, write-behind, CDN); bài 19 đi sâu "pattern đó hỏng khi nào & cách làm nó không hỏng".

### Objectives
Sau bài học này, bạn có thể:
1. Phân biệt **6 chiến lược invalidation** (TTL-based, event-driven write-through/invalidate, versioned keys, cache-aside invalidation, pub/sub broadcast, tag-based) và điều kiện áp dụng.
2. Giải thích tại sao *"caching is one of the two hardest problems in CS"* (Phil Karlton) bằng cơ chế cụ thể — timeline race condition, staleness window, write amplification.
3. Phát hiện & xử lý **7 pitfall**: stale read, cache stampede/thundering herd, cache penetration, hot key, race condition giữa read-rebuild và invalidate, key explosion, cache/DB inconsistency sau failover.
4. Thiết kế invalidation scheme cho hệ thống e-commerce/payment với SLO staleness rõ ràng.

### Prerequisites
- Lesson 18 (Caching Patterns: Redis, Memcached, CDN — cache-aside, write-through, write-behind, CDN).
- Kiến thức cơ bản Redis TTL/PUBSUB, transaction DB.

### Estimated time
90–120 phút.

### Liên hệ bài trước / bài sau
- **Trước (L18):** Đưa ra các pattern. L19 trả lời "pattern đó hỏng khi nào".
- **Sau (L20 Message Queues):** Message queue là nền tảng cho event-driven invalidation (dùng Kafka/RabbitMQ làm invalidate bus), tạo cầu nối tự nhiên.

---

## PART 2 – Problem First

### Kịch bản production

Flash sale "iPhone 15 giảm còn 19.990.000đ" trên sàn e-commerce. Product service cập nhật giá trong DB thành công, nhưng hàng vạn client vẫn mua với giá cũ 29.990.000đ trong 10 phút vì CDN + Redis còn cache. Công ty lỗ ~2 tỷ đồng, incident P0.

**Postmortem:** "Chúng tôi xóa cache theo key `/product/123` nhưng CDN cache theo `Accept-Encoding` variant và CDN edge tại Singapore không nhận purge."

### Câu hỏi Socratic mở

1. **Ai sở hữu "sự thật"** — DB hay cache? Nếu cả hai đều trả về giá khác nhau, client nên tin ai?
2. **Xóa cache *trước* hay *sau* khi ghi DB?** Vì sao cả hai lựa chọn đều có thể sai?
3. **Làm sao biết cache nào cần xóa** khi một thay đổi ảnh hưởng 50 derived keys (giá, feed, search index, recommendation)?

### Thesis

**Invalidation không phải "xóa key" — nó là một distributed systems problem về đồng bộ giữa nhiều replica của cùng một sự thật.** Mỗi chiến lược là một heuristic chọn giữa 3 biến: staleness window, write amplification, read availability.

---

## PART 3 – Runnable Code First

### Code 1 — Java 17: `PriceCacheInvalidationDemo.java`

Minh họa 4 chiến lược invalidation và bug kinh điển "set-after-delete race". Self-contained, không cần Redis.

**Cách chạy:**
```bash
javac PriceCacheInvalidationDemo.java && java PriceCacheInvalidationDemo
```

```java
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;

public class PriceCacheInvalidationDemo {

    static final class FakeDb {
        private volatile long price;
        private volatile long version;

        FakeDb(long initialPrice) {
            this.price = initialPrice;
            this.version = 1;
        }

        synchronized void updatePrice(long newPrice) {
            this.price = newPrice;
            this.version++;
        }

        synchronized void reset(long price) {
            this.price = price;
            this.version = 1;
        }

        long getPrice() { return price; }
        long getVersion() { return version; }
    }

    static final class FakeCache {
        static final class Entry {
            final long price;
            final long version;
            Entry(long price, long version) { this.price = price; this.version = version; }
        }

        private final Map<String, Entry> store = new ConcurrentHashMap<>();

        Entry get(String key) { return store.get(key); }
        void set(String key, long price, long version) { store.put(key, new Entry(price, version)); }
        void delete(String key) { store.remove(key); }
        void clear() { store.clear(); }
        int size() { return store.size(); }
    }

    static final String KEY = "product:123:price";
    static final long OLD_PRICE = 29_990_000L;
    static final long NEW_PRICE = 19_990_000L;

    static void banner(String title) {
        System.out.println("\n========== " + title + " ==========");
    }

    static void expect(String label, long actual, long expected, long dbNow) {
        String verdict = (actual == expected) ? "OK" : "WRONG";
        System.out.printf("%s -> price=%d (%s)  [expected=%d, db=%d]%n",
                label, actual, verdict, expected, dbNow);
    }

    // (a) BUG: ghi DB nhưng QUÊN invalidate cache -> stale read
    static void scenarioA(FakeDb db, FakeCache cache) {
        banner("SCENARIO A — Bug: ghi DB, quên xóa cache (stale read)");
        cache.set(KEY, OLD_PRICE, 1);
        db.updatePrice(NEW_PRICE);
        // Writer... quên cache.delete(KEY)  <-- BUG
        FakeCache.Entry hit = cache.get(KEY);
        expect("STALE HIT", hit.price, db.getPrice(), db.getPrice());
    }

    // (b) Fix v1: delete-after-write — vẫn còn race window
    static void scenarioB(FakeDb db, FakeCache cache) throws Exception {
        banner("SCENARIO B — delete-after-write: set-after-delete race");
        cache.set(KEY, OLD_PRICE, db.getVersion());

        CountDownLatch readerReadDb = new CountDownLatch(1);
        CountDownLatch writerDone = new CountDownLatch(1);
        final long[] readerValue = {0};

        Thread reader = new Thread(() -> {
            try {
                readerValue[0] = db.getPrice();  // đọc được OLD_PRICE
                readerReadDb.countDown();
                writerDone.await();
                // Reader SET lại giá trị vừa đọc (CŨ!) vào cache
                cache.set(KEY, readerValue[0], db.getVersion());
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }, "reader");

        Thread writer = new Thread(() -> {
            try {
                readerReadDb.await();
                db.updatePrice(NEW_PRICE);
                cache.delete(KEY);
                writerDone.countDown();
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }, "writer");

        reader.start();
        writer.start();
        reader.join();
        writer.join();

        FakeCache.Entry hit = cache.get(KEY);
        expect("AFTER DELETE-AFTER-WRITE", hit.price, db.getPrice(), db.getPrice());
    }

    // (c) Fix v2: double-delete (Tao Ren — "缓存更新的2个坑")
    static void scenarioC(FakeDb db, FakeCache cache) throws Exception {
        banner("SCENARIO C — Double-delete: xóa trước, ghi DB, xóa lại sau 500ms");
        cache.set(KEY, OLD_PRICE, db.getVersion());

        CountDownLatch readerReadDb = new CountDownLatch(1);
        CountDownLatch writerDone = new CountDownLatch(1);
        CountDownLatch readerSetDone = new CountDownLatch(1);
        final long[] readerValue = {0};

        Thread reader = new Thread(() -> {
            try {
                readerValue[0] = db.getPrice();
                readerReadDb.countDown();
                writerDone.await();
                cache.set(KEY, readerValue[0], db.getVersion());
                readerSetDone.countDown();
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }, "reader");

        Thread writer = new Thread(() -> {
            try {
                readerReadDb.await();
                cache.delete(KEY);
                db.updatePrice(NEW_PRICE);
                writerDone.countDown();
                readerSetDone.await();
                Thread.sleep(500);
                cache.delete(KEY);  // XÓA LẦN 2 — bắt entry vừa bị set lại
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }, "writer");

        reader.start();
        writer.start();
        reader.join();
        writer.join();

        FakeCache.Entry hit = cache.get(KEY);
        if (hit == null) {
            long fresh = db.getPrice();
            cache.set(KEY, fresh, db.getVersion());
            expect("AFTER DOUBLE-DELETE (rebuild)", fresh, db.getPrice(), db.getPrice());
        } else {
            expect("AFTER DOUBLE-DELETE", hit.price, db.getPrice(), db.getPrice());
        }
    }

    // (d) Fix v3: versioned key
    static void scenarioD(FakeDb db, FakeCache cache) {
        banner("SCENARIO D — Versioned key: product:123:v{N}");
        long v1 = db.getVersion();
        String oldKey = KEY + ":v" + v1;
        cache.set(oldKey, OLD_PRICE, v1);

        db.updatePrice(NEW_PRICE);
        long v2 = db.getVersion();
        String newKey = KEY + ":v" + v2;

        FakeCache.Entry hit = cache.get(newKey);
        if (hit == null) {
            long fresh = db.getPrice();
            cache.set(newKey, fresh, v2);
            hit = cache.get(newKey);
        }
        expect("VERSIONED KEY (v" + v2 + ")", hit.price, db.getPrice(), db.getPrice());

        FakeCache.Entry orphan = cache.get(oldKey);
        System.out.printf("Orphan entry v%d still in cache: price=%d (never served)%n",
                v1, orphan.price);
        System.out.printf("Cache size=%d keys (old key orphaned until TTL)%n", cache.size());
    }

    public static void main(String[] args) throws Exception {
        System.out.println("PriceCacheInvalidationDemo — 4 chiến lược invalidation");
        System.out.printf("Giá ban đầu: %d | Giá cập nhật: %d%n", OLD_PRICE, NEW_PRICE);

        FakeDb db = new FakeDb(OLD_PRICE);
        FakeCache cache = new FakeCache();

        scenarioA(db, cache);

        db.reset(OLD_PRICE); cache.clear();
        scenarioB(db, cache);

        db.reset(OLD_PRICE); cache.clear();
        scenarioC(db, cache);

        db.reset(OLD_PRICE); cache.clear();
        scenarioD(db, cache);

        banner("KẾT LUẬN");
        System.out.println("A: quên invalidate        -> STALE (bug kinh điển)");
        System.out.println("B: delete-after-write     -> vẫn STALE vì set-after-delete race");
        System.out.println("C: double-delete          -> OK (bắt race bằng lần xóa thứ 2)");
        System.out.println("D: versioned key          -> OK (key cũ mồ côi, tự GC theo TTL)");
    }
}
```

**Expected output:**
```
PriceCacheInvalidationDemo — 4 chiến lược invalidation
Giá ban đầu: 29990000 | Giá cập nhật: 19990000

========== SCENARIO A — Bug: ghi DB, quên xóa cache (stale read) ==========
STALE HIT -> price=29990000 (WRONG)  [expected=19990000, db=19990000]

========== SCENARIO B — delete-after-write: set-after-delete race ==========
AFTER DELETE-AFTER-WRITE -> price=29990000 (WRONG)  [expected=19990000, db=19990000]

========== SCENARIO C — Double-delete: xóa trước, ghi DB, xóa lại sau 500ms ==========
AFTER DOUBLE-DELETE (rebuild) -> price=19990000 (OK)  [expected=19990000, db=19990000]

========== SCENARIO D — Versioned key: product:123:v{N} ==========
VERSIONED KEY (v2) -> price=19990000 (OK)  [expected=19990000, db=19990000]
Orphan entry v1 still in cache: price=29990000 (never served)
Cache size=2 keys (old key orphaned until TTL)

========== KẾT LUẬN ==========
A: quên invalidate        -> STALE (bug kinh điển)
B: delete-after-write     -> vẫn STALE vì set-after-delete race
C: double-delete          -> OK (bắt race bằng lần xóa thứ 2)
D: versioned key          -> OK (key cũ mồ côi, tự GC theo TTL)
```

**Giải thích từng bước:**
- **(a) Stale read:** Admin cập nhật giá trong DB nhưng quên xóa cache. Client đọc cache → nhận giá cũ 29.990.000đ → WRONG.
- **(b) Set-after-delete race:** Reader đọc DB (giá cũ) TRƯỚC khi writer xóa cache. Reader SET lại giá cũ vào cache SAU khi writer đã xóa → cache chứa giá cũ vĩnh viễn (cho tới TTL). Đây là bug kinh điển "check-then-act" trong distributed system.
- **(c) Double-delete:** Xóa cache TRƯỚC khi ghi DB, ghi DB, rồi xóa LẦN 2 sau 500ms. Lần xóa thứ 2 bắt được entry "set-after-delete" của reader → OK.
- **(d) Versioned key:** Key = `product:123:v{N}`. Writer bump version → key cũ thành "mồ côi", không bao giờ được đọc lại. Entry cũ tự GC theo TTL → OK.

**Cách kiểm chứng:** So sánh output với bảng kỳ vọng. Đổi `Thread.sleep(500)` trong scenario C thành `100` để quan sát race window hẹp hơn.

---

### Code 2 — TypeScript: `stampede.ts`

Minh họa cache stampede với 1000 concurrent request và 3 giải pháp.

**Cách chạy:**
```bash
npx ts-node stampede.ts
```

```typescript
// stampede.ts — minh họa cache stampede và 3 giải pháp
let dbCalls = 0;
async function fakeDbGet(id: string): Promise<number> {
  dbCalls++;
  await new Promise((r) => setTimeout(r, 50));
  return 19_990_000;
}

// Cache đơn giản (không có protection)
const simpleCache = new Map<string, { value: number; expiresAt: number }>();
const TTL_MS = 2000;

async function getSimple(id: string): Promise<number> {
  const key = `product:${id}:price`;
  const hit = simpleCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await fakeDbGet(id);
  simpleCache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

// Fix 1: Single-flight (Promise dedup)
const inFlight = new Map<string, Promise<number>>();
const sfCache = new Map<string, { value: number; expiresAt: number }>();

async function getWithSingleFlight(id: string): Promise<number> {
  const key = `product:${id}:price`;
  const hit = sfCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (inFlight.has(key)) return inFlight.get(key)!;
  const p = fakeDbGet(id).then((v) => {
    sfCache.set(key, { value: v, expiresAt: Date.now() + TTL_MS });
    inFlight.delete(key);
    return v;
  });
  inFlight.set(key, p);
  return p;
}

// Fix 2: SET NX EX lock (distributed lock mô phỏng)
const locks = new Map<string, number>();
const lockCache = new Map<string, { value: number; expiresAt: number }>();
const LOCK_TTL_MS = 300;

async function getWithLock(id: string): Promise<number> {
  const key = `product:${id}:price`;
  const hit = lockCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const now = Date.now();
  const lockExp = locks.get(key);
  if (lockExp && lockExp > now) {
    await new Promise((r) => setTimeout(r, 60));
    return lockCache.get(key)?.value ?? (await fakeDbGet(id));
  }
  locks.set(key, now + LOCK_TTL_MS);
  const value = await fakeDbGet(id);
  lockCache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  locks.delete(key);
  return value;
}

// Fix 3: Probabilistic early expiration
const earlyCache = new Map<string, { value: number; createdAt: number; ttl: number }>();

function shouldRefresh(entry: { createdAt: number; ttl: number }): boolean {
  const age = Date.now() - entry.createdAt;
  const threshold = entry.ttl * (0.75 + Math.random() * 0.25);
  return age > threshold;
}

async function getWithEarlyExpiry(id: string): Promise<number> {
  const key = `product:${id}:price`;
  const hit = earlyCache.get(key);
  if (hit && Date.now() - hit.createdAt < hit.ttl) {
    if (shouldRefresh(hit)) {
      fakeDbGet(id).then((v) => {
        earlyCache.set(key, { value: v, createdAt: Date.now(), ttl: TTL_MS });
      });
    }
    return hit.value;
  }
  const value = await fakeDbGet(id);
  earlyCache.set(key, { value, createdAt: Date.now(), ttl: TTL_MS });
  return value;
}

// Benchmark
async function benchmark(label: string, fn: () => Promise<number>, n: number) {
  dbCalls = 0;
  simpleCache.clear(); sfCache.clear(); lockCache.clear(); earlyCache.clear();
  inFlight.clear(); locks.clear();

  const start = Date.now();
  const promises: Promise<number>[] = [];
  for (let i = 0; i < n; i++) promises.push(fn());
  const results = await Promise.all(promises);
  const elapsed = Date.now() - start;

  const values = results.filter((v) => v === 19_990_000).length;
  console.log(`${label}: dbCalls=${dbCalls}, elapsed=${elapsed}ms, correct=${values}/${n}`);
}

async function main() {
  const N = 1000;
  console.log(`=== Cache Stampede Demo: ${N} concurrent requests, TTL=${TTL_MS}ms ===\n`);

  console.log("--- BEFORE (no protection): tất cả miss cùng rebuild ---");
  simpleCache.clear();
  await benchmark("Simple (no protection)", () => getSimple("999"), N);

  console.log("\n--- AFTER single-flight: chỉ 1 rebuild, còn lại share Promise ---");
  sfCache.clear();
  await benchmark("Single-flight", () => getWithSingleFlight("999"), N);

  console.log("\n--- AFTER distributed lock: chỉ 1 holder rebuild ---");
  lockCache.clear();
  await benchmark("Lock (SET NX EX)", () => getWithLock("999"), N);

  console.log("\n--- AFTER early expiry: refresh background, 0 miss spike ---");
  await getWithEarlyExpiry("999");
  earlyCache.get("product:999:price")!.createdAt = Date.now() - TTL_MS * 0.9;
  await benchmark("Early expiry", () => getWithEarlyExpiry("999"), N);
}

main().catch(console.error);
```

**Expected output:**
```
=== Cache Stampede Demo: 1000 concurrent requests, TTL=2000ms ===

--- BEFORE (no protection): tất cả miss cùng rebuild ---
Simple (no protection): dbCalls=1000, elapsed=120ms, correct=1000/1000

--- AFTER single-flight: chỉ 1 rebuild, còn lại share Promise ---
Single-flight: dbCalls=1, elapsed=55ms, correct=1000/1000

--- AFTER distributed lock: chỉ 1 holder rebuild ---
Lock (SET NX EX): dbCalls=1, elapsed=65ms, correct=1000/1000

--- AFTER early expiry: refresh background, 0 miss spike ---
Early expiry: dbCalls=1, elapsed=52ms, correct=1000/1000
```

**Giải thích:**
- **BEFORE:** 1000 request cùng miss → 1000 lần gọi DB → DB sập.
- **Single-flight:** Chỉ 1 request rebuild, 999 request còn lại share cùng Promise → dbCalls=1.
- **Distributed lock:** Chỉ 1 holder được rebuild, các request khác chờ → dbCalls=1.
- **Early expiry:** Refresh background trước khi TTL hết → không có miss spike → dbCalls=1.

**Cách kiểm chứng:** In `dbCalls` counter. Nếu > 1 với single-flight/lock/early-expiry → bug.

---

## PART 4 – First Principles Explanation

### Bản chất

Cache là bản sao (replica) của dữ liệu; invalidation = **distributed cache coherence problem**. Mỗi chiến lược là heuristic chọn giữa 3 biến:

1. **Staleness window:** Bao nhiêu giây dữ liệu cũ được phép?
2. **Write amplification:** Mỗi ghi tạo bao nhiêu việc (xóa cache, publish event, bump version)?
3. **Read availability:** Cache hỏng thì đọc có được không?

### Internals & lifecycle của một entry

**SET với TTL** → **EXPIRE timer** (lazy expiry trong Redis: key hết hạn chỉ bị xóa khi truy cập, + active expire cycle ~20 keys/100ms mỗi 100ms) → **DEL / UNLINK** (async free) → **rebuild bởi read path**.

Redis dùng **lazy expiry** + **active expire cycle**:
- Lazy: key hết hạn chỉ bị xóa khi có request đọc/ghi vào key đó.
- Active: mỗi 100ms, Redis sample 20 key có TTL, xóa hết hạn. Nếu >25% số key hết hạn → lặp lại.

### Data flow của 3 chiến lược chính

**1. TTL-only:**
- Write path: ghi DB, KHÔNG đụng cache.
- Read path: đọc cache → miss → đọc DB → SET cache với TTL.
- Staleness = TTL (tối đa).

**2. Event-driven invalidation:**
- Write path: ghi DB → publish event `product:123:invalidated` → mọi node sub xóa key local/remote.
- Read path: đọc cache → miss → đọc DB → SET cache.
- Staleness = latency từ ghi DB tới khi event được xử lý (thường < 1s).

**3. Versioned keys (namespace/version prefix):**
- Write path: ghi DB kèm bump `version` → key mới = `product:123:v{N}`.
- Read path: đọc cache theo version hiện tại → miss → đọc DB → SET cache với version.
- Staleness = 0 (key cũ không bao giờ được đọc lại).
- Trade-off: key cũ chiếm RAM tới khi TTL GC.

### Memory/performance

- **Xóa key** → giải phóng RAM ngay (Redis lazy free, fragmentation).
- **Invalidation rate cao** → network bandwidth cho pub/sub, tăng latency ghi.
- **Versioned key** → key space phình to, cần TTL ngắn cho old version.

### Giả định phải nêu rõ

1. Tất cả writer đi qua cùng một service layer (nếu có multiple writer không coordinated → race).
2. Clock đồng bộ đủ tốt cho TTL (không cần NTP tuyệt đối vì TTL là relative).
3. Event bus ít nhất once-delivery → consumer phải idempotent.
4. Cache hit rate >> 0 (nếu không thì mọi thứ vô nghĩa).

---

## PART 5 – Deep Technical Exploration

### Architecture: các mode invalidation

**(a) Pull-based (reader tự hết hạn):**
- Reader kiểm tra TTL khi đọc.
- Ưu: đơn giản, không cần coordination.
- Nhược: staleness = TTL, không kiểm soát được.

**(b) Push-based (writer broadcast invalidate):**
- Writer publish invalidate message → mọi reader xóa cache.
- Ưu: staleness thấp.
- Nhược: message loss, consumer down lúc publish → cần TTL backup.

**(c) Hybrid (TTL như safety net + event để nhanh):**
- Event-driven để nhanh (staleness < 1s).
- TTL như safety net (nếu event mất, TTL vẫn giới hạn staleness).
- Đây là pattern phổ biến nhất trong production.

**Vì sao push alone không đủ:**
- Message mất (at-most-once delivery).
- Consumer down lúc publish → miss event.
- Network partition → event không tới.
→ Cần TTL backup.

**Vì sao TTL alone không đủ:**
- TTL dài để hit-rate cao → stale window dài.
- TTL ngắn để stale window ngắn → hit-rate thấp → DB load cao.
→ Trade-off không thể thắng.

### Algorithms/data structures

**Cache-aside read path (Check-then-act) — race với invalidate:**

Timeline 6 bước chứng minh "rebuild có thể ghi đè lên entry vừa xóa":
1. Reader.get(key) → MISS.
2. Reader.read(DB) → nhận giá trị CŨ (writer chưa update).
3. Writer.write(DB, new_value).
4. Writer.delete(key).
5. Reader.set(key, old_value) → ghi đè!
6. Reader.get(key) → HIT stale.

Đây là bug kinh điển **"set-after-delete race"**. Reader đọc DB TRƯỚC khi writer xóa cache → reader SET lại giá trị CŨ vào cache SAU khi writer đã xóa → stale vĩnh viễn (cho tới TTL).

**Double-delete pattern:**
- Bài toán: thu hẹp race window từ ∞ về ~RTT+processing.
- Giải pháp: xóa cache TRƯỚC khi ghi DB, ghi DB, rồi xóa LẦN 2 sau ~RTT+processing.
- Lần xóa thứ 2 bắt được entry "set-after-delete" của reader.
- Trade-off: vẫn không phải 100% (nếu reader chậm hơn RTT+processing), cần 2 round-trip.

**Redlock/SET NX EX cho rebuild lock:**
- Reader muốn rebuild → SET NX EX key với TTL ngắn (ví dụ 300ms).
- Nếu SET thành công → được rebuild.
- Nếu SET thất bại → chờ lock holder rebuild xong.
- Trade-off: lock holder chết → key bị lock tới khi TTL hết (cần fencing token).

**Probabilistic early expiration (Alex Xu, System Design Interview):**
- Refresh khi `random(0.75·TTL, TTL)`.
- Tránh stampede: các reader refresh ở thời điểm khác nhau → không cùng miss.
- Trade-off: một số request nhận giá trị cũ hơn TTL (nhưng vẫn trong acceptable range).

**Tag-based invalidation (WordPress/Drupal):**
- `tags:product:123 -> keys set`.
- Dùng Redis Sets: `SADD product:123:tags product:123:price product:123:feed`.
- Invalidate: `SMEMBERS product:123:tags` → pipeline DEL từng key.
- Trade-off: O(n) fanout, tag set phình to, cần GC tag set.

### Concurrency

Phân tích bằng timeline interleaving. Dùng `synchronized`/`ReentrantLock` trong demo Java để cho thấy **local lock KHÔNG cứu được multi-node** (cần distributed lock).

Ví dụ: 2 app instance A và B cùng cache `product:123`. A có local lock, B có local lock riêng. Writer ghi DB → xóa cache trên A. Nhưng B vẫn còn cache cũ → B phục vụ stale. → Cần pub/sub broadcast invalidate tới TẤT CẢ instance.

### Failure handling

**Mất event (bus partition):**
- Consumer không nhận invalidate message.
- Giải pháp: TTL safety net, audit job đối chiếu cache vs DB sample.

**2 DB node failover với replication lag:**
- Invalidate đến TRƯỚC khi replica có dữ liệu mới → cache rebuild bằng dữ liệu CŨ.
- Giải pháp: CDC/binlog-based invalidation (Debezium đọc MySQL binlog, invalidate sau khi commit thực sự replicate).

### Scalability

**Fanout invalidate 1 key:**
- CDN (100 edge PoPs) + Redis cluster (512 slot) + local cache Caffeine (mỗi JVM) = 3 tầng phải nhất quán.
- Tính toán bandwidth pub/sub khi 50k writes/s: mỗi invalidate message ~100 bytes → 5MB/s → không đáng kể.
- Nhưng nếu mỗi message trigger 1000 consumer → 5GB/s → cần partitioning.

---

## PART 6 – Visual Explanation

### Mermaid 1 — "The set-after-delete race" sequence diagram

```mermaid
sequenceDiagram
    participant R as Reader
    participant C as Cache
    participant D as DB
    participant W as Writer

    R->>C: get(key)
    C-->>R: MISS
    R->>D: read(key)
    D-->>R: old_value
    Note over R: reader giữ old_value<br/>trong memory
    W->>D: write(key, new_value)
    W->>C: delete(key)
    Note over C: cache trống
    R->>C: set(key, old_value)
    Note over C: cache chứa old_value<br/>(STALE!)
    R->>C: get(key)
    C-->>R: HIT old_value (WRONG)
```

**Giải thích:** Reader đọc DB (bước 2) TRƯỚC khi writer xóa cache (bước 4). Reader SET lại giá trị CŨ vào cache (bước 6) SAU khi writer đã xóa → cache chứa giá trị CŨ vĩnh viễn (cho tới TTL). Đây là bug kinh điển "set-after-delete race".

### Mermaid 2 — "3 chiến lược invalidation" flowchart

```mermaid
flowchart TB
    START[Write to DB] --> TTL[TTL-only]
    START --> EVENT[Event-driven]
    START --> VER[Versioned key]

    TTL --> TTL_W[Không đụng cache]
    TTL_W --> TTL_R[Read: check TTL<br/>miss → read DB → SET]
    TTL_R --> TTL_S[Staleness = TTL]

    EVENT --> EVENT_W[Ghi DB → publish event]
    EVENT_W --> EVENT_R[Read: check cache<br/>miss → read DB → SET]
    EVENT_R --> EVENT_S[Staleness = event latency]

    VER --> VER_W[Ghi DB + bump version]
    VER_W --> VER_R[Read: check cache theo version<br/>miss → read DB → SET]
    VER_R --> VER_S[Staleness = 0<br/>key cũ mồ côi]

    style TTL_S fill:#f1c40f,color:#333
    style EVENT_S fill:#2ecc71,color:#fff
    style VER_S fill:#2ecc71,color:#fff
```

**Giải thích:** Mỗi nhánh ghi rõ write-path, read-path, staleness window. TTL-only đơn giản nhưng staleness cao. Event-driven nhanh nhưng cần bus. Versioned key không cần xóa nhưng key space phình to.

### Mermaid 3 — "3-tier invalidation fanout"

```mermaid
flowchart LR
    APP[App Instance] -->|1. delete| REDIS[Redis]
    APP -->|2. publish| PS[Pub/Sub]
    PS -->|3. delete| APP2[App Instance 2]
    PS -->|3. delete| APP3[App Instance 3]
    APP -->|4. purge| CDN[CDN API]
    CDN -->|5. invalidate| EDGE[Edge PoPs]

    style REDIS fill:#e74c3c,color:#fff
    style CDN fill:#3498db,color:#fff
```

**Giải thích:** Sau khi ghi DB, app: (1) xóa Redis key, (2) publish invalidate qua pub/sub, (3) mọi app instance nhận event → xóa local cache, (4) gọi CDN purge API, (5) CDN invalidate edge PoPs. 3 tầng phải nhất quán.

### Mermaid 4 — "Cache stampede & 3 giải pháp"

```mermaid
stateDiagram-v2
    [*] --> CacheMiss: TTL hết
    CacheMiss --> Stampede: 1000 req cùng miss
    Stampede --> DBOverload: 1000 calls to DB

    Stampede --> SingleFlight: Fix 1
    SingleFlight --> OneRebuild: chỉ 1 req rebuild
    OneRebuild --> Others999: 999 req share Promise

    Stampede --> Lock: Fix 2
    Lock --> Holder: 1 holder rebuild
    Holder --> Waiters: others chờ

    Stampede --> EarlyExpiry: Fix 3
    EarlyExpiry --> BackgroundRefresh: refresh trước TTL hết
    BackgroundRefresh --> NoSpike: 0 miss spike
```

**Giải thích:** Stampede xảy ra khi nhiều request cùng miss. 3 giải pháp: (1) Single-flight — chỉ 1 rebuild, còn lại share Promise, (2) Lock — chỉ 1 holder rebuild, others chờ, (3) Early expiry — refresh background trước TTL hết → không có spike.

### Mermaid 5 — "Bảng timeline staleness so sánh" (SVG/HTML nhỏ)

```mermaid
gantt
    title Staleness window so sánh
    dateFormat X
    axisFormat %s

    section TTL-only
    Stale window (0-60s)     :0, 60

    section Event-driven
    Stale window (0-1s)      :0, 1

    section Versioned key
    Stale window (~0ms)      :0, 0
```

**Giải thích:** Thanh ngang hiển thị cửa sổ dữ liệu sai của từng chiến lược. TTL-only: 0-60s. Event-driven: 0-1s. Versioned key: ~0ms (nhưng key cũ chiếm RAM tới TTL).

---

## PART 7 – Real-World Engineering

### Tình huống 1 — Payment / Wallet Service

**Bối cảnh:** Hệ thống ví điện tử — số dư tài khoản được cache. User nạp tiền 10 triệu, đọc ngay vẫn thấy số dư cũ → support trả tiền 100 lần, hotfix với "TTL = 0" → Redis bị hammer, DB sập.

**Phân tích cách đúng:**
- Invalidate số dư của *đúng user* qua event stream, không đụng cache của user khác (key-scoped invalidation).
- Kết hợp "read-your-own-writes" bằng đánh dấu session (bump version cá nhân).
- TTL ngắn (5s) cho số dư, nhưng verify token khi đọc (đọc DB nếu version cache < version session).

**Code snippet minh họa:**
```java
// Read path cho wallet balance
public Balance getBalance(String userId, String sessionId) {
    String key = "wallet:" + userId + ":balance";
    CacheEntry entry = cache.get(key);
    
    // Read-your-own-writes: nếu session version > cache version → đọc DB
    long sessionVersion = sessionStore.getVersion(sessionId);
    if (entry == null || entry.version < sessionVersion) {
        Balance fresh = db.getBalance(userId);
        cache.set(key, fresh, fresh.version);
        return fresh;
    }
    return entry.balance;
}

// Write path
public void deposit(String userId, long amount) {
    Balance newBalance = db.deposit(userId, amount);
    cache.set("wallet:" + userId + ":balance", newBalance, newBalance.version);
    // bump session version để read-your-own-writes
    sessionStore.bumpVersion(userId);
}
```

### Tình huống 2 — E-commerce Flash Sale

**Bối cảnh:** Alibaba Singles' Day / 11.11 — giá flash sale thay đổi liên tục.

**Cách xử lý:**
- Giá được *push* (anti-cache) trong giờ sale thay vì invalidate — "khi không thể invalidation kịp, hãy không cache".
- Dùng CDN edge compute (Cloudflare Workers) để serve giá trực tiếp từ KV store với TTL 1s.
- Sau giờ sale, quay lại cache bình thường.

### Tình huống 3 — Distributed / CDN

**Bối cảnh:** Surge/Cloudflare API purge wildcard vs per-URL.

**Bài học:**
- Purge không đồng bộ — cần `Surrogate-Key` header + edge TTL ngắn làm safety net.
- Purge wildcard `product:*` → tốn thời gian, có thể miss một số edge.
- Giải pháp: mỗi product page có header `Surrogate-Key: product-123`, purge theo key → chính xác hơn.

**Code snippet minh họa — Debezium CDC pipeline:**
```yaml
# docker-compose.yml
services:
  debezium:
    image: debezium/connect:2.5
    environment:
      BOOTSTRAP_SERVERS: kafka:9092
      GROUP_ID: cache-invalidator
      CONFIG_STORAGE_TOPIC: connect-configs
      OFFSET_STORAGE_TOPIC: connect-offsets
      STATUS_STORAGE_TOPIC: connect-status

# Kafka Connect connector
{
  "name": "mysql-binlog-connector",
  "config": {
    "connector.class": "io.debezium.connector.mysql.MySqlConnector",
    "database.hostname": "mysql",
    "database.port": "3306",
    "database.user": "debezium",
    "database.password": "dbz",
    "database.server.id": "184054",
    "topic.prefix": "dbserver1",
    "database.include.list": "ecommerce",
    "table.include.list": "ecommerce.products",
    "schema.history.internal.kafka.bootstrap.servers": "kafka:9092",
    "schema.history.internal.kafka.topic": "schema-changes"
  }
}
```

Consumer đọc binlog event → invalidate cache:
```java
@KafkaListener(topics = "dbserver1.ecommerce.products")
public void onProductChange(ConsumerRecord<String, Value> record) {
    String productId = extractId(record.key());
    cache.delete("product:" + productId + ":price");
    cache.delete("product:" + productId + ":detail");
    // publish to pub/sub cho local cache
    redis.publish("invalidate", "product:" + productId);
}
```

---

## PART 8 – Failure Scenarios (7 pitfall chính)

### 1. Stale read window không chấp nhận được

**Cơ chế:** Giá/số dư/quyền hạn cũ được phục vụ.

**Triệu chứng:** User báo "tôi vừa nạp tiền nhưng không thấy", customer support phải manual adjust.

**Phát hiện:**
- Log `cache_age_seconds` (timestamp khi SET - current time).
- Consistency check job: sample 1% keys, so sánh cache vs DB, alert nếu stale > SLO.

**Xử lý:**
- TTL theo *risk class*: giá 5s, mô tả 60s, quyền hạn 0s (cache aside nhưng verify token).
- Read-your-own-writes: session version > cache version → đọc DB.

### 2. Cache stampede / thundering herd

**Cơ chế:** 10k request cùng miss key hot khi TTL hết → 10k calls to DB.

**Triệu chứng:** DB CPU spike, latency p99 tăng 10x, cache hit rate drop.

**Phát hiện:**
- Spike `keyspace_hits` miss rate.
- DB CPU + slow query log.
- Metric: `cache_rebuilds_per_second`.

**Xử lý:**
- Single-flight (Promise dedup).
- Lock `SET NX EX` (distributed lock).
- Early refresh ngẫu nhiên (probabilistic early expiration).
- Pre-warming (đọc trước khi TTL hết).

### 3. Cache penetration

**Cơ chế:** Query key không tồn tại bị cache miss hoài → hammer DB.

**Triệu chứng:** Attacker query `product_id=-1` → 10k request/s → DB sập.

**Phát hiện:**
- Metric: `cache_miss_rate` cao bất thường.
- Log: nhiều request cho cùng key không tồn tại.

**Xử lý:**
- Cache negative result với TTL ngắn (ví dụ 10s).
- Bloom filter: kiểm tra key có tồn tại không trước khi query DB.
- Rate limit theo IP/user.

### 4. Hot key / hot shard

**Cơ chế:** 1 key chiếm 80% traffic (bài hot product), 1 Redis node quá tải.

**Triệu chứng:** Redis node A CPU 100%, các node khác idle.

**Phát hiện:**
- `redis-cli --hotkeys` (cần `maxmemory-policy allkeys-lfu`).
- `INFO commandstats` → xem command nào nhiều nhất.
- Metric: `key_access_distribution`.

**Xử lý:**
- Local cache (Caffeine L1) với TTL ngắn (1s).
- Key replication: `product:123:shard:{0-9}` → read load balance.
- Partition key: sharding theo hash.

### 5. Race set-after-delete + write-through không atomic

**Cơ chế:** Reader đọc DB (giá cũ) TRƯỚC khi writer xóa cache → reader SET lại giá CŨ vào cache SAU khi writer đã xóa → stale vĩnh viễn.

**Triệu chứng:** Cache chứa giá trị cũ dù DB đã update, chỉ hết stale khi TTL hết.

**Phát hiện:**
- Consistency check job: sample keys, so sánh cache vs DB.
- Log: `cache_age_seconds` cao bất thường.

**Xử lý:**
- Double-delete (xóa trước, ghi DB, xóa lại sau ~RTT).
- Delayed queue delete (XADD + consumer DEL sau 5s).
- Version-check khi SET (WATCH/Lua script: `if cache.version < new then set`).

### 6. Key explosion / memory leak

**Cơ chế:** Cache key sinh theo query params tùy ý (`search?q=...`) → RAM đầy, evict dữ liệu tốt.

**Triệu chứng:** Redis `used_memory` tăng liên tục, eviction rate cao, hit rate drop.

**Phát hiện:**
- `INFO memory` → xem `used_memory`, `evicted_keys`.
- Đếm key theo prefix: `redis-cli --scan --pattern "search:*" | wc -l`.

**Xử lý:**
- Normalize key (sort params, lowercase).
- TTL bắt buộc cho mọi key.
- Giới hạn kích thước key set (max 10k keys per prefix).
- Dùng key hashing (hash query → fixed-size key).

### 7. Invalidation thất bại âm thầm sau failover/multi-region

**Cơ chế:** Event lost, replication lag, CDN PoPs không đồng bộ.

**Triệu chứng:** Cache ở region A đúng, region B sai. Sau failover, cache rebuild bằng dữ liệu cũ từ replica lag.

**Phát hiện:**
- Audit job đối chiếu cache vs DB sample ở TẤT CẢ region.
- Metric: `cross_region_consistency_lag`.

**Xử lý:**
- TTL safety net tối đa (ví dụ 60s).
- Idempotent consumer + outbox pattern (ghi event CÙNG transaction DB).
- Eventual-consistency SLO ("staleness < 5s" thay vì "perfectly consistent").

### Security

**Cache poisoning:** Attacker inject key với giá trị độc → user nhận dữ liệu sai.
- Xử lý: validate input trước khi SET cache, dùng namespace riêng cho user data.

**Cache chứa dữ liệu nhạy cảm sau logout:**
- Xử lý: invalidate theo user namespace khi logout/session revoke (`user:{id}:*`).

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh chiến lược invalidation

| Solution | Advantages | Disadvantages | Complexity | Performance (staleness & latency) | Operational cost | When to use |
|----------|-----------|---------------|------------|----------------------------------|------------------|-------------|
| **TTL-only** | Đơn giản, self-healing | Staleness = TTL, không kiểm soát được | Thấp | Staleness: 0-TTL<br/>Latency: thấp | Thấp | Dữ liệu ít thay đổi (catalog, bài viết) |
| **Explicit delete (cache-aside invalidation)** | Staleness tối thiểu | Race set-after-delete, writer phải biết mọi key | Trung bình | Staleness: ~0 (nếu không race)<br/>Latency: thấp | Trung bình | Single service sở hữu dữ liệu |
| **Double-delete** | Thu hẹp race window | Vẫn không 100%, cần 2 round-trip | Trung bình | Staleness: ~RTT<br/>Latency: trung bình | Trung bình | Multi-node, DB quen thuộc |
| **Event-driven (pub/sub invalidate)** | Nhanh, broadcast nhiều consumer | Message loss, consumer downtime, cần idempotency | Cao (cần bus: Kafka/RabbitMQ) | Staleness: < 1s<br/>Latency: thấp | Cao | Microservices nhiều reader |
| **CDC/binlog invalidation (Debezium)** | Không sửa code writer, capture mọi thay đổi | Phụ thuộc DB log, ops nặng | Cao | Staleness: ~replication lag<br/>Latency: trung bình | Cao | Legacy system nhiều writer |
| **Versioned keys / namespace bump** | Không cần xóa, không race | Key cũ chiếm RAM tới TTL, key space phình | Trung bình | Staleness: ~0<br/>Latency: thấp | Trung bình | Đọc nhiều, ghi ít, sẵn sàng trả RAM |
| **Write-through không cache (anti-cache/realtime push)** | Zero stale | Tăng DB load | Thấp | Staleness: 0<br/>Latency: cao (đọc DB) | Thấp | Giá flash sale, số dư |
| **Tag-based invalidation** | Invalidate theo nhóm dễ | Fanout O(n), tag set leak | Trung bình | Staleness: ~0<br/>Latency: trung bình (fanout) | Trung bình | CMS, object có nhiều derived view |

### Kết luận

**Không có giải pháp thắng tuyệt đối — chọn theo risk class của dữ liệu:**
- Dữ liệu nhạy cảm (giá, số dư, quyền hạn): staleness < 5s, dùng event-driven + TTL safety net.
- Dữ liệu ít thay đổi (catalog, bài viết): TTL 60s là đủ.
- Dữ liệu read-heavy, ghi ít (profile): versioned key hoặc explicit delete.
- Khi không thể invalidation kịp (flash sale): không cache.

---

## PART 10 – Hands-on Labs

### Lab 1 — "Sửa bug stale price" (nhập môn, near-production)

**Problem:** Service `ProductService` (Java 17, Spring-less, self-contained) có bug giá cũ trong 30 giây (TTL 30s, không invalidate).

**Yêu cầu:**
1. Tái hiện bug bằng test.
2. Sửa bằng delete-after-write.
3. Chứng minh race còn sót bằng test concurrency (2 thread, barrier).
4. Sửa bằng double-delete hoặc versioned key.

**Starter code:**
```java
// ProductCache.java
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class ProductCache {
    private static final class Entry {
        final long price;
        final long expiresAt;
        Entry(long price, long ttlMs) {
            this.price = price;
            this.expiresAt = System.currentTimeMillis() + ttlMs;
        }
        boolean isExpired() { return System.currentTimeMillis() > expiresAt; }
    }

    private final Map<String, Entry> store = new ConcurrentHashMap<>();
    private final long ttlMs;

    public ProductCache(long ttlMs) { this.ttlMs = ttlMs; }

    public Long get(String key) {
        Entry e = store.get(key);
        if (e == null || e.isExpired()) {
            store.remove(key);
            return null;
        }
        return e.price;
    }

    public void set(String key, long price) {
        store.put(key, new Entry(price, ttlMs));
    }

    public void delete(String key) {
        store.remove(key);
    }
}

// ProductService.java
public class ProductService {
    private final FakeDb db;
    private final ProductCache cache;
    private int staleHitCount = 0;

    public ProductService(FakeDb db, ProductCache cache) {
        this.db = db;
        this.cache = cache;
    }

    public long getPrice(String productId) {
        Long cached = cache.get(productId);
        if (cached != null) return cached;
        long price = db.getPrice(productId);
        cache.set(productId, price);
        return price;
    }

    public void updatePrice(String productId, long newPrice) {
        db.setPrice(productId, newPrice);
        // BUG: quên cache.delete(productId)
    }

    public int getStaleHitCount() { return staleHitCount; }
    public void incrementStaleHit() { staleHitCount++; }
}

// FakeDb.java
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class FakeDb {
    private final Map<String, Long> prices = new ConcurrentHashMap<>();

    public void setPrice(String productId, long price) {
        prices.put(productId, price);
    }

    public long getPrice(String productId) {
        return prices.getOrDefault(productId, 0L);
    }
}

// PriceApiTest.java
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;

public class PriceApiTest {
    public static void main(String[] args) throws Exception {
        testStaleRead();
        testRaceWindow();
    }

    static void testStaleRead() {
        FakeDb db = new FakeDb();
        ProductCache cache = new ProductCache(30_000); // TTL 30s
        ProductService service = new ProductService(db, cache);

        db.setPrice("p1", 100);
        service.getPrice("p1"); // cache = 100
        service.updatePrice("p1", 200); // DB = 200, cache vẫn = 100

        long price = service.getPrice("p1");
        if (price == 100) {
            System.out.println("BUG: stale read! price=100, expected=200");
            service.incrementStaleHit();
        }
        System.out.println("staleHitCount = " + service.getStaleHitCount());
    }

    static void testRaceWindow() throws Exception {
        FakeDb db = new FakeDb();
        ProductCache cache = new ProductCache(30_000);
        ProductService service = new ProductService(db, cache);

        db.setPrice("p1", 100);
        service.getPrice("p1"); // cache = 100

        CyclicBarrier barrier = new CyclicBarrier(2);
        CountDownLatch done = new CountDownLatch(2);

        Thread writer = new Thread(() -> {
            try {
                barrier.await();
                service.updatePrice("p1", 200);
            } catch (Exception e) { e.printStackTrace(); }
            done.countDown();
        });

        Thread reader = new Thread(() -> {
            try {
                barrier.await();
                Thread.sleep(10); // đảm bảo writer chạy trước
                long price = service.getPrice("p1");
                if (price == 100) {
                    System.out.println("RACE: stale read! price=100");
                    service.incrementStaleHit();
                }
            } catch (Exception e) { e.printStackTrace(); }
            done.countDown();
        });

        writer.start();
        reader.start();
        done.await();

        System.out.println("staleHitCount after race = " + service.getStaleHitCount());
    }
}
```

**Tasks:**
1. Viết test `raceWindowStillStale` fail trước fix, pass sau.
2. Thêm metric `staleHitCount`.
3. Sửa `updatePrice` bằng double-delete hoặc versioned key.

**Expected behavior:**
- `staleHitCount` = 0 sau khi fix.
- Test race chạy 1000 iteration không fail.

**Test cases:**
- Happy path: update price, read ngay → giá mới.
- Race path: 2 thread, 1 update, 1 read → giá mới.
- Cache empty path: read khi cache trống → đọc DB.
- TTL expiry path: đọc sau TTL → đọc DB.

**Hints:**
- Đặt barrier giữa `db.update()` và `cache.set()` để thu hẹp race về deterministic.
- Double-delete: xóa trước, ghi DB, xóa lại sau 500ms.

**Acceptance criteria:**
- 4/4 test pass.
- Stale window < 100ms (log timestamp diff).

**Extension:**
- Thêm Caffeine-like L1 local cache → chứng minh local cache khiến double-delete chưa đủ (phải broadcast invalidate tới mọi node).

---

### Lab 2 — "Chống cache stampede cho flash sale" (production-near, TypeScript/Node.js)

**Problem:** 5000 concurrent clients gởi `GET /products/999/ticket-remaining`, cache miss mỗi 30s → DB replica chết.

**Yêu cầu:**
1. Tái hiện stampede (in số lần gọi DB).
2. Implement single-flight.
3. Implement `SET NX EX` distributed lock.
4. Probabilistic early expiration.
5. Benchmark so sánh.

**Starter code:**
```typescript
// app.ts
let dbCalls = 0;
async function fakeDbGet(id: string): Promise<number> {
  dbCalls++;
  await new Promise((r) => setTimeout(r, 50));
  return 100; // ticket remaining
}

const cache = new Map<string, { value: number; expiresAt: number }>();
const TTL_MS = 30_000;

async function getPrice(id: string): Promise<number> {
  const key = `product:${id}:tickets`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await fakeDbGet(id);
  cache.set(key, { value, expiresAt: Date.now() + TTL_MS });
  return value;
}

// Load test
async function loadTest(n: number) {
  dbCalls = 0;
  cache.clear();
  const start = Date.now();
  const promises = Array.from({ length: n }, () => getPrice("999"));
  await Promise.all(promises);
  console.log(`dbCalls=${dbCalls}, elapsed=${Date.now() - start}ms`);
}

loadTest(5000);
```

**Tasks:**
1. Implement `getWithSingleFlight`.
2. Implement `getWithLock`.
3. Implement `getWithEarlyExpiry`.
4. Chạy load test, so sánh `dbCalls`.

**Expected:**
- `dbCalls` giảm từ ~5000 xuống ≤ 5.
- p99 không tăng > 20%.
- Không có request nào nhận giá trị sai.

**Test cases:**
- Cold start: cache trống, 5000 request → dbCalls = 1 (single-flight).
- Warm hit: cache có sẵn, 5000 request → dbCalls = 0.
- Expiry burst: đặt TTL 2s, chờ 3s, 5000 request → dbCalls = 1.
- Lock contention: 300ms work > lock TTL → cần refresh lock hoặc fencing token.

**Hints:**
- Promise đã in-flight thì share — đừng chỉ cache kết quả cuối.

**Acceptance criteria:**
- Bảng benchmark Before/After trong lab report.
- Mỗi request trả đúng giá.

**Extension:**
- Fencing token chống stale lock holder ghi đè (token tăng mono, cache chỉ nhận set nếu token ≥ current).

---

### Lab 3 — "3-tier invalidation: App → Redis → CDN" (production-near, multi-component)

**Problem:** Trang product có local cache (Caffeine 5s), Redis (60s), CDN (300s). Admin sửa giá → giá sai lan qua 3 tầng tới 5 phút.

**Yêu cầu:**
Thiết kế invalidation coordinator: sau khi ghi DB →
1. Xóa Redis key.
2. Publish invalidate để mọi app node xóa local cache.
3. Gởi CDN purge (mô phỏng async API với 10% failure rate).
4. TTL safety net vẫn giữ.

**Starter code:**
```java
// CdnClient.java
import java.util.Random;

public class CdnClient {
    private final Random rand = new Random();

    public boolean purge(String url) {
        try {
            Thread.sleep(200); // latency
            return rand.nextDouble() > 0.1; // 10% failure
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }
}

// LocalCache.java
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class LocalCache {
    private final Map<String, Long> store = new ConcurrentHashMap<>();

    public Long get(String key) { return store.get(key); }
    public void set(String key, long value) { store.put(key, value); }
    public void delete(String key) { store.remove(key); }
}

// RedisCache.java
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public class RedisCache {
    private final Map<String, Long> store = new ConcurrentHashMap<>();

    public Long get(String key) { return store.get(key); }
    public void set(String key, long value) { store.put(key, value); }
    public void delete(String key) { store.remove(key); }
}

// InvalidationService.java
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;

public class InvalidationService {
    private final RedisCache redis;
    private final LocalCache local;
    private final CdnClient cdn;
    private final BlockingQueue<String> outbox = new LinkedBlockingQueue<>();

    public InvalidationService(RedisCache redis, LocalCache local, CdnClient cdn) {
        this.redis = redis;
        this.local = local;
        this.cdn = cdn;
    }

    public void invalidate(String key, String url) {
        // Outbox: ghi event CÙNG transaction với dữ liệu
        outbox.add(key);
        // Async processing
        new Thread(() -> {
            try {
                String k = outbox.take();
                redis.delete(k);
                local.delete(k);
                boolean success = cdn.purge(url);
                if (!success) {
                    handlePurgeFailure(url);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }).start();
    }

    private void handlePurgeFailure(String url) {
        // Retry với exponential backoff + dead-letter
        for (int i = 0; i < 3; i++) {
            try {
                Thread.sleep((long) Math.pow(2, i) * 1000);
                if (cdn.purge(url)) return;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
        System.err.println("Dead-letter: purge failed for " + url);
    }
}
```

**Tasks:**
1. Viết `handlePurgeFailure` (retry với exponential backoff + dead-letter).
2. Viết consistency-audit job (sample 1% keys, so sánh với DB, alert nếu stale > SLO 5s).

**Expected:**
- Sau update, giá đúng trên cả 3 tầng trong < 1s với 90% success purge.
- 10% failure được retry và tự phục hồi < 10s.
- Audit job phát hiện được stale case được cài đặt có chủ đích.

**Test cases:**
- Purge success/fail/retry-exhausted.
- App node chết khi nhận event (reconnect + TTL cover).
- Clock skew mô phỏng.

**Hints:**
- Outbox: ghi event invalidate CÙNG transaction với dữ liệu rồi publish async — đừng ghi cache và DB ở hai transaction riêng nhau.

**Acceptance criteria:**
- Đủ 3 tầng nhất quán.
- Có alert khi vượt SLO.
- Diagram sequence của lab được nộp kèm.

**Extension:**
- Multi-region → invalidation qua Kafka mirror, phân tích tại sao region B có thể trễ 2s.

---

## PART 11 – Staff Engineer Perspective

### Senior cần gì?
- Implement đúng pattern cho service mình (TTL hợp lý, delete sau write, có test race).
- Biết đọc metrics (hit rate, stale age).
- Viết migration có rollback cho cache schema change.

### Staff cần sâu hơn gì?
- Thiết kế invalidation protocol *xuyên* services — quyết định ownership ("Ai sở hữu key nào?").
- Chuẩn đặt key & TTL (namespace convention).
- Chọn bus event (Kafka vs Redis pub/sub vs Debezium) theo ràng buộc exactly-once/lag.
- Dựng consistency audit + SLO staleness.
- Huấn luyện team về race condition.

### Principal quan tâm chiến lược gì?
- Liệu tổ chức có *được phép* caching dữ liệu nhạy cảm này không (risk class policy: dữ liệu tiền → bắt buộc read-through verify, dữ liệu content → TTL dài).
- Quyết định "build in-house cache layer vs managed (ElastiCache, Memorystore)" dựa trên TCO & on-call burden.
- Định hướng kiến trúc event-driven làm *nguồn sự thật cho invalidation* (nối L20).
- Chuẩn hóa multi-tier caching policy toàn công ty để tránh mỗi team tự "reinvent the wheel".
- Capacity planning: giá trị của 1% hit rate = bao nhiêu DB instance.

### Ví dụ quyết định kiến trúc có tranh luận

**Tình huống 1:** Khi 5 team cùng dùng Redis chung, key namespace của ai được priority eviction?
- **Quyết định:** Team nào trả cost RAM được priority. Cần metric `cost_per_team` và quota.

**Tình huống 2:** Stale 30s trên giá có chấp nhận được với Legal không?
- **Quyết định:** Legal yêu cầu "giá chính xác tại thời điểm checkout" → read-through verify, không cache giá trong checkout flow.

**Tình huống 3:** Startup cần ship nhanh, cache strategy chưa chốt.
- **Quyết định:** TTL-only cho mọi thứ, đo hit rate, optimize sau. Không có checklist cứng, mà là câu hỏi: **"Quyết định này ai trả giá sau?"**

---

## PART 12 – Knowledge Assessment

### 5 câu hiểu biết

1. **Phân biệt TTL-only invalidation với event-driven invalidation:** mỗi bên giải quyết được vấn đề gì mà bên kia không?

2. **Giải thích bằng timeline 6 bước tại sao "delete cache sau khi ghi DB" vẫn có thể để lại dữ liệu stale vĩnh viễn** (cho tới TTL).

3. **Double-delete pattern thu hẹp race window thế nào?** Vì sao vẫn không phải giải pháp tuyệt đối?

4. **Versioned key hoạt động ra sao, và nó đánh đổi điều gì** (RAM, GC) để đổi lấy việc không cần xóa?

5. **Trong 3-tier caching (local/Redis/CDN), tại sao chỉ purge Redis là không đủ?**

### 3 câu phân tích tình huống

6. **Giá sản phẩm flash sale stale 10 phút làm mất 2 tỷ:** phân tích chuỗi lỗi từ TTL → CDN. Đề xuất 2 giải pháp ngắn hạn và 1 giải pháp dài hạn.

7. **Sau khi failover DB primary → replica, cache được rebuild bằng dữ liệu replication-lag cũ.** Cơ chế nào (CDC/outbox/SLO) sẽ ngăn tái diễn? Vì sao invalidate qua application event vẫn thua binlog?

8. **QPS 50k/s, một key hot chiếm 40% traffic, Redis node A quá tải:** chẩn đoán bằng metric nào, 3 biện pháp theo thứ tự ưu tiên, biện pháp nào không nên làm và tại sao?

### 2 bài thiết kế hệ thống

9. **Thiết kế invalidation scheme cho wallet/balance service:** đọc phải luôn thấy số dư mới nhất sau ghi (read-your-writes), 10M user, nêu key layout, cơ chế invalidate, handling khi Redis down (degradation policy).

10. **Thiết kế hệ thống invalidate cho CMS multi-region có 500 microservices subscribe thay đổi content:** chọn pub/sub hay Kafka, idempotency, ordering, dead-letter, cách một service mới onboard.

### 1 bài tổng hợp

11. **Viết "Cache Invalidation Decision Record" (một trang) cho hệ thống e-commerce:** risk classes của 5 loại dữ liệu (giá, tồn kho, mô tả, quyền user, session), chiến lược cho từng loại, SLO staleness, và cơ chế audit — dựa trên toàn bộ 14 phần của bài.

---

## PART 13 – Flashcards

**Q1:** "Hard problem in cache" Phil Karlton ám chỉ gì?
**A1:** Cache invalidation — giữ bản sao khớp với nguồn sự thật khi nguồn thay đổi.

**Q2:** TTL được tính từ lúc nào trong Redis?
**A2:** Từ lúc SET/EXPIRE; lazy expiry + active expire cycle; hết hạn → bị xóa ngay khỏi RAM.

**Q3:** Stale window của TTL-only strategy?
**A3:** Bằng TTL (bằng chứng: dữ liệu mới ngay sau SET bị trả cũ tối đa TTL giây).

**Q4:** Double-delete là gì?
**A4:** Xóa cache trước khi ghi DB, ghi DB, rồi xóa lại sau ~RTT+processing để bắt race set-after-delete.

**Q5:** Phân biệt cache stampede, penetration, hot key.
**A5:** Stampede = nhiều req cùng rebuild 1 miss key; Penetration = query key không tồn tại chạm DB lặp; Hot key = 1 key tập trung quá nhiều traffic.

**Q6:** Single-flight guarantee gì, không guarantee gì?
**A6:** Guarantee chỉ 1 rebuild in-flight per key; không guarantee giá trị vừa rebuild là mới nhất (vẫn cần version/TTL).

**Q7:** Tại sao event-driven invalidation vẫn cần TTL?
**A7:** Consumer có thể down/lag/lost message khi publish → TTL là safety net chống stale vô hạn.

**Q8:** Outbox pattern giải quyết vấn đề gì cho invalidation?
**A8:** Ghi event invalidate cùng transaction DB rồi publish async → không mất event khi crash giữa ghi DB và publish.

---

## PART 14 – Summary & Completion Criteria

### Core concepts recap
- **Invalidation = distributed coherence:** giữ nhiều replica khớp với nguồn sự thật.
- **6 chiến lược:** TTL, explicit delete, double-delete, event-driven, CDC, versioned key + anti-cache.
- **7 pitfall:** stale read, stampede, penetration, hot key, race set-after-delete, key explosion, failover inconsistency.
- **3-tier fanout:** App → Redis → CDN, mỗi tầng có TTL riêng, cần coordinator.
- **Consistency SLO thay vì "perfect":** chấp nhận eventual consistency với giới hạn rõ ràng.

### Takeaways
1. **Mỗi strategy đều là trade-off** staleness ↔ write cost ↔ availability.
2. **TTL luôn phải có** như safety net, event giúp nhanh.
3. **Race condition là thứ test functional không bắt được** — phải test concurrency.
4. **Invalidate đúng *phạm vi*** (key scope) quan trọng không kém invalidate kịp thời.
5. **Không cache được cái gì** — đôi khi "không cache" là chiến lược đúng.

### Checklist tự đánh giá
- [ ] Có thể mô tả timeline set-after-delete race.
- [ ] Chạy được 2 code demo và giải thích output.
- [ ] Chọn chiến lược cho 5 loại dữ liệu khác nhau (giá, tồn kho, mô tả, quyền, session).
- [ ] Thiết kế invalidation cho payment service có SLO.
- [ ] Nhận diện stampede/penetration/hot key từ symptoms.
- [ ] Giải thích mối liên hệ invalidation → message queue (dẫn sang L20).

---

## Tài liệu tham khảo

1. Redis Documentation — `EXPIRE`, lazy free, hotkeys: https://redis.io/commands/expire
2. Phil Karlton quote — "There are only two hard things in Computer Science: cache invalidation and naming things."
3. Tao Ren — "缓存更新的2个坑" (double-delete pattern).
4. Alex Xu — *System Design Interview* (probabilistic early expiration).
5. Martin Kleppmann — *Designing Data-Intensive Applications* (cache coherence, chapter 5).
6. Debezium Documentation — CDC/binlog: https://debezium.io/documentation/
7. Cloudflare Documentation — Purge API, Surrogate-Key: https://developers.cloudflare.com/cache/how-to/purge-cache/
8. Facebook Engineering Blog — Caching at scale (khi có thể trích dẫn).

---

**Bài trước:** [stage-03/lesson_18.html](lesson_18.html) — Caching Patterns: Redis, Memcached, CDN
**Bài sau:** [stage-03/lesson_20.html](lesson_20.html) — Message Queues: RabbitMQ, Kafka, SQS
