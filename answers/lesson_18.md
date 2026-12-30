# Answer Key — Lesson 18: Caching Patterns (Redis, Memcached và CDN)

> Nguồn: `lessons/stage-03/lesson_18.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Cache-aside và "lazy loading", so sánh với read-through.**

Cache-aside (lazy loading): app tự kiểm soát toàn bộ luồng — (1) `GET` key từ cache; (2) nếu HIT thì trả về; (3) nếu MISS thì load từ DB (source of truth) rồi `SET` lại cache kèm TTL. Gọi là *lazy* vì cache chỉ được điền khi thực sự có request cần nó — không có "eager" pre-load từ đầu; DB hoàn toàn không biết cache tồn tại.

So sánh read-through: app chỉ gọi `cache.get(key)`; chính cache library tự load từ DB khi miss và tự điền mình. Code app gọn hơn nhưng logic load bị giấu trong library → khó đo MISS per-call, khó thêm negative caching, khó custom fallback khi DB/cache chết. Về mặt hiệu năng tương đương; khác nhau ở *ai điều khiển luồng* (app vs cache library).

**Câu 2 — 5 khác biệt Redis vs Memcached + chọn cho leaderboard.**

1. **Data model:** Redis có String/List/Set/Hash/Sorted Set/Stream; Memcached chỉ string/bytes.
2. **Persistence:** Redis có RDB + AOF; Memcached không có.
3. **Pub/Sub & Lua:** Redis có (dùng để invalidate, counter atomic); Memcached không.
4. **Mô hình thread:** Redis single-threaded command processing (atomic free); Memcached multi-threaded per core.
5. **Cluster/HA:** Redis Cluster 16384 hash slots + Sentinel; Memcached dùng consistent hashing phía client.

**Chọn Redis cho leaderboard** vì leaderboard cần **sorted set** (`ZADD` O(log N), `ZREVRANGE` top-k) — Memcached không có data structure này. Nguyên tắc: data structure quyết định trước, operational preference quyết định sau.

**Câu 3 — TTL 60s và hệ quả toàn bộ key cùng TTL.**

TTL 60s nghĩa là **cửa sổ stale tối đa 60 giây**: sau khi ghi cache, dữ liệu có thể lệch với DB tối đa 60s trước khi bị expire và reload. Đây là trade-off có chủ ý (mua tốc độ bằng độ chính xác theo thời gian), chỉ chấp nhận được nếu nằm trong SLA business (giá đổi sau 60s có ổn không?).

Nếu **toàn bộ key cùng TTL**: hết hạn đồng loạt → **cache avalanche** — hit ratio rơi ~0, mọi request dồn vào DB cùng lúc, p99 spike kéo dài. Xử lý: TTL jitter ngay từ lúc set (`60s ± 10%`), phân tán TTL ngay từ đầu, warm-up script khi deploy, AOF/RDB chống mất cache do restart.

**Câu 4 — CDN ở layer HTTP nào, vì sao `private` không được shared cache lưu.**

CDN hoạt động ở **application layer HTTP** (layer 7) — nó là một *shared cache* nằm giữa client và origin, phân biệt bằng HTTP semantics (method, status, `Cache-Control`, `Vary`), không phải layer network (L4).

`Cache-Control: private` (RFC 9111): response **chỉ được cache bởi cache riêng của mỗi user** (browser cache cá nhân), **không được** shared cache (CDN, proxy tổ chức) lưu — vì nội dung chứa dữ liệu cá nhân (user info, `/api/me`); nếu CDN lưu thì user B có thể nhận được dữ liệu của user A → rò rỉ dữ liệu. Tương ứng: `public` = ai cũng được cache, `no-store` = không cache gì cả.

**Câu 5 — Redis single-threaded nhưng hàng trăm nghìn ops/giây.**

- **Command processing single-threaded** trên 1 event loop → mọi `GET/SET/DEL` atomic mà **không cần lock**, không còn context-switch/lock contention.
- **Network I/O dùng multiplexing** (event-driven): 1 thread quản lý hàng trăm nghìn kết nối, phần tốn thời gian nhất (I/O) lại không bị block bởi CPU.
- **Protocol RESP** text-based parse cực rẻ; thao tác trên hash table O(1).
- Hot path chỉ gồm O(1) commands; các command CPU-bound (`SORT`, `KEYS`, `FLUSHALL`) mới là bottleneck nên tránh dùng trên hot path.

→ Nhanh vì *mỗi command rất rẻ và không có contention*, không phải vì "nhiều thread".

### Phần B — 3 câu phân tích tình huống

**Câu 6 — 10k request trùng key vừa hết TTL, không có mitigation.**

*Điều xảy ra:* đây là **cache stampede / thundering herd**. Cả 10k request đều thấy MISS cùng lúc → cùng load DB 10k lần → DB QPS spike đột ngột, connection pool exhausted, latency cascade, có thể sập DB ảnh hưởng toàn hệ thống. Ngoài ra nếu TTL của cả tập key đồng loạt (avalanche), pha còn tồi tệ hơn.

*Kỹ thuật đề xuất (tối thiểu 2):*
1. **Mutex khi rebuild:** `SET lock:product:1 token NX PX 5000` — chỉ 1 request được rebuild, các request khác sleep ngắn rồi retry cache.
2. **TTL jitter ±10%:** `TTL = 60s ± random(10%)` → phân tán thời điểm hết hạn, giảm xác suất 10k key cùng expire.
3. (Thêm phương án) **Singleflight trong process:** gộp các call trùng key thành 1 Promise; **probabilistic early expiration (XFetch)**: refresh sớm với xác suất `1 - sqrt(Δt/TTL)`; **refresh-ahead** reload trước khi TTL hết.

**Câu 7 — Hit ratio 40% dù dữ liệu đọc 95% lặp — 5 nguyên nhân và cách chẩn đoán.**

| # | Nguyên nhân | Chẩn đoán (metric/log) |
|---|---|---|
| 1 | **Key sai / phân mảnh key** — mỗi request build key khác nhau (thiếu biến thể: user, locale, version, currency) → mỗi key chỉ HIT 1 lần | Log mẫu key theo request; group MISS theo prefix; SCAN xem số key phình to bất thường; so sánh key pattern với biến thể đầu vào |
| 2 | **TTL quá ngắn** — key hết hạn trước khi request lặp lại | `TTL key` khi HIT; đo khoảng thời gian trung bình giữa 2 request cùng key so với TTL; log thời điểm MISS theo key |
| 3 | **Serialization bug** — field order/schema đổi sau deploy → deserialize lỗi bị coi là MISS liên tục (Failure #7) | Log `SerializationException`; hit ratio drop khớp thời điểm deploy; `GET key` tay và parse thử |
| 4 | **Write invalidate liên tục** — writer xóa/ghi lại key quá thường xuyên (hoặc dual-write race xóa sai) | Đếm số lần `DEL`/`SET` trên key (MONITOR sample); correlation giữa event ghi và MISS spike |
| 5 | **Eviction do hết RAM / wrong policy** — key bị evict trước TTL (`maxmemory-policy` + `maxmemory` đầy) | `INFO stats`: `evicted_keys` tăng; `INFO memory` `used_memory` ≈ `maxmemory`; tăng `maxmemory` thử hoặc đổi policy |

*Phân biệt nhanh:* miss burst theo thời gian → TTL/avalanche; miss rải rác theo key lạ → key sai/penetration; miss tăng sau deploy → serialization; `evicted_keys` tăng → capacity.

**Câu 8 — CDN báo giá cũ 30 phút: truy nguyên và purge.**

*Truy nguyên theo header:* đọc response headers của edge: `Age` (bao nhiêu giây đã cache), `X-Cache: HIT`, `Cache-Control` (ví dụ `s-maxage=300` — nhưng nếu giá bị cache từ JSON catalog với `max-age` dài hơn), `ETag`/`Last-Modified` (revalidate thế nào), `Vary`. Giá sai 30 phút cho thấy **TTL phía CDN dài hơn TTL Redis (60s)** — vi phạm invariant **TTL[CDN] ≥ TTL[Redis] ≥ TTL[local]** chỉ đúng khi invalidation xuyên thấu mọi lớp; ở đây lớp CDN không hề nhận event invalidate.

*Cache key nào:* cache key của CDN = **URL (host + path + query)** (có thể thêm `Vary` theo header). Nếu response sản phẩm được serve qua URL không phân biệt user thì mọi user nhận cùng giá cũ. Nếu URL chứa version/`ETag` thì mỗi giá là một entry riêng.

*Cách purge đúng không ảnh hưởng user khác:*
- Purge **theo URL cụ thể** của sản phẩm bị đổi giá (`POST /admin/purge` với path chính xác), **không** purge `/*` blanket.
- Asset có hash filename thì **không cần purge** (đổi hash = đổi URL = tự invalidate — cache busting).
- Sửa root cause: đặt TTL CDN hợp lý (`s-maxage=300` thay vì giờ) + phát event invalidate xuyên lớp: CDN purge URL + `DEL product:{id}` Redis + local expire (đó là nội dung Lesson 19).

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Cache nhiều lớp cho API tin tức 50k req/s (bài viết, feed).**

*Thiết kế đề xuất:*

```
Browser/CDN (Cache-Control: public, max-age=60, SWR)  ← HTML shell, article static
   → In-process Caffeine (TTL 5–30s)                 ← metadata nóng, reference
      → Redis Cluster (TTL 60s + jitter)              ← article:{id}, feed:{user}:{page}
         → DB (source of truth) + replica cho read
```

| Lớp | Công nghệ | TTL | Invalidation |
|---|---|---|---|
| CDN edge | CloudFront/Fastly | `s-maxage=60`, `stale-while-revalidate=300` cho article; HTML shell `no-cache` | Purge URL bài viết khi editor publish/sửa |
| In-process | Caffeine (mỗi JVM node) | 5–30s, chỉ reference + article hot | Đọc lại khi pub/sub `article.updated` báo đổi |
| Distributed | Redis Cluster | `article:{id}` 60s ±10% jitter; `feed:*` 30s | Event-driven: publish → `DEL` + pub/sub fan-out mọi node + CDN purge |

*Đo hit ratio:* `redis-cli INFO stats` → `keyspace_hits/(hits+misses)`; metric app per-layer (local hit ratio, redis hit ratio), `miss_latency_p99`, DB QPS; dashboard: hit ratio theo layer, p99 theo layer.

*Trade-off:* multi-layer tăng complexity invalidation (phải xuyên thấu cả 3 lớp — sai 1 lớp = poison cache); local cache mỗi node 1 bản → không nhất quán giữa node (chấp nhận TTL ngắn); CDN khó invalidate theo user → feed cá nhân **không** được cache ở CDN (private/no-store), chỉ cache bài viết public.

**Câu 10 — Session/auth token phân tán đa-region.**

*Yêu cầu:* invalidate tức thì khi logout, chống hot key, tolerable stale.

*Kiến trúc đề xuất:*
- **Redis Cluster per-region** (hoặc Global Datastore/CRDT replication) với **key namespace theo region** (`session:{region}:{userId}`) — đọc session gần region giảm RTT.
- **Logout = xóa tập trung:** append-only denylist (`logout:{jti}` với TTL = TTL token còn lại) + `DEL session:{userId}` fan-out sang mọi region qua replication hoặc pub/sub; **denylist là lớp chống stale cuối** — ngay cả khi replication lag, token đã bị deny không được accept.
- *TTL session ngắn* (ví dụ 15–30 phút sliding) → tolerable stale bị giới hạn bởi TTL; không cần session sống mãi.
- *Chống hot key:* session của user phổ biến không phải hot key theo nghĩa traffic tập trung 1 key (mỗi user 1 key); rủi ro hot key ở đây là **một số tài khoản bot/scan** → nhân bản key `session:{userId}:{1..N}` random + local cache 1s cho check token.
- *Architecture HA:* **Cluster** cho scale-out + **Sentinel/replica** cho failover; multi-region: active-active với conflict resolution theo "denylist thắng" (denylist là set, union các region).

*Failure modes phải nêu:*
1. **Replication lag** → region B chưa thấy DEL → token vẫn valid vài giây: mitigate bằng denylist tại mỗi region hoặc routing logout về region chủ sở hữu session.
2. **Redis partition/region down** → fallback: reject token mới nhưng **vẫn validate token qua local in-process cache copy** ngắn; circuit breaker.
3. **Denylist phình to** → TTL đúng bằng token TTL, tự dọn.
4. **Stale read-your-write:** sau login, request tiếp theo có thể chưa thấy session ở region khác → sticky session theo user-region hash.

### Phần D — 1 bài tổng hợp (Câu 11)

**Câu 11 — Nâng cấp dần service product qua 3 phase.**

**(a) Phase 1 — thêm Redis cache-aside**
- *Code:* bọc `getProduct`: `GET product:{id}` → HIT trả JSON; MISS → `SELECT` → `SET key JSON EX 60` (+ jitter); try/catch fallback DB khi Redis down; negative caching `"NULL" EX 30`.
- *Metric trước/sau:* p99 180ms → ~1ms (HIT) / ~6ms (mix); hit ratio 0% → ~96%+; DB QPS giảm ~90–94% (12k → ~720/s).
- *Rủi ro mới:* stale window 60s (giá cũ); penetration (id không tồn tại); stampede khi TTL hot key hết; Redis down (cần fallback); serialization bug sau deploy.
- *Dừng không?* Nếu hit ratio vẫn thấp vì key sai hoặc TTL ngắn → tối ưu trước; nếu traffic dưới ~1k req/s và DB còn dư → **chưa cần cache**.

**(b) Phase 2 — thêm CDN**
- *Code:* set header — asset hash: `Cache-Control: public, max-age=31536000, immutable`; HTML shell: `no-cache`; catalog: `public, max-age=60, stale-while-revalidate=300`; `/api/me`: `private, no-store`; thêm purge endpoint sau deploy.
- *Metric trước/sau:* offload thêm ~90% traffic static từ origin; edge latency 5–50ms thay vì toàn bộ stack; DB QPS giảm thêm; bandwidth origin giảm.
- *Rủiro mới:* giá cũ ở CDN (như câu 8) — invalidation không xuyên thấu; cache nhầm dữ liệu private (lỗi header → rò rỉ); cache key sai (`Vary` thiếu).
- *Dừng không?* Chỉ thêm CDN cho **public/static**; nội dung user-specific không đi CDN.

**(c) Phase 3 — chống stampede + multi-layer**
- *Code:* Caffeine local TTL 5s trước Redis; singleflight (`Map<key, Promise>` hoặc mutex `SET NX PX`); TTL jitter ±10–20%; metric hit ratio per layer; probabilistic early expiration/refresh-ahead cho key hot nhất.
- *Metric trước/sau:* MISS burst biến mất (DB query khi stampede: 10k → 1); hit ratio 2-layer >95%; p99 ổn định qua thời điểm TTL expire.
- *Rủi ro mới:* complexity tăng (nhiều lớp = nhiều chỗ invalidation sai); local cache đa-node không nhất quán; multi-layer poison cache nếu TTL đảo.
- *Dừng không?* **Câu hỏi "khi nào ngừng thêm cache":** ngừng khi (1) hit ratio đã >~95% mà thêm lớp nữa không cải thiện p99 đáng kể; (2) complexity invalidation vượt benefit (bug stale nhiều hơn tiền DB tiết kiệm); (3) dữ liệu ít thay đổi nhưng đọc ít → DB tự lo; (4) mỗi lớp mới phải trả bằng *money + on-call complexity* — cache là bản sao có thể sai, thêm lớp = thêm nơi sai. Đơn giản hóa khi team nhỏ; tối ưu hóa dựa trên metric, không phải hype.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + rubric

### LAB 1 — Cache-Aside Product API (Node.js + Redis)

**Đáp án các TODO (giải pháp mẫu):**

```typescript
export async function getProduct(id: string) {
  const key = `product:${id}`;
  const t0 = performance.now();

  // TODO 1 + TODO 3: GET với try/catch (fallback Redis down)
  let cached: string | null = null;
  try {
    cached = await redis.get(key);
  } catch (err) {
    console.warn(`[WARN] Redis lỗi: ${(err as Error).message} -> fallback DB`);
  }
  if (cached !== null) {
    if (cached === "NULL") return null;        // negative cache HIT
    return JSON.parse(cached);                  // HIT thường
  }

  // TODO 2: MISS -> load DB -> SET kèm TTL
  const product = await dbGetProduct(id);
  try {
    if (product) await redis.set(key, JSON.stringify(product), "EX", 60);
    else await redis.set(key, "NULL", "EX", 30); // negative caching
  } catch { /* ghi cache lỗi không được làm request fail */ }
  return product;
}
```

Benchmark: lặp 1000 request với 95% id hot (`i % 20 === 19 ? "9999" : (i % 2 === 0 ? "1" : "2")`), đo `performance.now()` mỗi request, sort rồi lấy p50/p99; phân loại HIT/MISS theo ngưỡng latency `<10ms`.

**Các test case — cách verify:**
1. Hit ratio ≥90%: chạy benchmark, `HIT/(HIT+MISS) ≥ 0.9` (kỳ vọng ~99.7% vì chỉ 3 cold miss đầu: id=1, id=2, id=9999).
2. `docker stop redis-l18` → gọi `getProduct("1")` vẫn trả data từ DB, log WARN, không throw, thời gian ≈40ms (<100ms).
3. Đặt `EX 2`, đợi 2s → request kế MISS và reload từ DB.

**Extension jitter:** `EX ${60 + Math.floor(Math.random() * 12 - 6)}` (±6s ≈ ±10%).

**Rubric LAB 1:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | Đúng cache-aside flow; HIT parse JSON trả đúng object; negative `"NULL"` → `null`; TTL 60s/30s; fallback Redis down không throw ra client; 3/3 test pass | Còn `throw Error("TODO")`; negative cache sai; Redis down làm crash; TTL sai |
| **Performance (30)** | Benchmark in hit ratio + p50 + p99 đúng format; hit ratio ≥90% (kỳ vọng ≥99%); HIT <2ms; MISS ~41ms | Không có benchmark; hit ratio <90%; không phân biệt được HIT/MISS |
| **Code quality (30)** | Key namespace `product:{id}` đúng; try/catch quanh mọi lệnh Redis; ghi cache lỗi không block response; log HIT/MISS có latency; code đọc được, không trùng lặp | Redis call không được bọc try/catch; key hardcode thiếu namespace; response bị cache-error làm fail |

**Ước lượng thời gian Lab 1:** **25–30 phút** (setup Docker + npm ~5', hoàn thành TODO ~10', benchmark ~5', chạy 3 test + extension ~10').

---

### LAB 2 — Flash-sale API: Redis hot-path + chống stampede (singleflight)

**Đáp án `getStockWithSingleflight` (giải pháp mẫu):**

```typescript
const localCache = new Map<string, { value: number; expiresAt: number }>();

