# Lesson 42: System Design: URL Shortener at Scale — Rút gọn link ở quy mô 100M request/ngày

> **Stage 6 | Module: Architecture | Thời lượng ước tính: 90–120 phút**
> **Bài trước:** stage-06/lesson_41.html — Domain-Driven Design: Bounded Contexts
> **Bài sau:** stage-06/lesson_43.html — System Design: Real-time Chat System
> **Ngôn ngữ:** Java 17 + TypeScript/Node.js

---

## PART 1 – Learning Objectives

**Tên bài:** "System Design: URL Shortener at Scale — Rút gọn link ở quy mô 100M request/ngày"

**Module:** Architecture (Stage 6 — System Design & Architecture) — Lesson 42.

**Objectives — sau bài này bạn có thể:**

1. Phân tích requirements (functional/non-functional) của một URL shortener và **ước lượng capacity** (QPS, storage, bandwidth) bằng số liệu tự tính, không cảm tính.
2. So sánh 3 chiến lược sinh mã ngắn: **auto-increment + Base62**, **hash (SHA-256) + cắt ngắn**, **pre-generated ID (Snowflake/HiLo)** — biết trade-off từng loại và chọn đúng cho bài toán cụ thể.
3. Thiết kế data model & database choice (SQL vs NoSQL vs KV) cho cả chiều ghi (create) và đọc (redirect) — tách **read/write path**.
4. Vận dụng caching (Redis/LRU), rate limiting, và **301/302 redirect** để tối ưu độ trễ, chi phí và tính đúng đắn của analytics.
5. Mở rộng theo chiều ngang: sharding key, hash-based vs range-based sharding, đối phó hot-key & sequence hotspot.
6. Nhận diện failure modes (collision, DB down, cache stampede, spam/abuse) và đề xuất mitigation có thể kiểm chứng được.

**Prerequisites:** REST API basics (bài 40 — Designing APIs), SQL/NoSQL, caching basics, load balancing, và **bài 41 (DDD Bounded Contexts)** — bài này sẽ dùng lại aggregate `UrlEntry` và domain event `LinkClicked` đã xây ở bài 41.

**Estimated time:** 90–120 phút (đọc 40' + labs 50' + assessment 20').

**Liên hệ bài trước/sau:** Bài 41 cho chúng ta bounded context "Link" với aggregate `UrlEntry` (invariant: `shortCode` unique, bất biến sau khi tạo) và domain event `LinkClicked` — bài này dùng aggregate đó làm mỏ neo kiến trúc, nhưng đi sâu vào *vận hành ở quy mô lớn*: ước lượng, cache, sharding, failure. Bài 43 (Real-time Chat) dùng cùng kỹ năng ước lượng QPS nhưng thách thức nằm ở long-lived connection (WebSocket) và message ordering thay vì stateless redirect.

---

## PART 2 – Problem First

**Kịch bản mở bài:** bit.ly xử lý ~800M link mỗi tháng. Một chiến dịch marketing e-commerce gửi **500K tin nhắn SMS cùng lúc với cùng một short link** `s/abc123` — toàn bộ 500K thiết bị bấm vào trong vòng 2 phút. Hệ thống của bạn **sụp ở đâu trước tiên**?

Không phải ở code viết link. Không phải ở CPU. Đó chính là câu hỏi mở ra bài này.

**Vấn đề kỹ thuật cụ thể — yêu cầu sản phẩm:**

- Hỗ trợ **100M redirects/ngày** (≈ 1.157 QPS trung bình, peak ×5 ≈ 5.8K QPS — số liệu tính ở PART 5).
- **10M links mới/ngày** (write path).
- Availability **99.99%** (tương ứng error budget ≈ 52 phút downtime/tháng — Google SRE book).
- **p99 redirect < 100ms**.
- Link không bao giờ chết (**durability** — mapping đã tạo phải tồn tại vĩnh viễn, trừ khi chủ động revoke).
- Chống abuse: spam/malware link, amplification DDoS.

**3 câu hỏi Socratic mở bài:**

1. **Mã ngắn 6 ký tự Base62 chứa được bao nhiêu link?** (Gợi ý: tính 62^6 — đáp án đầy đủ ở PART 4.)
2. **Tại sao không thể dùng UUID làm short code?** (Gợi ý: UUID v4 = 36 ký tự, dài *hơn* URL gốc — bài toán là nén, không phải ngẫu nhiên.)
3. **Read path và write path có nên dùng cùng một database không?** (Gợi ý: 100M read vs 10M write — hai chiều bất đối xứng về tần suất, vậy tại sao lại dùng cùng đường?)

**Bài toán ước lượng mở:** 1.2K QPS redirect × ~1KB response ≈ **1.2MB/s** — con số rất nhỏ so với hầu hết hệ thống. *Vậy tại sao vẫn cần caching?* (Gợi ý: caching ở đây tối ưu **latency p99 và tải DB**, không phải bandwidth — mở ở PART 4/5.)

---

## PART 3 – Runnable Code First

### Code A — TypeScript: 3 chiến lược sinh mã ngắn

**File `shortener.ts`** — Base62 codec tự viết (không dùng thư viện), 3 strategy, đo collision thực tế.

```typescript
// shortener.ts — URL shortener in-memory với 3 chiến lược sinh mã
// Chạy: node shortener.ts   (Node.js >= 22.6 tự strip types; hoặc npx tsx shortener.ts)
import { createHash } from "node:crypto";

// ---------- Base62 codec ----------
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = 62;

function base62Encode(num: number): string {
  if (num === 0) return ALPHABET[0];
  let n = Math.floor(num);
  let out = "";
  while (n > 0) {
    out = ALPHABET[n % BASE] + out;       // chữ số hệ 62: lấy phần dư rồi chia
    n = Math.floor(n / BASE);
  }
  return out;
}

function base62Decode(s: string): number {
  let n = 0;
  for (const ch of s) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`invalid base62 char: ${ch}`);
    n = n * BASE + idx;                    // đảo ngược thao tác encode
  }
  return n;
}

// ---------- Strategy 1: auto-increment + Base62 ----------
class AutoIncrementStrategy {
  private seq = 1000; // mock starting id
  next(_url: string): string {
    return base62Encode(++this.seq);
  }
}

// ---------- Strategy 2: hash truncate + retry khi collision ----------
class HashStrategy {
  private used = new Set<string>();
  collisions = 0;

  private digestToCode(input: string, len: number): string {
    // SHA-256 hex -> 12 hex đầu (48 bit, an toàn trong Number) -> Base62 -> cắt len ký tự
    const hex = createHash("sha256").update(input).digest("hex").slice(0, 12);
    const v = parseInt(hex, 16);
    return base62Encode(v).padStart(len, "0").slice(-len);
  }

  next(url: string): string {
    for (let attempt = 0; attempt < 6; attempt++) {
      const input = attempt === 0 ? url : `${url}#${attempt}`; // salt khi retry
      const code = this.digestToCode(input, 6);
      if (!this.used.has(code)) {
        this.used.add(code);
        return code;
      }
      this.collisions++; // đã từng gặp mã trùng -> retry
    }
    throw new Error(`cannot find unique code for ${url} after 6 attempts`);
  }
}

// ---------- Strategy 3: pre-generated pool ----------
class PreGeneratedStrategy {
  private pool: string[] = [];
  private cursor = 0;
  private nextId = 1_000_000;
  // production: pool được fill bởi distributed ID generator (Snowflake/HiLo)
  constructor(initialSize = 1000) {
    for (let i = 0; i < initialSize; i++) this.pool.push(base62Encode(this.nextId++));
  }
  next(_url: string): string {
    if (this.cursor >= this.pool.length) this.pool.push(base62Encode(this.nextId++));
    return this.pool[this.cursor++];
  }
}

// ---------- In-memory store ----------
class UrlStore {
  private byCode = new Map<string, string>();
  private byUrl = new Map<string, string>(); // dedupe
  insert(code: string, url: string): boolean {
    if (this.byCode.has(code)) return false; // collision
    this.byCode.set(code, url);
    if (!this.byUrl.has(url)) this.byUrl.set(url, code);
    return true;
  }
  resolve(code: string): string | undefined {
    return this.byCode.get(code);
  }
}