export async function getStockWithSingleflight(sku: string): Promise<number> {
  const key = `stock:${sku}`;

  // TODO 1: local cache 1s
  const local = localCache.get(key);
  if (local && local.expiresAt > Date.now()) return local.value;

  // TODO 2: đã có request đang rebuild -> await promise đó (1 DB call duy nhất)
  if (inflight.has(key)) {
    const v = await inflight.get(key)!;
    localCache.set(key, { value: v, expiresAt: Date.now() + 1000 });
    return v;
  }

  // TODO 3: tạo promise rebuild duy nhất, put vào inflight
  const p = (async () => {
    let v: number;
    try {
      v = await dbGetStock(sku); // 1 lần duy nhất cho cả cụm request
      const jitter = Math.floor(Math.random() * 12 - 6); // ±20% của 60s nếu có TTL redis
      try { await redis.set(key, String(v), "EX", 60 + jitter); } catch {}
    } finally {
      inflight.delete(key); // TODO 4: dọn inflight (dùng .finally() ngoài cũng được)
    }
    localCache.set(key, { value: v, expiresAt: Date.now() + 1000 });
    return v;
  });

  inflight.set(key, p);
  const v = await p;
  return v;
}
```

*Lưu ý điểm dễ sai:* (1) `inflight.delete` phải chạy cả khi lỗi — dùng `finally`; (2) local cache check phải đứng **trước** inflight check; (3) mọi caller phải `await` cùng một Promise — không tạo Promise mới cho caller thứ 2.

**Cách chứng minh "chỉ 1 DB call":** chạy 100 request đồng thời `Promise.all` cùng sku → `assert(dbQueryCount === 1)`. Kill Redis giữa chừng → local cache (1s) vẫn trả, sau 1s thì fallback: local MISS + Redis lỗi → `dbGetStock` (vẫn không fail request).

**Extension Lua counter:** chạy `EVAL` script — atomic `GET`→`DECR` khi `>0`, trả stock mới hoặc `-1`; dùng cho `POST /flash-sale/buy` thay vì read-modify-write không atomic.

**Rubric LAB 2:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | 100 request đồng thời cùng key → `dbQueryCount === 1`; local cache TTL 1s hoạt động; kill Redis → không request nào fail; 2-layer hit ratio >95%; inflight luôn được dọn (kể cả lỗi) | Vẫn có >1 DB call khi stampede; inflight rò rỉ (không delete khi lỗi); Redis down làm 5xx; local cache không có hạn |
| **Performance (30)** | Load test (autocannon/k6 10s) 0 error; DB query <10 lần trong 10s (thay vì 1000+); log chứng minh singleflight; latency p99 ổn định qua thời điểm expire | Load test có error/timeout; DB được query ngang bằng số request |
| **Code quality (30)** | Singleflight dùng `Map<key, Promise>` chuẩn; `finally` dọn inflight; TTL jitter ±20%; metric hit ratio per layer; tách biệt local/redis/db rõ ràng | Xóa inflight sai chỗ (trước khi await xong); không jitter; không đếm hit ratio per layer |

**Ước lượng thời gian Lab 2:** **35–45 phút** (hiểu starter code ~5', viết singleflight ~15', load test + assert ~10', test kill Redis ~5', extension Lua ~10').

---

### LAB 3 — CDN config: HTTP caching cho static + API

**Đáp án (middleware đã cho trong bài — phần cần hiểu và verify):**

| Route | Header | Lý do |
|---|---|---|
| `/static/*` (file có hash) | `Cache-Control: public, max-age=31536000, immutable` | URL đổi khi đổi content → cache vĩnh viễn an toàn, không cần revalidate |
| `/api/me` | `Cache-Control: private, no-store` | Dữ liệu user-specific → shared cache (CDN) **không được** lưu; `no-store` không cho cả browser cache |
| `/api/catalog` | `Cache-Control: public, max-age=60, stale-while-revalidate=300` | Public, cho phép edge trả bản cũ ngay và refresh nền 300s |
| `/admin/purge` | POST → `cdn.purge(paths)` | Invalidate đúng URL, không purge blanket `/*` |

**Test:**
1. Request `/static/app.abc123.js` 2 lần → mock cache layer trả `X-Cache: HIT` lần 2 (assert `X-Cache` header).
2. Unit test `GET /api/me` → response **phải** có `private, no-store`; nếu header sai hoặc thiếu → fail (đây là test chống rò rỉ).
3. 3 loại nội dung có đúng 3 bộ header tương ứng ở trên.

**Extension signed URL:**
```
GET /media/report.pdf?expires=1735689600&sig=HMAC-SHA256(secret, path + "&" + expires)
```
CDN verify `sig` (đúng chữ ký) + `expires` (chưa hết hạn) trước khi serve → file private vẫn cache được ở edge mà không roundtrip app; chữ ký sai/hết hạn → 403.

**Rubric LAB 3:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | Đúng 3 bộ `Cache-Control` cho 3 loại nội dung; test `X-Cache: HIT` lần 2 pass; test `/api/me` assert `private, no-store` pass; signed URL verify đúng/sai chữ ký | Thiếu/đổi sai header (đặc biệt `public` đặt nhầm cho `/api/me` = bug rò rỉ); test X-Cache fail; signed URL không verify |
| **Performance (30)** | Request static lần 2 đi trọn cache layer (không chạm origin — chứng minh bằng counter/log origin=0); catalog HIT từ edge; đo được miss→HIT chuyển đổi | Mọi request vẫn chạm origin; không phân biệt được HIT/MISS |
| **Code quality (30)** | Header đúng RFC 9111 semantics (`public/private/no-store/immutable/SWR`); purge có chủ đích theo path; comment giải thích lý do từng header; không hardcode secret trong code (env) | Đặt `public` cho nội dung private; purge `/*` bừa bãi; secret HMAC hardcode |

**Ước lượng thời gian Lab 3:** **20–25 phút** (3 middleware ~10', viết/ chạy 2 test ~8', signed URL extension ~7').

### Tổng thời gian 3 labs

| Lab | Ước lượng |
|---|---|
| LAB 1 (core) | 25–30 phút |
| LAB 2 (production-ish) | 35–45 phút |
| LAB 3 (CDN config) | 20–25 phút |
| **Tổng** | **~80–100 phút** (khớp estimated time 75–90' của bài nếu bao gồm đọc lý thuyết) |

---

## 3. Đáp án nhanh cho câu tự kiểm (PART 14 — Checklist)

| # | Câu checklist | Đáp án nhanh |
|---|---|---|
| 1 | Data flow 3 lớp và TTL giảm dần? | CDN (`max-age` 24h/`s-maxage` 5') → in-process Caffeine (5–30s) → Redis/Memcached (60s) → DB (source of truth). **Nguyên tắc: càng gần client TTL càng dài, càng gần DB càng ngắn** — nếu đảo = poison cache. |
| 2 | Lab 1 + Lab 2 chạy được? | Lab 1: hit ratio ≥90% (kỳ vọng ~99.7%), p50/p99 in ra, fallback khi `docker stop redis`. Lab 2: 100 request đồng thời → `dbQueryCount === 1`, load test 0 error. |
| 3 | Khi nào Redis vs Memcached vs CDN? | Cần data structure/pub-sub/persistence → **Redis**; chỉ string thuần + infra sẵn + muốn đơn giản vận hành → **Memcached**; nội dung static/public cùng cho mọi user → **CDN**. Chọn bằng data model + privacy, không bằng trend. |
| 4 | 4 failure mode + mitigation? | **Stampede** → mutex `SET NX PX` + TTL jitter + singleflight; **Penetration** → negative caching 30s + bloom filter; **Avalanche** → AOF/RDB + TTL phân tán + warm-up; **Hot key** → local cache 1s + nhân bản key `:{1..N}` + `--hot-keys`. |
| 5 | `Cache-Control` cho 3 loại nội dung? | Static hash: `public, max-age=31536000, immutable`; private: `private, no-store`; public catalog: `public, max-age=60, stale-while-revalidate=300`. |
| 6 | Trả lời được câu 6–11? | Xem đáp án PART 12 ở trên (11 câu: 5 hiểu biết + 3 tình huống + 2 thiết kế + 1 tổng hợp). |

**Flashcards (PART 13) — đáp án đối chiếu nhanh:**

1. **Cache-aside:** app check cache → miss load DB → ghi cache; DB vẫn là source of truth.
2. **TTL vs eviction:** TTL = hạn sống theo thời gian; eviction = cách chọn key xóa khi hết RAM (LRU/LFU/volatile-*).
3. **Redis vs Memcached 3 điểm:** Redis = data structure + persistence + pub/sub (single-threaded command); Memcached = đa luồng, chỉ string, không persistence.
4. **Stampede vs thundering herd:** cùng bản chất (nhiều client rebuild đồng loạt khi hot key hết hạn); stampede nhấn mạnh việc rebuild làm overload DB/origin.
5. **Negative caching:** chống cache penetration — request cho resource không tồn tại không chạm DB mỗi lần.
6. **CDN cache key:** URL (host + path + query), có thể `Vary` theo header; đổi cache key → cache riêng biệt.
7. **Redis down:** graceful degradation — fallback DB có rate-limit/circuit breaker, không crash, log WARN, có thể dùng stale local copy.
8. **HIT ratio vs invalidation:** HIT ratio đo hiệu quả **đọc**; invalidation đảm bảo **đúng đắn** khi nguồn đổi — hit ratio cao ≠ dữ liệu đúng.
9. **TTL jitter:** phân tán thời điểm hết hạn, tránh loạt miss đồng loạt (chống avalanche/stampede).
10. **Khi nào Memcached:** chỉ cần cache string đơn giản, infra sẵn, không cần persistence/pub-sub/data structure.