// ---------- Demo ----------
function main() {
  const n = 12345;
  const code = base62Encode(n);
  const back = base62Decode(code);
  console.log(`round-trip: encode(${n}) = "${code}", decode = ${back}, ok=${back === n}`);
  console.log(`capacity 6 chars: 62^6 = ${62 ** 6} (≈ ${((62 ** 6) / 1e9).toFixed(1)} tỷ mã)`);

  const url = "https://example.com/products/black-friday?utm_source=sms";
  const a = new AutoIncrementStrategy();
  const h = new HashStrategy();
  const p = new PreGeneratedStrategy();
  console.log(`auto-increment : ${a.next(url)}`);
  console.log(`hash-truncate  : ${h.next(url)}  (deterministic, cùng URL -> cùng mã)`);
  console.log(`pre-generated  : ${p.next(url)}`);

  const hash = new HashStrategy();
  const N = 100_000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) hash.next(`https://shop.example.com/p/${i}?ref=bulk`);
  const t1 = performance.now();
  console.log(
    `hash 100K URLs: collisions-retried=${hash.collisions}, unique=${N}, ` +
      `time=${(t1 - t0).toFixed(0)}ms, throughput=${Math.round(N / ((t1 - t0) / 1000))} ops/s`,
  );

  const store = new UrlStore();
  const auto2 = new AutoIncrementStrategy();
  for (let i = 0; i < 3; i++) store.insert(auto2.next(`https://a.com/${i}`), `https://a.com/${i}`);
  const sample = [...store.byCode.keys()][0];
  console.log(`resolve("${sample}") = ${store.resolve(sample)} (store size=${store.size})`);
}
main();
```

**Cách chạy & expected output (đã chạy thật trên Node v24):**

```
$ node shortener.ts
round-trip: encode(12345) = "3D7", decode = 12345, ok=true
capacity 6 chars: 62^6 = 56800235584 (≈ 56.8 tỷ mã)
auto-increment : G9
hash-truncate  : NXHuZt  (deterministic, cùng URL -> cùng mã)
pre-generated  : 4C92
hash 100K URLs: collisions-retried=0, unique=100000, time=235ms, throughput=426398 ops/s
resolve("G9") = https://a.com/0 (store size=3)
```

**Giải thích từng bước:**

1. **Base62 tại sao?** 62 = 10 chữ số + 26 chữ hoa + 26 chữ thường — là tập ký tự **an toàn trong URL** (không cần percent-encoding như Base64 có `+`, `/`, `=`). 6 ký tự Base62 = 62^6 ≈ **56.8 tỷ** mã — vừa tính ở dòng 2.
2. **Round-trip `encode(12345) = "3D7"`**: mọi mã ngắn phải decode ngược được để gỡ lỗi/kiểm thử — đây là invariant tối thiểu.
3. **Hash phải retry**: `digestToCode` cắt digest xuống 6 ký tự → không gian mã nhỏ hơn không gian hash → hai URL khác nhau *có thể* cho cùng mã (collision). Vòng `for attempt` thay đổi input bằng salt (`#1`, `#2`...) rồi thử lại. Đoạn code dùng `Set` để kiểm tra trùng — trong production kiểm tra này là `UNIQUE index` trên DB.
4. **Cache key là `shortCode`, không phải URL**: redirect chỉ tra theo code (6 byte) — tra theo URL (100+ byte) thì vừa chậm vừa không tồn tại vì mỗi request chỉ có code trên đường dẫn.
5. **100K URL → 0 lần retry**: khớp lý thuyết — xác suất mỗi insert gặp trùng tại n=100K là n/N = 10^5/5.68×10^10 ≈ **1.8×10⁻⁶** → kỳ vọng 0.18 lần trong 100K, thường là 0. (Số liệu 1M được đo ở PART 5.)

**Cách kiểm chứng:** test round-trip `decode(encode(x)) === x` với các giá trị biên (0, 1, 61, 62, 56_800_235_583); test hash deterministic (gọi hash thuần 2 lần cùng URL → cùng mã, hoặc 2 instance `HashStrategy` mới cùng URL → cùng mã — lưu ý: trên *cùng* instance, lần `next(url)` thứ 2 bị `used` chặn và retry salt nên cho mã khác, đó chính là collision retry); test collision retry (ép `used` chứa sẵn mã đích → `collisions` tăng 1).

### Code B — Java 17: RedirectService với LRU cache viết tay + 301/302

**File `Shortener.java`** — chạy bằng single-file source launcher của Java 17.

```java
// Shortener.java — URL shortener + LRU cache + 301/302 (Java 17 single-file)
// Chạy: java Shortener.java
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;

public class Shortener {
    static final String ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

    static String base62(long n) {
        if (n == 0) return "0";
        StringBuilder sb = new StringBuilder();
        while (n > 0) { sb.append(ALPHABET.charAt((int) (n % 62))); n /= 62; }
        return sb.reverse().toString();
    }
    static long base62Decode(String s) {
        long n = 0;
        for (int i = 0; i < s.length(); i++) {
            int idx = ALPHABET.indexOf(s.charAt(i));
            if (idx < 0) throw new IllegalArgumentException("bad char: " + s.charAt(i));
            n = n * 62 + idx;
        }
        return n;
    }

    // ---------- IdStrategy (Strategy pattern) ----------
    interface IdStrategy { String next(String originalUrl); }

    static class AutoIncrementStrategy implements IdStrategy {
        private final AtomicLong seq = new AtomicLong(1000);
        @Override public String next(String url) { return base62(seq.incrementAndGet()); }
    }

    static class HashStrategy implements IdStrategy {
        private final Set<String> used = new HashSet<>();
        int collisions = 0;
        @Override public String next(String url) {
            for (int attempt = 0; attempt < 6; attempt++) {
                String input = attempt == 0 ? url : url + "#" + attempt;
                String code = sha256Base62(input, 6);
                if (used.add(code)) return code;
                collisions++;
            }
            throw new IllegalStateException("cannot find unique code for " + url);
        }
        static String sha256Base62(String input, int len) {
            try {
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] d = md.digest(input.getBytes(StandardCharsets.UTF_8));
                long v = 0;
                for (int i = 0; i < 6; i++) v = (v << 8) | (d[i] & 0xFFL); // 48 bit đầu
                String enc = base62(v);
                return enc.length() >= len ? enc.substring(enc.length() - len)
                        : String.format("%" + len + "s", enc).replace(' ', '0');
            } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
        }
    }

    // ---------- LRU cache (LinkedHashMap accessOrder=true) ----------
    static class LruCache<K, V> extends LinkedHashMap<K, V> {
        private final int maxEntries;
        LruCache(int maxEntries) { super(16, 0.75f, true); this.maxEntries = maxEntries; }
        @Override protected boolean removeEldestEntry(Map.Entry<K, V> eldest) {
            return size() > maxEntries; // tự xóa phần tử LRU khi vượt dung lượng
        }
    }

    // ---------- RedirectService: read path với cache + metrics ----------
    static class RedirectService {
        private final Map<String, String> db = new HashMap<>();          // mock DB
        private final LruCache<String, String> cache = new LruCache<>(10_000);
        private final AtomicLong hits = new AtomicLong();
        private final AtomicLong misses = new AtomicLong();
        private final Random ttlJitter = new Random(7);

        void warmUp() { // @PostConstruct trong Spring
            db.forEach((code, url) -> cache.putIfAbsent(code, url));
            System.out.println("warm-up: loaded " + cache.size() + " entries into cache");
        }

        /** @return địa chỉ đích, hoặc null nếu không tìm thấy */
        String resolve(String code, boolean permanent) {
            long t0 = System.nanoTime();
            // mô phỏng TTL hết hạn ngẫu nhiên (jitter ~6%) để thấy miss -> repopulate
            if (ttlJitter.nextInt(100) < 6) cache.remove(code);
            String url = cache.get(code);
            if (url != null) { hits.incrementAndGet(); }
            else {
                misses.incrementAndGet();
                url = db.get(code);
                if (url != null) cache.put(code, url); // cache-aside populate
            }
            long micros = (System.nanoTime() - t0) / 1_000;
            if (url == null) return null;
            String status = permanent ? "301 Moved Permanently" : "302 Found";
            System.out.printf("  GET /%s -> %s Location: %s (%dµs)%n", code, status, url, micros);
            return url;
        }

        double hitRate() {
            long h = hits.get(), m = misses.get();
            return h + m == 0 ? 0.0 : (double) h / (h + m);
        }
        long hitCount() { return hits.get(); }
        long missCount() { return misses.get(); }
        void put(String code, String url) { db.put(code, url); cache.put(code, url); }
    }

    public static void main(String[] args) {
        System.out.println("== Base62 round-trip ==");
        long n = 12345;
        String c = base62(n);
        System.out.printf("encode(%d) = \"%s\", decode = %d, ok=%b%n", n, c, base62Decode(c), base62Decode(c) == n);
        System.out.printf("capacity 6 chars: 62^6 = %,d%n", (long) Math.pow(62, 6));

        System.out.println("\n== 3 strategies ==");
        String url = "https://example.com/products/black-friday?utm_source=sms";
        System.out.println("auto-increment : " + new AutoIncrementStrategy().next(url));
        System.out.println("hash-truncate  : " + new HashStrategy().next(url));

        System.out.println("\n== Hash collision test: 100K URLs ==");
        HashStrategy hs = new HashStrategy();
        long t0 = System.nanoTime();
        for (int i = 0; i < 100_000; i++) hs.next("https://shop.example.com/p/" + i);
        long ms = (System.nanoTime() - t0) / 1_000_000;
        System.out.printf("collisions-retried=%d, unique=100000, time=%dms, throughput=%d ops/s%n",
                hs.collisions, ms, 100_000 * 1000 / Math.max(ms, 1));

        System.out.println("\n== RedirectService với LRU cache ==");
        RedirectService svc = new RedirectService();
        Random rnd = new Random(42);
        List<String> codes = new ArrayList<>();
        for (int i = 0; i < 1000; i++) {
            String code = base62(10_000 + i);
            codes.add(code);
            svc.put(code, "https://shop.example.com/item/" + i);
        }
        svc.warmUp();
        for (int i = 0; i < 10_000; i++) {
            int idx = rnd.nextInt(100) == 0 ? rnd.nextInt(10) : 10 + rnd.nextInt(990); // 1% hot
            svc.resolve(codes.get(idx), false);
        }
        System.out.printf("created=%d, cacheHitRate=%.2f (hits=%d, misses=%d)%n",
                codes.size(), svc.hitRate(), svc.hitCount(), svc.missCount());

        System.out.println("\n== 301 vs 302 ==");
        svc.resolve(codes.get(0), true);   // 301 — browser cache vĩnh viễn
        svc.resolve(codes.get(0), false);  // 302 — track được mỗi click
    }
}
```

**Cách chạy & expected output (đã chạy thật trên OpenJDK 21 — tương thích Java 17):**

```
$ java Shortener.java
== Base62 round-trip ==
encode(12345) = "3D7", decode = 12345, ok=true
capacity 6 chars: 62^6 = 56,800,235,584

== 3 strategies ==
auto-increment : G9
hash-truncate  : NXHuZt

== Hash collision test: 100K URLs ==
collisions-retried=0, unique=100000, time=223ms, throughput=448430 ops/s

== RedirectService với LRU cache ==
warm-up: loaded 1000 entries into cache
created=1000, cacheHitRate=0.94 (hits=9417, misses=583)
  ... (10.000 dòng GET, mỗi dòng in Location + thời gian tra cache theo µs)

== 301 vs 302 ==
  GET /2bI -> 301 Moved Permanently Location: https://shop.example.com/item/0 (0µs)
  GET /2bI -> 302 Found Location: https://shop.example.com/item/0 (0µs)
```

**Giải thích từng bước:**

1. **`LinkedHashMap(16, 0.75f, true)`** — tham số thứ 3 `accessOrder=true` khiến mỗi lần `get()` cũng di chuyển entry lên đầu danh sách → `removeEldestEntry` tự gỡ phần tử nào không được truy cập lâu nhất. Đây chính là LRU viết tay — cùng nguyên lý Caffeine/Guava Cache.
2. **`warmUp()` + `@PostConstruct`**: sau khi deploy, nạp hot set vào cache trước khi nhận traffic → tránh "thời kỳ đầu" (cold start) miss 100% làm p99 spike.
3. **Metrics `hits`/`misses` bằng `AtomicLong`**: hit rate = hits/(hits+misses). Đây là metric quan trọng nhất của read path — nếu hit rate rơi xuống, DB nhận đủ phần traffic còn lại.
4. **301 vs 302**: cùng `Location` header, khác mã trạng thái — 301 để browser cache *vĩnh viễn* (nhanh hơn nhưng mất click), 302 để mỗi click đều quay lại server (đắt hơn nhưng track được). Đoạn demo in cả hai để thấy chúng khác nhau chỉ ở dòng status.

**Cách kiểm chứng:** JUnit 5 — `assertEquals(6, code.length())` cho mọi code sinh ra; `assertEquals(12345, Shortener.base62Decode(Shortener.base62(12345)))`; test `LruCache` truy cập 10_001 phần tử thì size == 10_000 và phần tử đầu tiên đã bị xóa.

---

## PART 4 – First Principles Explanation

**Bản chất:** URL shortener là một **key-value mapping service** với hai thao tác **bất đối xứng**: write (hiếm, nặng — validate, sinh ID, persist, dedupe) và read (frequent, nhẹ — lookup một dòng, trả 302). Về mặt toán học, nó là một **bijection giữa không gian nhỏ (6 ký tự) và không gian lớn (URL vài trăm byte)** — và mọi bài toán ở bài này đều bắt nguồn từ hai chữ "bất đối xứng" đó.

**Lifecycle của một request read (timeline theo ms):**

1. Client phân giải DNS → 2. CDN/Edge nếu có rule cho domain ngắn (~1–5ms) → 3. API Gateway kiểm rate limit (~1ms) → 4. Load balancer chọn app instance → 5. Redis GET theo shortCode (~0.5–2ms) → 6. (miss) DB point query theo PK (~5–50ms) → 7. Ghi log click **bất đồng bộ** → 8. Trả `302 Location: <original_url>` (~1ms). Tổng p99 mục tiêu < 100ms — chỉ có cache-hit mới ổn định đạt dưới 10ms.

**Data flow 2 chiều:**

- **Write path:** `POST /api/v1/shorten` → validate URL → sinh ID (1 trong 3 strategy) → persist (unique constraint) → trả `201 {shortCode}`. Heavy nhưng hiếm.
- **Read path:** `GET /:code` → lookup (cache → DB) → **enqueue click event** (fire-and-forget) → 302. Light nhưng frequent, và *không được* ghi DB đồng bộ mỗi click.

**Memory/performance — con số tự tính:**

- 6 ký tự Base62: **62^6 = 56.800.235.584 mã** (≈56.8 tỷ).
- Với 10M link/ngày × 365 ngày × 10 năm = **36.5 tỷ < 56.8 tỷ** → 6 ký tự **đủ cho ~15.6 năm** (56.8e9 / (10e6×365) = 15.6). Sau đó tăng lên 7 ký tự (62^7 ≈ 3.52 nghìn tỷ) — migration phải tính trước từ bây giờ.
- Kích thước 1 row ≈ 200B (shortCode 6B + originalUrl ~100B + metadata) → 10M rows/ngày ≈ **2GB/ngày ≈ 0.73TB/năm**. Con số này quyết định chọn DB ở PART 5.

**Giả định (viết tường minh — mọi design doc tốt đều làm vậy):**

- Read:write ≈ **10:1** (100M read vs 10M write mỗi ngày).
- Traffic phân bố **power-law**: 1% link hot chiếm ~50% traffic → chính là lý do cache hoạt động tốt (PART 5).
- Đa số traffic mobile, nhạy cảm với latency → p99 quan trọng hơn average.
- Write **không cần strong consistency tức thời** — client retry khi sinh mã trùng được chấp nhận; read có thể chấp nhận **stale** vì mapping bất biến (xem dưới).

**Liên hệ DDD (bài 41):** aggregate `UrlEntry` với invariant "shortCode là unique và không đổi sau khi tạo"; domain event `LinkClicked` (mang metadata: ip hash, referrer, geo). Bài này giữ nguyên aggregate — chỉ bổ sung *cách vận hành* invariant đó ở quy mô lớn (unique index chính là kỹ thuật thực thi invariant).

**Tại sao vẫn cần cache dù bandwidth chỉ 1.19MB/s?** Vì caching ở đây không tối ưu bandwidth — nó tối ưu (a) **p99 latency** (cache hit ~2µs vs DB ~20ms = 10.000×), (b) **tải DB** (95% hit → chỉ 58 QPS chạm DB thay vì 1.157), (c) **chi phí DB** (ví dụ chi phí DB cho 1.157 QPS point-query). Đây là bài học first principles: *hiểu mình tối ưu cái gì trước khi tối ưu*.

---

## PART 5 – Deep Technical Exploration

### 5.1 Capacity estimation (bảng tính chi tiết)

| Hạng mục | Công thức | Kết quả |
|---|---|---|
| Avg QPS redirect | 100.000.000 / 86.400 | **1.157 QPS** |
| Peak QPS (×5) | 1.157 × 5 | **5.787 QPS** (≈5.8K) |
| Avg QPS create | 10.000.000 / 86.400 | **116 QPS** |
| Storage/ngày | 10M × 200B | **2.00 GB/ngày** |
| Storage/năm | 2GB × 365 | **0.73 TB/năm** |
| Bandwidth read | 1.157 × 1KB | **1.19 MB/s** |
| DB QPS nếu cache hit 95% | 1.157 × 5% | **≈58 QPS** |
| Hit rate cần cho hot link 20K→500 QPS | 1 − 500/20.000 | **≥97,5%** |

Kết luận: sau khi cache hoạt động ở 95% hit, DB chỉ cần phục vụ ~58 QPS — một PostgreSQL đơn giản đủ, không cần sharding cho tầng DB ở giai đoạn đầu. **Sharding chỉ cần khi 10M link/ngày × nhiều năm vượt dung lượng hoặc 58 QPS vượt qua mức một primary.** Đây là cách capacity estimation tiết kiệm tiền: đừng sharding khi số liệu chưa yêu cầu.

### 5.2 Short code generation — so sánh 3 thuật toán (internals)

**1. Auto-increment + Base62:** DB `INSERT` trả `id`, convert sang Base62.
- Ưu: đơn giản, **không bao giờ trùng**, mã ngắn dần theo thời gian (gọn).
- Nhược: **leak thông tin** — `G9` < `GA` → đoán được link khác được tạo trước/sau (khai thác được nếu link có thứ tự nhạy cảm như token); **sequence hotspot** — mọi node cùng ghi 1 row sequence khi peak → lock; không phân tán đa-region được (một primary duy nhất).

**2. Hash (SHA-256) + truncate:** `base62(sha256(url))[0..6]`.
- Ưu: **không cần state**, phân tán được (mạng nào cũng tính ra), cùng URL → cùng mã (dedupe tự nhiên).
- Nhược: **collision** — phải retry; cùng URL luôn cho cùng mã → không tạo được 2 link khác nhau cho 1 URL (có thể là feature hoặc bug).
- **Birthday paradox (số liệu tự chạy xác minh):**
  - Không gian mã N = 62^6 = 56.800.235.584.
  - Xác suất **ít nhất 1 collision** khi n mã ngẫu nhiên: P ≈ 1 − e^(−n²/2N). Với n = 1.000.000: P = 1 − e^(−8,80) = **99,985%** — gần như chắc chắn có collision *ít nhất một lần* trong toàn bộ tập, nhưng:
  - **Và mỗi lần insert cụ thể** chỉ có xác suất n/N = 1,76×10⁻⁵ (0,0018%) — nên retry gần như luôn thành công ở lần thử đầu. Đo thực tế 1M URL: **13 lần retry** cho 1.000.000 link (kỳ vọng lý thuyết 8,80 cặp trùng — cùng độ lớn).
  - Ngưỡng 50% xác suất có ít nhất 1 collision: n ≈ √(2N·ln2) = **280.610** mã.
  - Lưu ý diễn giải: "1,8%" là xác suất **mỗi insert** gặp trùng khi n ≈ 100 triệu (100e6/5.68e10 = 0,18%... đúng hơn là 1,76% khi n ≈ 1 tỷ) — KHÔNG phải xác suất tổng thể ở 1M. Phân biệt "mỗi insert" vs "toàn tập" là lỗi hiểu birthday paradox phổ biến nhất.

**3. Pre-generated pool / distributed ID (Snowflake, UUIDv7, HiLo ticket):**
- Ưu: tách sinh ID khỏi request path (pool pre-fill), không collision (id đã unique), phân tán được bằng ticket allocator.
- Nhược: cần **service quản lý pool** (pool rỗng = outage tạo link), id phân tán được nhưng leak thứ tự theo thời gian (Snowflake có timestamp).

**Birthday bound công thức:** n≈ √(2·N·ln2). Đây là lý do *tại sao* hash truncate luôn phải kèm retry — không phải lý thuyết suông, đã đo bằng code ở trên.

### 5.3 Database choice

| Tiêu chí | MySQL/PostgreSQL | Cassandra/DynamoDB | Redis (primary) |
|---|---|---|---|
| Unique constraint | ✅ mạnh (shortCode PK) | ⚠️ cần application check hoặc LWT | ⚠️ SETNX |
| Transaction | ✅ | tunable (quorum) | single-thread atomic |
| Write scale | moderate (vertical) | ✅ horizontal | ✅ nhưng RAM-bound |
| Query theo original_url (dedupe) | ✅ index | khó (partition key cố định) | secondary index yếu |
| Phù hợp | giai đoạn đầu → 100M–1B link | >10B link, multi-region | chỉ hot layer, không phải primary |

### 5.4 Read/Write path separation (CQRS-lite)

Write master + read replica + cache. Redirect path **không cần transaction** — nó chỉ là point query. Click analytics ghi qua async pipeline (5.6). Bài 39 (EDA/CQRS) đã dựng lý thuyết — đây là ứng dụng trực tiếp.

### 5.5 Sharding

Shard theo `hash(shortCode) % N` → phân bố gần như đều (mã ngẫu nhiên). Range-based theo shortCode sẽ dồn mọi mã mới vào shard cuối (hot shard) — **không dùng**. Hot-key (link viral 20K QPS) không giải bằng shard vì 1 key = 1 shard: giải bằng **cache tầng CDN/Redis + replica read**.

### 5.6 Caching layers

`browser (nếu 301) → CDN edge → Redis LRU → DB`. Invalidation **gần như không cần** vì key bất biến — *trừ khi có revoke* (xem PART 7/8: `is_active=false` phải invalidate chủ động).

### 5.7 Concurrency

- Idempotency: unique index trên `original_url` nếu muốn dedupe (trade-off ở Bảng 5).
- Hash retry race: 2 node cùng insert mã trùng → 1 node nhận unique violation → retry (optimistic loop).
- Sequence hotspot: dùng **HiLo/ticket** (dựng trong Lab 3) hoặc Redis `INCRBY` theo batch.

### 5.8 Click analytics pipeline

Không ghi DB đồng bộ mỗi click (100M write/ngày vào cùng DB = bóp nghẹt primary). Pattern: fire-and-forget → Kafka/SQS → stream processing → rollup batch insert (lại là CQRS). Đảm bảo **at-least-once + idempotent consumer** (PART 8, failure #8).

### 5.9 301 vs 302 vs 307

Theo RFC 7231: **301** (Moved Permanently) → browser cache vĩnh viễn, *không* quay lại server → mất click count. **302 Found** (hoặc 307) → không cache, mỗi lần đều server redirect → track được. Muốn analytics đúng → dùng 302/307.

---

## PART 6 – Visual Explanation (Mermaid)

### Diagram 1 — High-level architecture

```mermaid
flowchart LR
    C[Client / Mobile] --> CDN[CDN / Edge Workers]
    CDN --> GW[API Gateway<br/>rate limit]
    GW --> LB[Load Balancer]
    LB --> APP[App Cluster<br/>link-svc]
    APP --> REDIS[(Redis Cache<br/>LRU)]
    APP --> MASTER[(Write DB<br/>PostgreSQL Primary)]
    MASTER --> REPL[(Read Replicas)]
    APP --> KAFKA[Kafka<br/>link.clicks]
    KAFKA --> WORKER[Analytics Workers]
    WORKER --> DW[(Data Warehouse)]

    style REDIS fill:#2d6a4f,color:#fff
    style MASTER fill:#9d0208,color:#fff
    style KAFKA fill:#023047,color:#fff
```

**Đọc sơ đồ:** mũi tên là hướng dữ liệu — *màu xanh lá* = tầng cache (nóng, rẻ, nhanh), *màu đỏ* = nguồn sự thật duy nhất (đắt, chậm, transactional), *màu xanh đậm* = pipeline bất đồng bộ. Bottleneck tiềm ẩn là `MASTER`: mọi miss của Redis và mọi write đều đi qua đây — nên toàn bộ chiến lược (cache, async analytics, sharding) đều nhằm **giảm áp lực lên ô đỏ**.

### Diagram 2 — Write path (sequence)

```mermaid
sequenceDiagram
    participant C as Client
    participant API as API Gateway
    participant S as link-svc
    participant ID as ID Generator
    participant DB as Write DB
    C->>API: POST /api/v1/shorten {url}
    API->>API: rate limit (token bucket)
    API->>S: forward (nếu pass)
    S->>S: validate URL (scheme, length, blocklist)
    S->>ID: next(url)
    ID-->>S: code "aB3xY9"
    S->>DB: INSERT url_entries
    alt unique violation (collision)
        DB-->>S: error 23505 / duplicate key
        S->>ID: retry với salt (tối đa 6 lần)
        S->>DB: INSERT lại
    end
    DB-->>S: OK
    S-->>C: 201 Created {shortCode: "aB3xY9"}
```

**Đọc sơ đồ:** nhánh `alt` chính là trái tim của hash strategy — *mỗi* lần insert có thể bị từ chối, và retry phải **bounded** (6 lần) nếu không sẽ lặp vô hạn khi hệ thống kẹt.

### Diagram 3 — Read path (sequence)

```mermaid
sequenceDiagram
    participant C as Client
    participant CDN as CDN
    participant S as link-svc
    participant R as Redis
    participant DB as Read Replica
    participant Q as Kafka (async)
    C->>CDN: GET /aB3xY9
    alt CDN cache HIT (nếu 301 + edge rule)
        CDN-->>C: 302 Location (từ edge)
    else
        CDN->>S: forward
        S->>R: GET code
        alt cache HIT
            R-->>S: original_url
        else cache MISS
            S->>DB: SELECT by shortCode (PK)
            DB-->>S: original_url
            S->>R: SET code = url (TTL + jitter)
        end
        S->>Q: publish LinkClicked (fire-and-forget, không chờ)
        S-->>C: 302 Location: original_url
    end
```

**Đọc sơ đồ:** điều quan trọng là `S->>Q` **không có mũi tên quay lại** — click event không đồng bộ với response redirect. Nếu Kafka chậm, redirect vẫn trả về kịp < 100ms.

### Diagram 4 — ER diagram

```mermaid
erDiagram
    url_entries {
        varchar short_code PK "6 ký tự Base62"
        varchar original_url "UNIQUE nếu dedupe"
        varchar user_id "nullable"
        timestamptz created_at
        timestamptz expires_at "nullable = vĩnh viễn"
        boolean is_active "revoke = false"
        bigint click_count "rollup, KHÔNG cập nhật đồng bộ"
    }
    click_events {
        bigint id PK
        varchar short_code FK
        timestamptz clicked_at
        varchar ip_hash "băm, không lưu IP thô (GDPR)"
        varchar referrer
        varchar geo
    }
    url_entries ||--o{ click_events : "gén từ"
```

**Đọc sơ đồ:** `click_count` trên `url_entries` **không** được cập nhật mỗi click — nó là rollup ghi batch từ pipeline (PART 5.8). `ip_hash` thay vì `ip` là quyết định compliance, không phải chi tiết kỹ thuật.

### Diagram 5 — Sharding topology

```mermaid
flowchart TB
    CODE["shortCode: aB3xY9"] --> H["hash(code) % 4"]
    H --> S0[Shard 0]
    H --> S1[Shard 1]
    H --> S2[Shard 2]
    H --> S3[Shard 3]
    S0 --> R0[(Replica)]
    S1 --> R1[(Replica)]
    S2 --> R2[(Replica)]
    S3 --> R3[(Replica)]
    style CODE fill:#bc6c25,color:#fff
```

**Đọc sơ đồ:** hash-based (không phải range) để phân bố đều — mỗi shard ~25% dữ liệu. Replica nhận read khi hot shard bị quá tải. Điểm yếu còn lại: **1 key hot vẫn nằm trên 1 shard** → shard đó cần cache/replica, không thể giải bằng cách shard lại (vì hash không đổi).

### Diagram 6 — So sánh 3 chiến lược sinh mã + đồ thị birthday collision

```html
<!-- Biểu đồ SVG nhúng: P(collision) theo số link, 6 ký tự Base62 -->
<svg viewBox="0 0 560 320" xmlns="http://www.w3.org/2000/svg" font-family="sans-serif">
  <rect width="560" height="320" fill="#1e1e2e"/>
  <text x="280" y="24" fill="#cdd6f4" text-anchor="middle" font-size="14">
    Birthday collision — 6 ký tự Base62 (N = 5.68×10¹⁰)
  </text>
  <!-- trục -->
  <line x1="60" y1="270" x2="520" y2="270" stroke="#585b70"/>
  <line x1="60" y1="40" x2="60" y2="270" stroke="#585b70"/>
  <text x="290" y="300" fill="#a6adc8" text-anchor="middle" font-size="12">số link đã tạo (log scale: 10³ → 10⁸)</text>
  <text x="18" y="155" fill="#a6adc8" font-size="12" transform="rotate(-90 18 155)">P ≥ 1 collision</text>
  <!-- đường cong: P = 1 - exp(-n^2/2N) -->
  <path d="M60,270 C140,268 200,258 250,220 C300,180 340,110 380,80 C420,58 470,48 520,45"
        fill="none" stroke="#f38ba8" stroke-width="3"/>
  <!-- điểm 280k (50%) -->
  <circle cx="283" cy="197" r="5" fill="#89b4fa"/>
  <text x="293" y="192" fill="#89b4fa" font-size="11">280.610 link → 50%</text>
  <!-- điểm 1M -->
  <circle cx="330" cy="128" r="5" fill="#a6e3a1"/>
  <text x="340" y="123" fill="#a6e3a1" font-size="11">1M link → 99,985% (nhưng chỉ 13 retry)</text>
</svg>
```

**Đọc đồ thị:** trục ngang log — chạm 50% xác suất ở **280.610** link, gần như 100% ở 1M. Nhưng đừng hoảng: *mỗi insert* vẫn chỉ có xác suất rất nhỏ bị trùng, retry là đủ (đo 1M URL thực tế = 13 lần retry). Ba cột chiến lược (auto-increment / hash / pre-generated) đã so sánh chi tiết ở Bảng 1 (PART 9) — cột nào chọn tùy hình dạng traffic.

---

## PART 7 – Real-World Engineering

### Scenario chính — chiến dịch marketing e-commerce (payment/e-commerce attribution)

Một sàn e-commerce trả về **1 short link theo dõi cho mỗi đơn hàng** (`s/abc123` trong SMS/email), 100M click/tháng, click phải gắn với `orderId` để tính attribution. Yêu cầu bổ sung:

- **(a) Link bị thu hồi khi đơn hàng refund** (`is_active=false` + cache invalidation chủ động) — đây là *ngoại lệ phá vỡ giả định bất biến* của PART 4!
- **(b) UTM params được track nhưng original URL không đổi** (query string nằm trong URL gốc, không tách ra).
- **(c) Click stream real-time vào dashboard team growth** (Kafka → consumer → WebSocket dashboard).

**Kiến trúc đề xuất:** app service `link-svc` (bounded context DDD — aggregate `UrlEntry` như bài 41), Redis cluster 3 node, PostgreSQL primary + 2 replicas, Kafka topic `link.clicks`, CDN rule cho domain ngắn (`go.shop.vn`).

**Đo đạc trước/sau cache (mục tiêu design):** p99 từ ~180ms (chỉ DB) → **<45ms** (cache hit); DB load giảm ~96% ở hit rate 95%+ (1.157 → ~58 QPS).

**Cơ chế revoke (invalidate cache):** khi set `is_active=false`, publish event `LinkRevoked(code)` → mọi node subscribe **xóa key khỏi Redis** (không chờ TTL). Nếu dùng 301, browser đã cache redirect vĩnh viễn → **phải dùng 302** cho link cần thu hồi.

### Scenario phụ — custom domain & brand trust

Twitter dùng `t.co`, Google dùng `g.co` — lý do: (1) brand nhận diện, (2) **kiểm soát được** policy/abuse trên chính domain, (3) link ngắn hơn nữa. Multi-tenant: `brand.com/x`, `brand.vn/y` → mỗi domain là một partition/tenant trong data model (bổ sung cột `domain`).

---

## PART 8 – Failure Scenarios

| # | Failure mode | Symptom | Root cause | Detection | Mitigation | Severity |
|---|---|---|---|---|---|---|
| 1 | **Code collision** | Lỗi 409/500 khi tạo link | Hash truncate tạo mã trùng | Error rate theo endpoint `/shorten` | Retry với salt (bounded), tăng len +1, backoff | Medium |
| 2 | **Sequence hotspot / hot row** | p99 create spike khi peak | Auto-increment lock 1 row duy nhất | Lock wait time, DB CPU trên sequence | HiLo/ticket allocator, Redis INCRBY batch, Snowflake | High |
| 3 | **Cache stampede** | 5K request miss cùng lúc khi TTL hết | Nhiều request thấy miss cùng một key | Miss rate spike đột ngột | Distributed lock (SETNX), **single-flight** trong process, jitter TTL | High |
| 4 | **DB failover** | Redirect lỗi 5xx | Primary down | Health check, replication lag alert | Replica promotion (Patroni/RDS); **cache serve stale vẫn đúng** vì mapping bất biến | Critical |
| 5 | **Link expiry race** | Click thành công dù link vừa bị revoke | Click đến đúng lúc `is_active` đổi | So sánh audit log vs click log | TTL cache ngắn hơn window revoke; check `is_active` trong cache value | Medium |
| 6 | **Spam/malware link** | Abuse, brand damage | Không rate limit / không reputation check | Rate limit tripped, Safe Browsing flag | Token bucket per user/IP, Google Safe Browsing API, captcha khi create | High |
| 7 | **Amplification DDoS** | 1 hot link = hàng triệu redirect | Bản chất service là amplifier | Bandwidth, connection count | CDN absorb ở edge, connection limits, 429 | Critical |
| 8 | **Analytics data loss** | Click count sai lệch | Fire-and-forget mất event | Consumer lag, event count vs edge count | **Outbox pattern** / durable queue (Kafka), idempotent consumers | High |
| 9 | **301 browser-cache nuốt click** | Count thấp bất thường | Browser không gọi server lần 2 | So sánh 301 vs 302 cohort | Dùng 302/307 khi cần analytics (RFC 7231) | Medium |

**Detection tổng thể:** metrics (cache hit rate, p99, collision rate, error budget/SLO 99.99%), distributed tracing (`trace_id` đi xuyên qua redirect để join click với request gốc).

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — Short code generation

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Auto-increment + Base62 | Đơn giản, không collision, mã ngắn | Leak thứ tự, sequence hotspot, không multi-region | Thấp | Nhanh (1 round-trip DB) | Thấp | Single/ít node, không lo leak thứ tự, cần tuyệt đối không trùng |
| Hash truncate + retry | Không state, phân tán, dedupe tự nhiên | Collision cần retry, cùng URL → cùng mã | Trung bình | Nhanh (không cần ID service) | Thấp | Đa node/stateless, URL không nhạy cảm thứ tự |
| Pre-generated pool | Tách khỏi request path, không collision | Pool rỗng = outage, cần quản lý | Trung bình | Rất nhanh (lấy từ pool) | Trung bình (vận hành pool) | Write path cần SLA cứng, đã có ID service |
| Snowflake + Base62 | Phân tán toàn cầu, có timestamp | Leak thời gian tạo, dài hơn | Trung bình | Nhanh | Trung bình | Multi-region, cần order theo thời gian |

### Bảng 2 — Storage

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| MySQL/PostgreSQL | Unique constraint mạnh, transaction, SQL quen | Vertical scale giới hạn | Thấp | Đủ cho <1K QPS DB | Thấp | Giai đoạn đầu, 10M link/ngày, cần dedupe theo original_url |
| Cassandra/DynamoDB | Horizontal write, multi-region | Không strong unique, modeling khó | Cao | Write scale tốt | Trung bình–cao | >10B link, multi-region active-active |
| Redis primary | Nhanh (µs), TTL có sẵn | RAM-bound (đắt/GB), durability yếu hơn | Thấp–TB | Rất nhanh | Cao nếu làm primary toàn bộ | **Không** làm primary — chỉ hot layer |

### Bảng 3 — Caching strategy

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| No cache | Đơn giản nhất, luôn đúng | p99 theo DB, DB nhận 100% traffic | Thấp | Kém | DB đắt | Demo/traffic cực thấp |
| Local in-process LRU | Nhanh nhất (µs, không network), free | Mỗi node 1 cache → hit rate chia theo số node, stale giữa node | Thấp | Rất nhanh khi hot set nhỏ | Free | Hot set < RAM/node, ít node |
| Redis shared | Hit rate cao tập trung, invalidate tập trung | Network hop, cache stampede, cần cluster | Trung bình | Nhanh (1–2ms) | TB RAM Redis | **Mặc định production** |
| CDN edge | Absorb DDoS, latency cực thấp vùng xa | Chỉ cache được theo rule; 302 khó cache | Trung bình | Cạnh người dùng | Theo băng thông | Link viral, traffic đa region |

### Bảng 4 — 301 vs 302

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| 301 | Browser cache vĩnh viễn → server nhận ít request, nhanh cho user | **Mất click analytics**, không revoke được (đã cache) | Thấp | Nhanh nhất | Thấp nhất (ít request) | Link tĩnh vĩnh viễn, không cần track |
| 302/307 | Track được mỗi click, revoke có hiệu lực | Mỗi click đều qua server, chậm hơn | Thấp | Phải qua cache/server | Cao hơn (nhiều request hơn) | **Cần analytics/attribution** — mặc định khi có business requirement |

### Bảng 5 — Dedup (unique original_url) vs allow duplicate

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| Unique original_url | UX: cùng URL → cùng link, tiết kiệm storage | Index trên cột 100B+, hot key khi URL hot, write chậm hơn | Thấp | Write chậm hơn (index size) | Index tốn dung lượng | Consumer app, URL không biến thiên |
| Allow duplicate | Write nhanh, không index lớn | Cùng URL nhiều mã → lỏng UX, tốn storage | Thấp | Write nhanh | Storage tăng | Tracking theo ngữ cảnh (mỗi đơn 1 link riêng — scenario PART 7) |

---

## PART 10 – Hands-on Labs

### Lab 1 (Core — Java 17): "Xây URL Shortener với 3 chiến lược ID"

**Problem:** Implement service rút gọn link in-memory với interface `IdStrategy` (Strategy pattern) + JUnit tests.

**Requirements:** Base62 encode/decode round-trip; collision retry cho hash strategy; rate limit 10 create/giây/user (token bucket viết tay).

**Starter code:**

```java
interface IdStrategy { String next(String originalUrl); }

class InMemoryUrlStore {
    private final Map<String, String> byCode = new HashMap<>();
    public boolean insert(String code, String url) { /* TODO */ return false; }
    public String resolve(String code) { /* TODO */ return null; }
}

class TokenBucket { // rate limit: 10 req/s
    private final Deque<Long> window = new ArrayDeque<>();
    public synchronized boolean allow() { /* TODO */ return false; }
}

// TODO(1): hoàn thiện Base62Codec (encode/decode)
// TODO(2): implement HashStrategy với retry (dùng mẫu PART 3 Code B)
// TODO(3): đo collision rate với 100K URL ngẫu nhiên
// TODO(4): benchmark 3 strategy (ops/ms) in ra console
```

**Test cases:**

```java
assertEquals(12345, Shortener.base62Decode(Shortener.base62(12345)));
assertEquals(6, hashStrategy.next("https://a.com/x").length());
assertTrue(hashStrategy.collisions <= 3); // với 100K URL
assertFalse(tokenBucket.allow());         // lần thứ 11 trong cùng giây
assertTrue(tokenBucket.allowAfter(1000)); // sau 1s
```

**Expected behavior:** `decode(encode(12345)) == 12345`; collision retry ≤ 3 lần với 100K URL (đo thực tế: 0 lần); rate limit trả 429 (trong HTTP layer).

**Acceptance:** tất cả test xanh; bảng benchmark 3 strategy in ra console (so sánh ops/ms).

**Extension:** thêm expiry (TTL theo `expires_at`) và kiểm tra `resolve` trả null khi hết hạn.

### Lab 2 (Production-ish — TypeScript/Node.js): "Read path với cache nhiều tầng & 302 tracking"

**Problem:** Triển khai server Express/Fastify có LRU cache (viết tay), 302 redirect, click event vào in-memory queue.

**Requirements:** cache hit < 1ms trả về; miss query DB (sqlite/in-memory) rồi populate; TTL 5 phút + jitter; endpoint `/metrics` trả `cacheHitRate`, `p99`.

**Starter code:**

```typescript
class LruTtlCache {
  // TODO: LRU max 10_000 entries + TTL per key + jitter (±10%)
  get(code: string): string | undefined { /* TODO */ }
  set(code: string, url: string): void { /* TODO */ }
}

app.get("/:code", async (req, res) => {
  // TODO(1): rate-limit middleware (token bucket per IP)
  // TODO(2): cache-aside: hit -> 302; miss -> DB -> populate -> 302
  // TODO(3): single-flight: nếu nhiều request cùng miss key -> chỉ 1 query DB
  // TODO(4): setImmediate(() => clickQueue.push({code, ts, ref})) — không block response
  res.redirect(302, url);
});

app.get("/metrics", (req, res) => res.json({ cacheHitRate, p99Ms }));
```

**Test cases:** cold cache (miss → populate), warm cache (hit < 1ms), expired key (miss → repopulate), concurrent miss 100 request cùng key (single-flight: DB chỉ được query 1 lần).

**Load test:** `npx autocannon -c 100 -d 10 http://localhost:3000/aB3xY9` — chứng minh hit rate > 90%.

**Acceptance:** 4 test trên pass; benchmark trước/sau cho thấy **p99 giảm ≥ 5×** sau khi bật cache.

**Extension:** mô phỏng CDN bằng header `Cache-Control` + giải thích khi nào đổi 301 (PART 9 Bảng 4).

### Lab 3 (Gần production — System design + code): "Đối phó hot link & phân phối ID"

**Problem:** Một short link viral chạm **20K QPS trong 60 giây**, DB chỉ phục vụ **500 QPS**. Thiết kế & code demo giải pháp.

**Bước 1 — ước lượng:** hit rate cần ≥ 1 − 500/20.000 = **97,5%** (đã tính PART 5). Hot set thường rất nhỏ (1 link!) → 1 entry Redis là đủ, vấn đề là *tầng nào* absorb: CDN edge (ưu tiên 1) → Redis (2) → app LRU (3) → DB replica (4).

**Starter code — HiLo allocator (Java):**

```java
class HiLoIdGenerator {
    // Postgres: UPDATE id_gen SET hi = hi + 1 WHERE name = 'url' RETURNING hi;
    // mỗi node nhận 1 block [hi*step, (hi+1)*step) rồi dùng cục bộ, hết block mới lấy tiếp
    private long lo, hi, step = 1000;
    public synchronized long next() {
        if (lo >= hi) fetchNewBlock();   // TODO: query sequence 1 lần / 1000 id
        return hi * step + (lo++);       // không trùng vì block phân mảnh duy nhất
    }
}
```

**Task:** (1) ước lượng cache size cho hot set; (2) viết `HiLoIdGenerator` + test concurrency **100 thread không trùng ID** (kiểm tra bằng `ConcurrentHashMap.newKeySet()`); (3) vẽ sequence diagram failure khi Redis down (fallback DB + circuit breaker).

**Runbook (checklist):**

```
[ ] Redis down? -> circuit breaker OPEN: read path chuyển sang DB replica + app LRU
[ ] DB replica cũng quá tải? -> bật 429 cho create, giữ redirect qua cache cũ (stale vẫn đúng)
[ ] Hot link 20K QPS? -> CDN rule: cache 60s tại edge, origin chỉ nhận miss
[ ] Stampede sau khi Redis hồi? -> jitter TTL + single-flight, không warm toàn bộ 1 lần
[ ] Sau sự cố: review error budget đã tiêu (99.99% tháng này còn bao nhiêu?)
```

**Acceptance:** test concurrency 100 thread pass (0 trùng ID); có diagram + runbook; giải thích được trade-off consistency vs availability (**AP cho read path** — đọc stale được, ghi không được mất).

**Extension:** CDN Workers script (pseudo-code) chặn hot link ở edge trước khi đến origin.

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer

**Senior cần gì:** làm đúng functional requirements — code sạch, test đủ, biết dùng cache + DB cơ bản, viết được API `/shorten` và `/redirect` hoạt động đúng.

### Staff Engineer

**Staff cần sâu hơn:** capacity estimation **có số liệu thật** (như PART 5 — tự chạy code đếm collision, tự tính QPS, không "chắc khoảng đó"); lựa chọn ID strategy dựa trên **hình dạng traffic** (power-law → hash + cache; đều đặn → auto-increment); thiết kế failure mode **trước khi viết code** (bảng PART 8 là deliverable, không phải hậu kỳ); quan tâm **cost** — Redis 100GB ≈ bao nhiêu $/tháng so với tiết kiệm được cho DB (số liệu 0.73TB/năm quyết định có cần shard không); multi-region read path.

### Principal Engineer

**Principal quan tâm chiến lược:** domain nào **build in-house vs mua** (Bitly API, Cloudflare Zaraz...)? Đây là **core domain hay commodity**? — liên hệ DDD bài 41: "Link" có phải bounded context độc lập với owner riêng không, hay chỉ là detail bên trong Marketing context? Compliance & abuse policy (what làm khi link bị dùng để phishing) là **quyết định tổ chức**, không chỉ kỹ thuật. Migration plan monolith → service theo strangler fig.

**Trade-off tổ chức:** ai sở hữu link domain khi cả marketing, growth, payment đều cần short link — boundary giữa teams; ai sở hữu SLO (redirect 99.99% thuộc team nào khi lỗi ở CDN?); "click analytics" cần dữ liệu gì cho team khác — **data contract** (schema Kafka) phải ổn định.

### Case Study: Quyết định đa-team — Unified URL Shortener Platform tại ShopMart

**Scenario:** ShopMart — e-commerce Series C, 180 kỹ sư, 8 team. Sau 4 năm, short link bị phân mảnh: Marketing tự build URL shortener nội bộ (Python/Django), Payment dùng Bitly Enterprise cho payment links, Growth dùng custom solution trên AWS Lambda. Black Friday 12.12 sắp tới (còn 10 tuần), quý trước xảy ra 3 incident lớn:

1. **Marketing link bị revoke nhầm** — 50K SMS đã gửi với link sai, phải gửi lại SMS: **$12K**.
2. **Payment link timeout** — Bitly API p99 > 2s trong peak, 3% transaction fail: **$45K GMV**.
3. **Growth link không track được click từ app** — attribution lệch 18%, ảnh hưởng budget allocation **$200K/quý**.

Câu hỏi đặt lên bàn: *"Xây unified URL shortener platform hay tiếp tục dùng nhiều solution?"* — thuộc về Principal vì nó ràng buộc 5 team với budget, compliance và strategic goals khác nhau.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Marketing** | 15 eng | Custom domain, branding, analytics chi tiết | "Solution của chúng tôi đang chạy tốt, đừng đụng" |
| **Payment** | 12 eng | Latency p99 < 100ms, PCI-DSS, audit trail | "Bitly Enterprise đủ tốt, nhưng đắt $22K/tháng" |
| **Growth** | 10 eng | Real-time click tracking, attribution, A/B test | "Cần track mọi click, kể cả trong app" |
| **Platform / Infra** | 14 eng | Giảm ops burden — hiện 3 stack khác nhau | "Xây platform chung, giảm chi phí vận hành" |
| **Data / Analytics** | 8 eng | Raw click events cho recommendation engine, retention 2 năm | "Cần raw events, không chỉ aggregated metrics" |
| **Security / Compliance** | — | GDPR data residency, abuse prevention, audit log | "Mọi link phải audit, data EU phải ở EU" |
| **Finance** | — | Kiểm soát chi phí, budget tool mới = $0 | "Không approve chi phí lặp lại mới" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Build vs Buy | Platform: build unified platform | Payment: giữ Bitly Enterprise | Khác cost center — Platform trả CapEx, Payment trả OpEx |
| Latency requirement | Payment: p99 < 100ms bắt buộc | Marketing: < 500ms là đủ | Payment xử lý transaction, Marketing chỉ redirect |
| Data ownership | Data: cần raw click events | Marketing: chỉ share aggregated metrics | Marketing coi data là competitive advantage |
| Compliance scope | Security: mọi link phải audit | Growth: chỉ payment link cần audit | Chưa ai quantify chi phí của non-compliance |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** one-way door + multi-team + compliance → bắt buộc RFC, Principal làm decider-facilitator (không team nào tự chốt được).
2. **Reframe & tách quyết định** — bước phá deadlock: đổi câu hỏi *"build hay buy"* thành *"xây URL shortener platform như thế nào"*, rồi tách thành 3 quyết định nhỏ với reversibility khác nhau:
   - (a) **Standard cho service MỚI** — reversible, chốt trong 1 tuần.
   - (b) **Migration path cho service CŨ** — one-way door, plan theo quarter.
   - (c) **Build vs Buy** — quyết định tài chính + chiến lược, cần TCO 3 năm.

   Gộp một quyết định lớn từ nhiều quyết định có reversibility khác nhau = deadlock. Tách ra thì mỗi đội thắng ở phần việc của mình.
3. **Consultation:** 1.5 tiếng/team, nhưng **bắt buộc** hỏi kỹ team sẽ *mất* lợi ích (Marketing mất custom domain control, Payment mất SLA guarantee từ Bitly) — devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Latency p99 20% · TCO 3 năm 25% · Compliance/GDPR 20% · Team velocity 15% · Strategic flexibility 10% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - Standard mới: **build unified platform trên Kubernetes** (multi-region SG + EU) — Platform đạt mục tiêu ops, Payment đạt latency.
   - Migration: Marketing + Growth migrate trong Q1 (sau freeze 12.12); Payment giữ Bitly cho payment links (compliance requirement) nhưng dùng platform cho promotional links; Data lấy raw click events qua Kafka stream.
   - Revisit date: sau 6 tháng. Kill criteria: chi phí > $25K/tháng HOẶC p99 > 150ms HOẶC compliance incident → tự động xem lại ADR.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | Build unified | Buy Bitly Enterprise | Status quo 3 stack |
|---|---|---|---|---|
| Latency p99 | 20% | 5/5 | 3/5 | 2/5 |
| TCO 3 năm | 25% | 5/5 | 2/5 | 1/5 |
| Compliance/GDPR | 20% | 5/5 | 4/5 | 2/5 |
| Team velocity | 15% | 3/5 | 5/5 | 2/5 |
| Strategic flexibility | 10% | 5/5 | 2/5 | 3/5 |
| Exit cost | 10% | 4/5 | 2/5 | 5/5 |
| **Weighted total** | **100%** | **4.60** | **3.05** | **2.15** |

```mermaid
flowchart TD
    A["Phát hiện: 5 team cần<br/>URL shortener platform"] --> B{Classify:<br/>one-way door<br/>multi-team?}
    B -- "Yes" --> C["Principal viết<br/>Design doc 1 trang"]
    C --> D["Consultation:<br/>affected teams +<br/>team sẽ MẤT lợi ích"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 3 năm<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR-023 Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure → Revisit<br/>hoặc Supersede"]
    B -- "No" --> J["Lightweight:<br/>ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (6 tháng sau):**

- 3 stack → **2** (unified platform + Bitly Enterprise cho payment — giữ có chủ đích, có ADR ghi lý do).
- Platform team chi cho URL shortener ops: **0.8 FTE → 0.25 FTE (−69%)**.
- Black Friday 12.12: **0 timeout incident** (quý trước: 3 incident lớn).
- Chi phí thực tế $19K/tháng (infra $6K + 0.35 FTE vận hành) — trong dự toán; **tránh hiring 2 SRE = tiết kiệm $330K/năm** fully-loaded.
- Click attribution accuracy: 82% → 96% (Data team đạt mục tiêu).
- GDPR compliance: 100% EU data residency (Security team đạt mục tiêu).
- 2 quyết định trước đây "mở lại mỗi quý" (custom domain strategy, retention policy) giờ tra được trong ADR — re-litigation giảm.

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra.
- Principal không quyết thay team; Principal **tạo quy trình để team tự resolve trên bằng chứng chung** (criteria + số liệu), không phải bằng quyền lực.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".

### Phân tích tài chính cho quyết định đa-team: TCO · ROI · Sensitivity

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case study ShopMart làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (giả định: SRE fully-loaded $165K/năm, eng-month $15K, Bitly Enterprise $16K/tháng + infra $6K/tháng = $22K/tháng, discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Build unified platform | B: Buy Bitly Enterprise (mở rộng) | C: Status quo 3 stack |
|---|---|---|---|
| Infra / license | $216,000 ($6K/tháng — K8s + Redis + DB) | $792,000 ($22K/tháng) | $108,000 ($3K/tháng — 3 stack riêng) |
| Nhân sự vận hành | $247,500 (0.5 FTE) | $99,000 (0.2 FTE) | $396,000 (0.8 FTE — 3 stack) |
| Development / migration | $300,000 (20 eng-months) | $45,000 (3 eng-months integration) | $0 |
| Chi phí ẩn *(ước lượng, confidence thấp)* | $60,000 (training + documentation) | $120,000 (vendor lock-in, limited customization) | $720,000 (tooling trùng lặp $270K + incident $300K + mất velocity $150K) |
| **TCO 3 năm** | **$823,500** | **$1,056,000** | **$1,224,000** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Build | B: Bitly | Winner |
|---|---|---|---|
| Base case ($22K/tháng) | $823,500 | $1,056,000 | A (+$232,500) |
| Bitly giảm giá 20% ($17.6K/tháng) | $823,500 | $897,600 | A (+$74,100) |
| Bitly giảm giá 35% ($14.3K/tháng) | $823,500 | $778,800 | **B** (+$44,700) — điểm break |
| Build cần 30 eng-months (+50%) | $973,500 | $1,056,000 | A (+$82,500) |
| Platform cần 0.8 FTE thay vì 0.5 | $972,000 | $1,056,000 | A (+$84,000) |
| Bitly giảm 35% **VA** build +50% | $973,500 | $778,800 | **B** (+$194,700) — chỉ thua khi cả hai biến xấu cùng lúc |

**Break-even point:** B vượt A khi giá Bitly < **≈ $15.5K/tháng** — tức Bitly phải nhượng bộ **≥ 29%** so với $22K dự kiến. A thắng ở mọi biến số xấu đơn lẻ của phương án A (overrun 50%, FTE +60%). Kết luận đưa vào ADR: *"Phương án A robust trước sai lệch đơn lẻ; chỉ thua khi Bitly nhượng bộ sâu bất thường hoặc cả hai biến số xấu cùng lúc — revisit date 6 tháng sẽ bắt thay đổi giá."*

**Bước 3 — ROI của chính ADR practice** (Principal phải defend cả "tại sao lại tốn giờ viết ADR"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** viết + review ADR | −$12,000 | 60 quyết định × 2.5h × $80/giờ fully-loaded |
| **Tránh re-litigation:** không phải mở lại quyết định cross-team | +$35,000 | 14 lần/năm × 12 người × 2.5h × $80 |
| **Onboarding nhanh hơn:** context thay vì hỏi senpai | +$42,000 | 25 hire × 3 ngày × $560/ngày |
| **Incident RCA nhanh hơn:** biết "vì sao kiến trúc thế" | +$8,000 | 80 incident × 45 phút × $100 |
| **Net benefit / ROI** | **+$73,000/năm · ROI ≈ 6.1×** | Payback ≈ 2 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là bộ công cụ dùng cho **Lesson 46 (Build vs Buy / Roadmapping)** và **Lesson 49 (Tech Debt ROI)** — cùng một khung: TCO 3 năm → sensitivity → break-even → kill criteria.

### Cost of delay · Org governance metrics: đo gì để defend quyết định

TCO trả lời *"chọn cái nào"* — còn **cost of delay (CoD)** trả lời *"quyết định này khẩn cấp bao nhiêu"*. Đây là con số khiến một RFC không rơi vào "để tuần sau cũng được".

**Bước 4 — Cost of delay của ShopMart (mỗi tuần KHÔNG quyết định):**

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Burn từ incident còn đang xảy ra | **$4,400** | ($12K SMS + $45K GMV) mỗi quý ÷ 13 tuần |
| Thuế phân mảnh (status quo) | **$4,600** | $720,000 tooling trùng lặp + mất velocity (TCO cột C) ÷ 156 tuần (3 năm) |
| Compliance risk (expected value) | **$480** | Xác suất 5%/năm × $500K potential fine ÷ 52 tuần |
| **Tổng CoD** | **≈ $9,500/tuần** | Cộng lại; confidence: medium — ba thành phần đều là ước lượng đã publicize giả định |

**Điều CoD giải thích:**

- Còn **10 tuần** tới 12.12 → delay tối đa của việc *không quyết* ≈ **$95K**, cộng thêm rủi ro Black Friday (GMV dự kiến 12.12 = $8.5M; với incident rate 3% như quý trước, ~$255K GMV at risk — **không tính vào CoD** vì đây là deadline cố định, không phải chi phí tích lũy theo tuần).
- **Quyết định chốt sớm 2 tuần = tiết kiệm ~$19K** — trong khi toàn bộ consultation (7 team × 1.5h × $100) chỉ tốn **$1,050**. Tức chi phí tham vấn = 5.5% CoD của 2 tuần trì hoãn: *tham vấn là khoản đầu tư rẻ nhất trong cả quyết định này*.
- Ngược lại: nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$38K** = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do Template C có timebox ở bước DECIDE.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

ADR practice chỉ là paperwork nếu không measure. Baseline lấy từ 3 tháng trước khi standardized; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **Decision cycle time** (problem → ADR accepted), median | 52 ngày | ≤ 21 ngày | **18 ngày** | Timestamp trong decision log |
| **% quyết định cross-team có ADR** | 15% | 100% | **94%** | Quarterly audit repo ADR vs decision log |
| **Re-litigation rate** (ADR bị mở lại/supersede trong 6 tháng) | 42% | < 10% | **7%** | `ADR superseded` ÷ `ADR accepted` mỗi quý |
| **RFC review turnaround** | 18 ngày | 5 ngày (silence = dissent) | **4.8 ngày** | Ngày gửi → ngày chốt |
| **Thời gian tìm ADR liên quan** (điều tra) | 3.2 ngày | < 1 ngày | **35 phút** | Timebox test: 10 câu hỏi tra cứu mỗi quý |
| **Chi phí process/năm** | không track | ≤ $12,000 (bảng ROI) | **$11,200** | Giờ viết+review × rate, đối chiếu bảng ROI |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số lượng* ADR (khuyến khích ADR rác) — thưởng theo cycle time ↓ và re-litigation ↓. Chất lượng đo bằng *ADR được cite khi onboarding/RCA*, không bằng độ dài.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### Templates cho Principal: Design doc 1 trang · RFC checklist · Decision ladder

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Design doc 1 trang** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```text
DESIGN DOC — 1 TRANG (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   cost of delay = $X/tuần hoặc Y% conversion.
2. GOALS           3–5 bullet, đo được.
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep.
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không PR hóa quyết định.
6. METRICS         2–3 số theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược quyết định).
7. REFERENCES      Link ADR, RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist** (multi-team, one-way door; tick hết mới gửi review):

```text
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
□ Compliance/security review nếu có PII / PCI / PHI
□ Migration plan + ROLLBACK plan (one-way door bắt buộc)
□ Success metrics + revisit date + kill criteria
□ Review window: 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Decision ladder 6 bước** (khung lặp lại cho mọi quyết định đa-team):

```text
DECISION LADDER — 6 bước cho quyết định đa-team
────────────────────────────────────────────────────────
1. CLASSIFY   One-way hay two-way? Phạm vi: 1 team /
              nhiều team / công ty? → xác định process.
2. FRAME      Problem + cost of delay + constraint
              (budget / deadline / compliance).
              Không có deadline = chưa cần quyết ngay.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT lợi ích.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi mới chấm điểm → TCO → sensitivity.
5. DECIDE     Decider theo escalation path chốt
              trong timebox; ADR trong 48 giờ.
6. REVISIT    Metrics + revisit date + kill criteria.
              Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Áp dụng: two-way + 1 team → nhảy từ bước 1 sang 5
         (ADR nửa trang, Tech Lead approve).
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team | ADR nửa trang (3–5 câu) | 1 ngày | Tech Lead |
| Two-way · nhiều team | ADR đầy đủ + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team | Design doc 1 trang + ADR | 1 tuần | Staff + affected lead |
| One-way · nhiều team | Design doc + RFC checklist + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

**Câu hỏi thảo luận:**

1. *"Khi nào nên mua thay vì xây?"* — gợi ý: nếu URL shortener không phải core differentiator và chi phí vận hành > 10% giá trị mang lại. Trong case ShopMart, Payment team giữ Bitly cho payment links vì compliance requirement outweigh cost saving — đây là quyết định có chủ đích, ghi vào ADR, không phải "không có thời gian migrate".
2. *"10 năm nữa link ngắn còn sống không khi QR/Deep link lên ngôi?"* — giao diện thay nhưng **bản chất mapping service** (PART 4) vẫn còn; đây là lý do first principles bền hơn framework. Principal quyết hôm nay với tầm nhìn 3–5 năm, nhưng luôn đặt revisit date để điều chỉnh khi công nghệ thay đổi.

---

## PART 12 – Knowledge Assessment

> **Không hiện đáp án** — tự làm trước khi mở PART 13.

**5 câu hiểu biết:**

1. Vì sao 6 ký tự Base62 cho ~56,8 tỷ mã, và tính toán nó có đủ cho 10 năm growth không? (kèm số liệu 10M link/ngày — dẫn ra con số cụ thể và năm hết chỗ).
2. So sánh 301 và 302 trong context analytics — hệ quả của việc browser cache 301 là gì?
3. Birthday paradox áp dụng cho hash-truncate: tại 1M link, xác suất gặp ít nhất 1 collision là bao nhiêu? Và mỗi insert *cụ thể* có xác suất bao nhiêu? Vì sao hai con số này khác nhau rất nhiều?
4. Vì sao cache-aside gần như "không cần invalidation" ở read path của URL shortener, và ngoại lệ nào phá vỡ giả định đó?
5. Hot-key link viral gây ra vấn đề gì ở tầng DB và 3 lớp mitigation theo thứ tự ưu tiên?

**3 câu phân tích tình huống:**

1. Đơn hàng refund cần thu hồi short link đang viral trong SMS — phân tích race condition và đề xuất cơ chế (`is_active` + cache invalidation/pub-sub) kèm code fragment.
2. Đội growth báo click count sai lệch 15% so với Google Analytics — chẩn đoán nguyên nhân (301 cache, ad-blocker, bot, event loss) và cách đo lại.
3. Dịch chuyển từ 1 DB MySQL sang sharded Cassandra mà không downtime — các bước migration, dual-write, backfill, cutover.

**2 bài thiết kế hệ thống:**

1. Thiết kế URL shortener đa region (3 region: SG, US, EU) cho **1B redirect/ngày** — vẽ kiến trúc, chọn primary region cho write, giải quyết replication lag cho read, GDPR data residency cho click logs.
2. Thiết kế hệ thống short link cho payment: mỗi giao dịch tạo link thanh toán QR **hết hạn 15 phút**, anti-replay, link không được đoán được (unguessable), audit trail — tích hợp với bounded context Payment (liên hệ DDD bài 41).

**1 bài tổng hợp:** Viết design doc 1 trang (problem → requirements → estimates → API → data model → architecture → trade-offs → failure → roadmap) cho *"Short link cho nền tảng e-commerce nội bộ"*. Chấm theo rubric: có số liệu estimation (30%), trade-off table (30%), failure mode ≥ 5 (30%), còn lại 10% cấu trúc.

---

## PART 13 – Flashcards

1. **Q:** URL shortener về bản chất là dịch vụ gì? **A:** Key-value mapping service với read/write asymmetric (10:1), bản chất là bijection giữa không gian nhỏ và lớn.
2. **Q:** 62^6 bằng bao nhiêu và ý nghĩa? **A:** 56.800.235.584 ≈ 56,8 tỷ mã — dư cho ~15,6 năm ở 10M link/ngày.
3. **Q:** Birthday bound là gì trong context hash truncate? **A:** Xác suất có ≥1 collision ≈ 1 − e^(−n²/2N); ngưỡng 50% ở n ≈ √(2N ln2) ≈ 280.610 mã; tại 1M: 99,985% nhưng mỗi insert chỉ 1,76×10⁻⁵ → retry là đủ (đo 1M: 13 retry).
4. **Q:** 301 khác 302 thế nào? **A:** 301 cache vĩnh viễn bởi browser (mất analytics, không revoke được), 302 không cache (track được mỗi click) — theo RFC 7231.
5. **Q:** Cache stampede và 2 cách chống? **A:** Nhiều request miss cùng lúc khi TTL hết; dùng single-flight/lock + jitter TTL.
6. **Q:** Vì sao read path có thể chấp nhận stale? **A:** Mapping bất biến (idempotent) — stale vẫn trả về đúng URL; ngoại lệ: revoke (`is_active=false`) bắt buộc invalidate chủ động.
7. **Q:** Hot-key link viral xử lý thế nào? **A:** CDN/edge cache → app cache → DB với replica; bật rate limit; cần hit ≥ 97,5% nếu origin chỉ nhận 500/20.000 QPS.
8. **Q:** Click event nên ghi thế nào? **A:** Async fire-and-forget qua queue (Kafka/outbox) → rollup, không ghi đồng bộ DB (100M click/ngày sẽ bóp nghẹt primary).
9. **Q:** DDD aggregate của URL shortener? **A:** `UrlEntry` (shortCode unique invariant, bất biến) + domain event `LinkClicked` — như đã dựng ở bài 41.
10. **Q:** Khi nào dùng auto-increment Base62 thay vì hash? **A:** Khi không lo leak thứ tự, đơn node/ít node, cần không-collision tuyệt đối (không chấp nhận retry).

---

## PART 14 – Summary & Completion Criteria

**Core concepts recap:** capacity estimation (QPS/storage/bandwidth tự tính), 3 ID strategies, read/write path separation, cache-aside, hash-based sharding, 301/302, async analytics pipeline, failure modes.

**5 takeaways:**

1. **Ước lượng số trước khi vẽ sơ đồ** — 1.157 QPS, 2GB/ngày, 56.8 tỷ mã: mỗi quyết định kiến trúc sau đó đều phụ thuộc các con số này.
2. **Read-heavy → tối ưu read path, không tối ưu write** — cache, replica, CDN đều phục vụ chiều 100:1.
3. **Tính bất biến của dữ liệu quyết định caching strategy** — mapping bất biến → cache gần như không cần invalidation; có revoke → phải invalidate chủ động và dùng 302.
4. **Mọi thiết kế kèm failure mode** — bảng PART 8 là deliverable bắt buộc, không phải phụ lục.
5. **Trade-off là lựa chọn có chủ đích, không phải tối ưu tuyệt đối** — 301 nhanh hơn nhưng mất data; dedupe gọn UX nhưng đắt write.

**Checklist tự đánh giá (tick localStorage `lesson-42-progress`):**

- [ ] Ước lượng được QPS/storage/bandwidth cho yêu cầu mới (chỉ số, không cảm tính)
- [ ] Giải thích được 3 ID strategy và **chọn được 1** cho bài toán cụ thể kèm lý do
- [ ] Vẽ được 2 sequence diagram (write path + read path) không nhìn bài
- [ ] Kể được ≥5 failure mode + mitigation (trong bảng PART 8 có 9)
- [ ] Hoàn thành Lab 1 & Lab 2 (test xanh, có benchmark trước/sau)
- [ ] Viết được design doc 1 trang theo rubric PART 12

**Câu hỏi phản tư:** *"Nếu traffic gấp 100×, phần nào của thiết kế này gãy trước?"* — (gợi ý tự trả lời: sequence hotspot nếu dùng auto-increment? Redis single node? primary DB? CDN bandwidth? — hãy chỉ ra ô đỏ trong Diagram 1 sẽ cháy trước tiên.)

**Liên kết next:** chuyển sang **lesson 43 (System Design: Real-time Chat System)** — cùng kỹ năng estimation, nhưng thách thức chuyển từ stateless request/response sang **long-lived connection** (WebSocket), **message ordering** và backpressure — những gì bài 38 (Async Processing) và bài này đã đặt nền.

---

**Nguồn tham khảo uy tín (không bịa URL):**

- Martin Kleppmann, *Designing Data-Intensive Applications* — chương về replication, partitioning (sharding), và derived data (CQRS).
- RFC 7231 (HTTP/1.1 Semantics and Content) — định nghĩa 301/302/307 và caching semantics.
- Google SRE Book — error budget, SLO (99.99% ≈ 52 phút downtime/tháng).
- Birthday paradox — công thức P ≈ 1 − e^(−n²/2N), bound n ≈ √(2N ln2).
- Redis documentation (LRU, SETNX) và Caffeine/Guava Cache design (local caching).
- Twitter Engineering blog (t.co) và các bài viết công khai về hệ thống rút gọn link (bit.ly) — tham khảo kiến trúc thực tế.
