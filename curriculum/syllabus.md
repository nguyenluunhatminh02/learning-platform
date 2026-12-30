# Syllabus — Chi tiết 81 Module

> Đi kèm: [curriculum-map.md](./curriculum-map.md) — lộ trình 7 stage, đồ thị tiên quyết, thời gian.
> Mỗi module gồm: **Mục tiêu học tập · Khái niệm chính · Dự án thực hành · Tiêu chí đánh giá**.
> Tiêu chí chung (áp dụng cho mọi bài): code có test, commit có message rõ ràng, giải thích được "tại sao" của mọi quyết định thiết kế.

---

# Stage 1 — Computer Science Fundamentals

## Bài 1: Data Structures — Arrays, Linked Lists, Stacks, Queues

**Mục tiêu học tập**
- Trình bày được đặc điểm, độ phức tạp thao tác của array, linked list, stack, queue.
- Chọn đúng cấu trúc dữ liệu cho bài toán xử lý luồng dữ liệu (LIFO/FIFO).
- Implement thủ công từng cấu trúc và đo hiệu năng so với library.

**Khái niệm chính**
- Contiguous vs non-contiguous memory; dynamic array (amortized O(1) append).
- Singly/doubly linked list; sentinel node; raw pointer vs iterator.
- Stack: push/pop/peek, undo stack, expression evaluation.
- Queue: circular buffer, deque, producer-consumer.

**Dự án thực hành**
- Viết thư viện `mini-collections` (Java hoặc TypeScript) gồm ArrayList, LinkedList, ArrayStack, ArrayQueue; benchmark 1M thao tác append/pop/peek so với implementation chuẩn của ngôn ngữ.

**Tiêu chí đánh giá**
- Đúng độ phức tạp O(1)/O(n) cho từng thao tác và giải thích được bằng cách duyệt memory.
- Benchmark có số liệu chạy thật, kết luận được khi nào cấu trúc nào thắng.
- Unit test phủ mọi nhánh (empty, single, boundary).

## Bài 2: Trees and Graphs — Traversal Algorithms

**Mục tiêu học tập**
- Implement BFS/DFS cho cả tree và graph; nhận diện bài toán bằng từng traversal.
- So sánh đệ quy vs iterative (explicit stack/queue); xử lý đồ thị có chu trình.
- Áp dụng binary tree, BST, trie vào bài toán thực tế.

**Khái niệm chính**
- Preorder/inorder/postorder; level-order (BFS).
- Adjacency list vs adjacency matrix; visited set; cycle detection.
- BST insert/search/delete; balanced tree (đại cương AVL/Red-Black).
- Trie cho prefix search; topological sort cho DAG.

**Dự án thực hành**
- Xây dựng "Dependency Resolver": đọc file dependencies dạng `a -> b`, phát hiện chu trình, xuất thứ tự cài đặt bằng topological sort; kèm visualization BFS/DFS cho cây quyết định.

**Tiêu chí đánh giá**
- Đúng cả trên đồ thị có chu trình và disconnected components.
- Giải thích được trade-off adjacency list vs matrix với số liệu bộ nhớ.
- Test với đồ thị lớn (10^5 nodes) không stack overflow (dùng iterative).

## Bài 3: Sorting and Searching Algorithms

**Mục tiêu học tập**
- Implement và phân tích quicksort, mergesort, heapsort; biết case tệ nhất của từng loại.
- Viết binary search đúng (invariant, mid calculation) và các biến thể (lower/upper bound).
- Chọn thuật toán theo dữ liệu (nearly-sorted, small n, external sort — đại cương).

**Khái niệm chính**
- Comparison sort lower bound Ω(n log n); non-comparison (counting/radix) — giới hạn.
- Stability; in-place; adaptive sort (insertion sort trên partial run).
- Binary search invariant; interpolation search — đại cương.
- Top-k với heap; two pointers trên mảng đã sắp.

**Dự án thực hành**
- "Sort Lab": benchmark quicksort/mergesort/Timsort trên 5 loại dữ liệu (ngẫu nhiên, đã sắp, đảo ngược, nhiều khóa trùng, lớn) — tự dựng số liệu, rút ra guideline chọn sort.

**Tiêu chí đánh giá**
- Binary search không off-by-one qua bài test 100+ case biên.
- Benchmark có visualization (đồ thị thời gian vs n) và kết luận đúng với lý thuyết.
- Giải thích được recursion depth và worst case của quicksort + cách randomize pivot.

## Bài 4: Complexity Analysis — Big O Notation

**Mục tiêu học tập**
- Phân tích Big O/Ω/Θ cho code có loop, đệ quy, nested call.
- Phân biệt worst/average/amortized; áp dụng vào ước lượng dữ liệu thực.
- Đọc benchmark và phát hiện đo sai (warmup, GC, outlier).

**Khái niệm chính**
- Asymptotic notation; drop constants; master theorem (đại cương).
- Space complexity; stack space của đệ quy.
- Amortized analysis (dynamic array).
- Benchmark methodology: warmup,多次 runs, percentile thay vì mean.

**Dự án thực hành**
- "Complexity Auditor": nhận 10 hàm mã nguồn, dự đoán Big O trước khi đo, rồi viết benchmark xác minh — sai ở đâu giải thích tại sao (vd: hidden O(n) trong `contains` của list).

**Tiêu chí đánh giá**
- Dự đoán khớp số đo thực nghiệm trong ±1 bậc thô cho mọi hàm.
- Nhận diện được 3/3 bẫy benchmark (GC, cache, data distribution).
- Giải thích được amortized O(1) của append.

## Bài 5: Memory Management and Pointers

**Mục tiêu học tập**
- Mô tả stack/heap, tham chiếu vs sao chép, lifetime của object.
- Nhận diện và sửa memory leak, dangling reference, aliasing bug.
- Hiểu cách Java/TypeScript gián tiếp quản lý con trỏ (reference) và implications.

**Khái niệm chính**
- Stack frame, heap allocation, escape analysis (đại cương).
- Value semantics vs reference semantics; copy-on-write (đại cương).
- Memory leak patterns: listener không remove, cache không bound, ThreadLocal.
- GC roots, reachability — chuẩn bị cho Bài 8.
- TypeScript: closure giữ reference, `WeakMap/WeakRef`.

**Dự án thực hành**
- "Leak Hunter": dùng `jmap`/`heap dump` (Java) hoặc `--inspect` heap snapshot (Node) tìm và sửa 3 leak cố tình cài trong demo service; ghi lại trước/sau bằng số liệu bộ nhớ.

**Tiêu chí đánh giá**
- Chỉ đúng GC root cho object bị leak trong heap dump.
- Sửa leak mà không phá behavior (test xanh).
- Giải thích được trade-off reference vs value với ví dụ code cụ thể.

---

# Stage 2 — Java & TypeScript Mastery

## Bài 6: Java Collections Framework Deep Dive

**Mục tiêu học tập**
- Chọn đúng implementation của `List/Set/Map/Queue` theo yêu cầu (thread-safety, order, performance).
- Đọc source ArrayList/HashMap:扩容, hash collision, load factor.
- Tránh được các bug kinh điển: ConcurrentModificationException, equals/hashCode contract.

**Khái niệm chính**
- Interface hierarchy; `ArrayList` vs `LinkedList` (vẫn thua trong đa số case).
- `HashMap`: bucket, treeify at 8, resize 0.75; `LinkedHashMap` cho LRU access-order.
- `TreeMap`/`Comparator`; immutability: `List.of`, `Map.copyOf`.
- Fail-fast vs fail-safe iterator; `ConcurrentHashMap` semantics.

**Dự án thực hành**
- Cài đặt lại LRU Cache bằng `LinkedHashMap(accessOrder=true)` và bằng double-linked list + HashMap thủ công; benchmark và giải thích cấu trúc giống nhau.

**Tiêu chí đánh giá**
- Trả lời đúng 5 tình huống "dùng gì thay thế cho X" với lý do cụ thể.
- Viết được equals/hashCode đúng contract và chứng minh bằng test HashMap lookup.
- Không còn ConcurrentModificationException trong code multi-thread demo.

## Bài 7: Concurrency in Java — Threads, Executors, CompletableFuture

**Mục tiêu học tập**
- Viết thread-safe code bằng lock, atomic, và concurrency utility; giải thích được tại sao.
- Dùng ExecutorService/CompletableFuture để compose bất đồng bộ, tránh callback hell.
- Nhận diện deadlock, race condition, livelock qua code và bằng công cụ.

**Khái niệm chính**
- Memory visibility: `volatile`, happens-before, synchronized.
- `ExecutorService`, thread pool sizing (CPU-bound vs I/O-bound), queue policy.
- `CompletableFuture`: thenCompose vs thenApply, exception handling, allOf.
- `ReentrantLock`, `ReadWriteLock`, `StampedLock` (đại cương); `ConcurrentHashMap` compute/merge.

**Dự án thực hành**
- "Order Pipeline": pipeline xử lý đơn hàng (validate → reserve stock → charge → notify) chạy bất đồng bộ với CompletableFuture, có timeout và retry; chủ động tạo race condition (bỏ synchronized) rồi sửa lại.

**Tiêu chí đánh giá**
- Pipeline có timeout/retry đúng, không resource leak (pool shutdown).
- Giải thích được happens-before trong bug đã tạo ra.
- Benchmark thread pool sizing: số thread tối ưu cho I/O demo.

## Bài 8: JVM Internals — Memory Model, Garbage Collection

**Mục tiêu học tập**
- Mô tả cấu trúc JVM memory (heap areas, metaspace, stack) và chọn vùng cho đối tượng.
- Đọc GC log, chẩn đoán pause/leak, so sánh G1 vs ZGC/CMS (đại cương).
- Tối ưu `-Xmx`, object allocation pattern để giảm GC pressure.

**Khái niệm chính**
- Eden/Survivor/Old; promotion; TLAB.
- GC roots; tracing vs copying; stop-the-world vs concurrent.
- Generational hypothesis; G1 regions; ZGC sub-millisecond pause (đại cương).
- Escape analysis → scalar replacement; object header/alignment.
- JMH cho benchmark tránh đo sai.

**Dự án thực hành**
- "GC Detective": chạy demo service với workload 10k req/s, bật GC log, xác định pause time p99, sửa 1 source allocation (object cache thay vì new mỗi request) và đo lại — số liệu trước/sau.

**Tiêu chí đánh giá**
- Đọc được GC log: tính được pause p95 từ output thật.
- Chẩn đoán đúng cause của một trong 3 bug được cài sẵn (promotion failure, metaspace leak, thrashing).
- Biết khi nào nên chọn G1 vs ZGC cho workload của mình.

## Bài 9: TypeScript Advanced Types and Generics

**Mục tiêu học tập**
- Sử dụng conditional types, mapped types, template literal types để mô hình hóa domain chính xác.
- Viết generic function/library type-safe, hiểu variance (covariance/contravariance) thực hành.
- Đọc và viết declaration file cho API bên thứ ba.

**Khái niệm chính**
- `keyof`, `typeof`, indexed access; `infer` in conditional types.
- Mapped types: `Partial/Record/Pick/Omit`; template literal types.
- Generics constraints, default generics; type inference trong pipeline.
- `satisfies`, const type parameters (TS 5+), branded types.
- Variance: function parameter bivariance gotcha.

**Dự án thực hành**
- Xây "Typed API Client": tự sinh types từ OpenAPI-like JSON, có generic `request<T>()`, typed routes (`/users/:id` → param type), và branded ID types chống trộn `UserId` vs `OrderId`.

**Tiêu chí đánh giá**
- 100% `strict` mode, không `any` ngầm (chỉ `unknown` + narrowing).
- Chống được bug trộn ID qua type-level test (`@ts-expect-error`).
- Giải thích được khi nào generic over-constraint làm code tệ hơn.

## Bài 10: TypeScript Decorators and Metadata Reflection

**Mục tiêu học tập**
- Viết class/property/method decorator theo cả legacy và stage-3 proposal.
- Dùng `reflect-metadata` để xây validation/serialization library mini.
- Biết giới hạn của decorator với type erasure (design-time vs runtime).

**Khái niệm chính**
- Legacy decorators (experimentalDecorators) vs TC39 decorators (ES decorators).
- Class vs method vs getter/setter decorator; decorator factory.
- `reflect-metadata`: design:paramtypes, limits khi emitDecoratorMetadata.
- Pattern: validation, logging, memoize, DI container mini.
- Vite/NestJS/TyperPC real-world usage.

**Dự án thực hành**
- "Mini-Valid": library decorator `@IsString() @Min(0)` validate DTO tự động, có unit test; so sánh với class-validator thật và giải thích layer nào nên giữ.

**Tiêu chí đánh giá**
- Decorator chạy đúng cả với kế thừa và getter/setter.
- Validation bắt được 10/10 case test (type, bound, required).
- Trình bày được 2 trade-off (emitDecoratorMetadata + isolatedDeclarations, build time).

---

# Stage 3 — API, Database, Caching & Messaging

## Bài 11: RESTful API Design Principles and Best Practices

**Mục tiêu học tập**
- Thiết kế resource-oriented API: URI, method, status code, pagination consistent.
- Xây error contract, idempotency, HATEOAS (đại cương) cho API production.
- Đọc spec OpenAPI và viết contract-first cho service của mình.

**Khái niệm chính**
- Resource modeling; plural nouns; nesting depth ≤ 2.
- GET/POST/PUT/PATCH/DELETE semantics; idempotency key cho POST.
- Status code đúng (400 vs 422 vs 409); error body RFC 7807 problem+json.
- Pagination: cursor vs offset; filtering/sorting query convention.
- Rate limit headers (RFC 6585/9580), conditional request (ETag).

**Dự án thực hành**
- Thiết kế OpenAPI cho module "Orders" của Mini-Platform: CRUD + filter + pagination cursor + error contract; generate client và viết integration test against contract.

**Tiêu chí đánh giá**
- 0 endpoint thiếu status code/error model trong OpenAPI review.
- Idempotency hoạt động: gửi trùng 2 lần chỉ tạo 1 đơn.
- Peer review: 2 reviewer đồng ý URI không breaking khi đổi schema.

## Bài 12: GraphQL vs REST — Architecture Trade-offs

**Mục tiêu học tập**
- Thiết kế GraphQL schema; giải thích được N+1 problem và DataLoader.
- So sánh caching, versioning, error handling, team workflow giữa GraphQL và REST.
- Đưa ra khuyến nghị có luận điểm cho use case cụ thể.

**Khái niệm chính**
- Schema-first: type, query/mutation/subscription.
- Resolver; N+1; DataLoader batching/caching.
- GraphQL caching difficulty (POST, query hash) vs REST HTTP cache.
- Persisted queries; complexity limiting; deprecation directives.
- Federation / schema stitching (đại cương).

**Dự án thực hành**
- "Same data, two APIs": cài cùng 1 dataset Orders/Users bằng REST và GraphQL; đo số round-trip cho 3 UI scenarios (list, detail, nested) và viết memo 1 trang chọn chiến lược.

**Tiêu chí đánh giá**
- GraphQL demo không còn N+1 (chứng minh bằng query log).
- Memo có số liệu đo được, nêu ít nhất 3 trade-off thực.
- Biết khi nào REST vẫn thắng (public API, cache-heavy).

## Bài 13: API Versioning Strategies and Migration

**Mục tiêu học tập**
- Chọn strategy versioning (URL, header, media type) và justify theo audience.
- Thiết kế backward-compatible change; thực hiện deprecation có kiểm soát.
- Lập kế hoạch migration không downtime cho client đang chạy.

**Khái niệm chính**
- URI `/v1` vs `Accept` header vs media type versioning.
- Additive vs breaking changes; additive là miễn phí.
- Deprecation: Sunset header, warning headers, telemetry client usage.
- Expand-contract (parallel run) pattern; feature flag cho API mới.
- SDK/codegen impact; consumer-driven contract test.

**Dự án thực hành**
- "v1 → v2 migration": đổi `userId` dạng string sang object ref trên API Orders, hỗ trợ song song 2 versions 2 tuần, viết script đo % traffic còn gọi v1 và runbook deprecation.

**Tiêu chí đánh giá**
- v1 vẫn xanh trong toàn bộ integration test cũ.
- Có dashboard/đo được tỷ lệ client trên v1.
- Breaking change có 3 lớp bảo vệ: documentation, warning header, timeline.

## Bài 14: Relational Database Design and Normalization

**Mục tiêu học tập**
- Phân tích yêu cầu nghiệp vụ → ER model → schema quan hệ đúng 3NF/BCNF.
- Biết khi nào nên denormalize (và giá phải trả).
- Thiết kế primary key, FK, constraint bảo vệ data integrity.

**Khái niệm chính**
- Entities, relationships, cardinality; crow's foot.
- 1NF/2NF/3NF/BCNF; functional dependency.
- Surrogate vs natural key; UUID vs bigint (trade-off index).
- ON DELETE behavior; CHECK constraint; composite index interaction (xem Bài 15).
- Slowly Changing Dimension — đại cương.

**Dự án thực hành**
- Thiết kế schema cho Mini-Platform (users, products, orders, order_items, payments) từ user story; viết migration SQL với constraint đầy đủ; tạo 20 câu truy vấn nghiệp vụ và kiểm tra data vẫn đúng sau insert/update anomaly test.

**Tiêu chí đánh giá**
- Không còn update/insert/delete anomaly qua bài test thực nghiệm.
- Mỗi bảng có PK và FK được khai báo (không "trust me").
- Giải thích được 1 chỗ denormalize có chủ đích và mitigation (trigger/sync job).

## Bài 15: SQL Query Optimization and Indexing

**Mục tiêu học tập**
- Đọc `EXPLAIN ANALYZE`, nhận diện seq scan, nested loop sai, missing index.
- Thiết kế composite index theo rule of thumb và verify bằng số liệu.
- Sửa được query chậm trong production-like dataset.

**Khái niệm chính**
- B-tree vs GIN/GiST/BRIN (đại cương); covering index; index selectivity.
- Leftmost prefix rule; equality vs range trong composite index.
- Join order; statistics; why `SELECT *` + offset deep pagination hurt.
- Query plan reading: rows estimate vs actual.

**Dự án thực hành**
- "Slow Query Clinic": dataset 1M rows (tự sinh), 10 query có sẵn chậm; với mỗi query: dự đoán plan → chạy EXPLAIN → đề xuất index/change → đo lại; ghi bảng before/after p95.

**Tiêu chí đánh giá**
- Mọi query 10/10 đạt p95 mục tiêu đã đặt trước.
- Không over-index: mỗi index thêm phải justify được dùng bởi ≥1 query.
- Giải thích được tại sao index sai không giúp (với plan thật).

## Bài 16: NoSQL Databases — MongoDB, Cassandra, Redis

**Mục tiêu học tập**
- Chọn document/wide-column/kv theo access pattern (query-first modeling).
- Thiết kế schema MongoDB denormalized có chủ đích; hiểu Cassandra partition key.
- Dùng Redis đúng data structure cho bài toán (không phải mọi thứ là string).

**Khái niệm chính**
- CAP bias per database; eventual consistency.
- MongoDB: embedding vs referencing, aggregation pipeline, secondary index limits.
- Cassandra: partition key vs clustering key, hot partition, TTL.
- Redis: string/hash/zset/set/list; Redis Streams; pub/sub limits.
- Access pattern driven modeling: query là vua.

**Dự án thực hành**
- "Multi-store Mini-Platform": Orders trong PostgreSQL, session/leaderboard trong Redis (zset), event log bất biến trong MongoDB; mỗi store justify bằng 1 access pattern cụ thể, benchmark read path.

**Tiêu chí đánh giá**
- Mỗi quyết định store có "query X sẽ chạy thế nào" viết ra.
- Redis leaderboard trả top-10 dưới 1ms (số đo thật).
- Phân biệt được embedding vs referencing qua 3 scenario.

## Bài 17: Database Transactions and ACID Properties

**Mục tiêu học tập**
- Giải thích được A/C/I/D và cách từng DB实现; chọn isolation level theo anomaly chấp nhận được.
- Nhận diện dirty read, non-repeatable read, phantom bằng experiment.
- Thiết kế atomic workflow với idempotent operation.

**Khái niệm chính**
- ACID; isolation levels: RU/RU/RR/Serializable + write skew (không bị RR chặn!).
- MVCC; snapshot isolation; row lock vs optimistic version check.
- Deadlock trong transaction; retry strategy.
- Idempotency key + unique constraint = safety net.

**Dự án thực hành**
- "Anomaly Lab": chạy 2 session concurrency với từng isolation level, tự quan sát anomaly; sửa demo transfer tiền (double-spend) bằng version check + unique constraint.

**Tiêu chí đánh giá**
- Trả lời đúng isolation level nào chặn được anomaly nào (bảng tự điền từ experiment).
- Transfer không bao giờ mất tiền qua 1000 lần fuzz concurrency.
- Biết viết skew và tại sao Serializable mới chặn.

## Bài 18: Caching Patterns — Redis, Memcached, CDN

**Mục tiêu học tập**
- Áp dụng cache-aside, write-through, write-behind, refresh-ahead đúng chỗ.
- Thiết kế TTL + cache stampede/penetration/avalanche protection.
- Đo được cache hit ratio và tác động lên p95 và DB load.

**Khái niệm chính**
- Cache-aside vs read-through vs write-through/write-behind.
- CDN edge caching; Cache-Control/ETag/vary; stale-while-revalidate.
- Hot key; singleflight/coalescing; probabilistic early expiration.
- Local (Caffeine) vs distributed (Redis) — latency vs consistency.

**Dự án thực hành**
- "Cache for Read-Heavy Catalog": thêm 3 tầng cache (in-process → Redis → CDN) cho API products; đo hit ratio, p95, DB QPS ở 3 mức load; tự tạo cache stampede 500 concurrent rồi sửa bằng locking + TTL jitter.

**Tiêu chí đánh giá**
- Hit ratio ≥ 90% ở steady state (số đo).
- Stampede đã bị chặn: DB QPS spike < 2x baseline.
- Trình bày được sơ đồ data flow 3 tầng với invalidation point.

## Bài 19: Cache Invalidation Strategies and Pitfalls

**Mục tiêu học tập**
- Thiết kế invalidation strategy: TTL, version key, pub/sub, CDC.
- Phát hiện và sửa stale read trong scenario dữ liệu thay đổi.
- "There are only two hard things" — làm được phần khó một cách có kỷ luật.

**Khái niệm chính**
- Time-based vs event-based invalidation; cache versioning prefix.
- Lazy invalidation vs eager; write-through + delete (delayed double delete).
- Redis keyspace notification limits; CDC (Debezium — đại cương).
- Stampede khi invalidate hàng loạt (mass invalidation).
- Observability: stale read detector, hit ratio alerts.

**Dự án thực hành**
- "Never Stale": viết test concurrency chứng minh stale read xảy ra với TTL-only, rồi sửa bằng pattern "DB commit → outbox → pub/sub invalidate" cho Mini-Platform; đo thời gian stale tối đa trước/sau.

**Tiêu chí đánh giá**
- Stale window < 100ms với invalidation event-driven (số đo).
- Có thể chứng minh được bằng test (mô phỏng race) chứ không chỉ nói.
- Giải thích được tại sao "delete + delayed re-delete" cần thiết.

## Bài 20: Message Queues — RabbitMQ, Kafka, SQS

**Mục tiêu học tập**
- Chọn messaging model (queue vs log) theo yêu cầu: ordering, replay, throughput.
- Thiết kế consumer group, idempotent consumer, poison message handling.
- Đánh giá được trade-off exactly-once vs at-least-once trong thực tế.

**Khái niệm chính**
- RabbitMQ: exchange types, routing key, prefetch, DLQ.
- Kafka: partition key, offset, consumer group, retention, exactly-once (đại cương).
- SQS: standard vs FIFO, visibility timeout, delay queue.
- Message ordering guarantees; idempotency key; outbox pattern (liên kết Bài 19).
- Backpressure; DLQ + retry with exponential backoff.

**Dự án thực hành**
- "Order Event Bus": phát order.created/paid/shipped qua RabbitMQ (cho task queue) và Kafka (cho event stream) trong cùng Mini-Platform; viết consumer idempotent (dedupe bằng event id), xử lý poison message xuống DLQ, đo throughput 2 broker.

**Tiêu chí đánh giá**
- Consumer chạy lại không xử lý trùng (test kill & restart giữa chừng).
- Poison message vào DLQ, không chặn partition/queue.
- Viết được memo chọn broker cho 3 scenario với lý do đo được.

---

# Stage 4 — Distributed Systems & Scalability

## Bài 21: Distributed Systems Fundamentals and CAP Theorem

**Mục tiêu học tập**
- Mô tả các tính chất của hệ phân tán: đồng hồ, failure model, network partition.
- Áp dụng CAP/PACELC đúng cách (không phải "chọn C hoặc A đơn giản").
- Thiết kế hệ thống chịu lỗi: replication, quorum, idempotency end-to-end.

**Khái niệm chính**
- Fallacies of distributed computing; partial failure; exactly-once là illusion.
- CAP: partition tolerance là bắt buộc; PACELC mở rộng khi không partition.
- Consistency models: strong, causal, eventual; read-your-writes.
- Failure detectors; retry storms; backoff jitter.
- Quorum read/write (W + R > N).

**Dự án thực hành**
- "Partition Simulator": mô phỏng network partition cho cluster 3 node (testcontainers hoặc script network partition), quan sát C/A behavior theo thiết kế; viết incident note cho lựa chọn của mình.

**Tiêu chí đánh giá**
- Trả lời đúng 5 câu hỏi CAP "gotcha" (vd: CA trên WAN là gì).
- Hệ thống demo tự phục hồi sau partition, không mất dữ liệu đã ack.
- Incident note nêu được quyết định + lý do + điều kiện đảo ngược.

## Bài 22: Consensus Algorithms — Paxos, Raft

**Mục tiêu học tập**
- Giải thích được Raft: leader election, log replication, safety.
- Chạy Raft thật (etcd/raft lib) và quan sát leader churn.
- Biết tại sao Paxos khó và khi nào cần consensus thật sự.

**Khái niệm chính**
- Consensus problem; impossibility (FLP) — high level.
- Raft: term, election timeout, heartbeat; log matching property; commit rule.
- Leader-follower; snapshot compaction (đại cương).
- Multi-Paxos vs Raft; Practical Byzantine (đại cương, chỉ nhận diện).
- Real systems: etcd, ZooKeeper (ZAB), Consul.

**Dự án thực hành**
- "Mini etcd": cài Raft bằng thư viện (ví dụ: Atomix/JRaft cho Java, hoặc toy implementation TS) cho KV store 3 node; thí nghiệm: kill leader, measure failover time, split vote, network delay.

**Tiêu chí đánh giá**
- Failover tự động < 2s trong experiment (số đo).
- Không bao giờ có 2 leader cùng term (kiểm chứng qua log).
- Giải thích được tại sao không "vote lại ngay khi heartbeat miss".

## Bài 23: Distributed Transactions — 2PC, Saga Pattern

**Mục tiêu học tập**
- So sánh 2PC, TCC, Saga; chọn pattern theo latency/availability requirement.
- Implement saga với compensation và idempotency; xử lý partial failure.
- Phân biệt được outbox vs dual write.

**Khái niệm chính**
- 2PC: coordinator, blocking problem, coordinator failure.
- Choreography vs orchestration saga; compensation actions.
- Isolation trong saga: semantic lock, commutative updates (đại cương).
- Outbox + CDC; inbox table cho consumer.
- Idempotency token; forward recovery vs backward recovery.

**Dự án thực hành**
- "Saga: Place Order" (reserve stock → create payment → confirm) với orchestrator; tiêm fault vào từng bước, chứng minh hệ thống roll back bằng compensation và không bao giờ charged-but-not-reserved.

**Tiêu chí đánh giá**
- 10/10 fault injection scenario kết thúc ở state nhất quán (có test tự động).
- Không có dual write (viết DB + emit event trực tiếp) trong design.
- Giải thích được khi nào 2PC vẫn hợp lý (in-DB, low latency LAN).

## Bài 24: Horizontal vs Vertical Scaling Strategies

**Mục tiêu học tập**
- Đo bottleneck (CPU, IO, memory, connection) trước khi quyết định scale.
- Thiết kế stateless service để scale ngang; xử lý state ngoài app tier.
- Ước lượng capacity và chi phí cho 2 hướng scale.

**Khái niệm chính**
- Vertical: limit, downtime, cost curve.
- Horizontal: stateless, session externalization, shared-nothing.
- Connection pool sizing vs DB max connections khi scale out.
- Data partitioning/sharding introduction (vd: by user_id).
- Autoscaling signals: CPU, queue depth, custom metric.

**Dự án thực hành**
- "Scale Lab": load test service Mini-Platform (k6/Locust), xác định bottleneck, thử scale up (máy lớn hơn) vs scale out (n instances) với số liệu throughput/p95/cost per 1k requests.

**Tiêu chí đánh giá**
- Chỉ đúng bottleneck qua profiler/metric, không đoán.
- Scale-out đạt near-linear đến điểm saturation (có đồ thị).
- Capacity plan ước lượng đúng ±20% cho load gấp 5 lần.

## Bài 25: Load Balancing — Algorithms and Implementation

**Mục tiêu học tập**
- So sánh round-robin, least-connections, weighted, consistent hashing.
- Thiết kế health check, connection draining, graceful shutdown.
- Phân biệt L4 vs L7 load balancing và lựa chọn.

**Khái niệm chính**
- Algorithms: RR, WRR, least connections, least response time, maglev/consistent hashing.
- L4 (TCP) vs L7 (HTTP): TLS termination, routing theo path/host.
- Health checks: active vs passive; outlier detection.
- Session persistence; sticky sessions vs stateless.
- LB trong cloud: ALB/NLB/GSLB; anycast (đại cương).

**Dự án thực hành**
- "LB Bench": viết reverse proxy/load balancer mini (Node/Java) với 3 thuật toán, 4 backend giả (latency khác nhau); đo distribution + p95; thí nghiệm kill backend để thấy health check + draining.

**Tiêu chí đánh giá**
- Không request nào gửi tới backend đã chết sau failover window (số đo).
- Distribution của least-connections cân bằng hơn RR với workload skew (có số liệu).
- Graceful shutdown: không có request nào bị reset khi rolling restart.

---

# Stage 5 — Cloud-Native, DevOps & Reliability

## Bài 26: Database Sharding và Partitioning — Phân mảnh database để scale ngang dữ liệu

**Mục tiêu học tập**
- Phân biệt shard vs partition vs replica — ba khái niệm hay bị nhầm lẫn nhất trong phỏng vấn senior.
- Chọn được shard key đúng — kỹ năng sống còn, quyết định "10 năm" của hệ thống.
- Implement 4 chiến lược chia: range, hash, directory, composite — code Java 17 (`ShardRouter`) + TypeScript chạy được.
- Phân tích hotspot, cross-shard join/transaction, resharding/hot splitting.
- Đánh giá managed sharding (Vitess, Citus, MongoDB sharding, Google Spanner) vs tự xây.

**Khái niệm chính**
- Shard key selection: cardinality, query pattern, growth projection.
- Range vs hash vs directory vs composite sharding — trade-off matrix.
- Cross-shard query: scatter-gather, distributed transaction, two-phase commit.
- Hotspot detection và mitigation: virtual shard, consistent hashing, pre-splitting.
- Resharding strategy: dual-write → backfill → cutover → verify; zero-downtime migration.
- Managed solutions: Vitess (MySQL), Citus (PostgreSQL), MongoDB sharding, Google Spanner.

**Dự án thực hành**
- Lab 1: Build `HashShardRouter` + `RangeShardRouter` Java 17, insert 100k key, in histogram, trả về các shard có skew > 30%.
- Lab 2: Phân mảnh đơn hàng e-commerce — 2 bảng `orders` (shard theo `user_id`) + `shop_orders` (shard theo `shop_id`, denormalized). Dual-write tạo order, query theo user VÀ theo shop đều trả đúng.
- Lab 3: Hotspot & resharding — mô phỏng shard skew (range theo ID tăng dần), implement split hot shard: dual-write → backfill → cutover → verify. Không query nào fail trong lúc reshard.

**Tiêu chí đánh giá**
- ShardRouter thread-safe, benchmark 1M ops < 100ms.
- Dual-write không mất data qua 1000 concurrent writes.
- Resharding zero-downtime: 0 failed query trong 60s cutover window.

## Bài 27: Circuit Breakers and Fault Tolerance Patterns — Chống sập hàng loạt

**Mục tiêu học tập**
- Giải thích được circuit breaker hoạt động ở level nào trong call path.
- Viết được state machine CLOSED → OPEN → HALF_OPEN chạy được.
- Chọn được tham số threshold/timeout theo SLA.
- Kết hợp retry + circuit breaker + bulkhead + fallback đúng thứ tự.
- Nhận diện failure modes của chính circuit breaker (thundering herd khi half-open, clock skew, distributed state).

**Khái niệm chính**
- Circuit breaker state machine: CLOSED (normal) → OPEN (fail-fast) → HALF_OPEN (probe).
- Failure detection: sliding window (count-based vs time-based), error threshold, timeout.
- Fallback strategy: cache, default value, graceful degradation, async queue.
- Bulkhead pattern: isolate failure domain (thread pool per dependency, separate connection pool).
- Retry + circuit breaker composition: retry chỉ khi transient error, breaker khi dependency dead.
- Distributed circuit breaker: shared state (Redis) vs local state (per-instance) — trade-off.

**Dự án thực hành**
- Lab 1: Xây Simple Circuit Breaker từ đầu (Java 17) — state machine với sliding window, thread-safe, log transition kèm timestamp.
- Lab 2: Circuit Breaker cho Payment Gateway có Fallback (TypeScript/Node.js) — breaker riêng theo provider, fallback ladder (failover → enqueue → error), metrics đếm `rejected_fast`, `fallback_used`.
- Lab 3: So sánh & đo lường: có breaker vs không — load test 200 concurrent threads, dependency fail 100% trong 10s, đo p99 latency, thread pool busy, error rate, recovery time.

**Tiêu chí đánh giá**
- State machine chuyển đúng qua 1000 failure scenarios.
- Fallback ladder hoạt động: provider A die → B serve → queue pending → error cuối cùng.
- p99 latency giảm ≥ 5x khi có breaker (số liệu thật).

## Bài 28: Rate Limiting và Throttling — Bảo vệ hệ thống bằng thuật toán giới hạn lưu lượng phân tán

**Mục tiêu học tập**
- Giải thích được vì sao API cần rate limit — không chỉ là anti-abuse mà là cơ chế bảo vệ capacity thật sự.
- Phân biệt và cài được 5 thuật toán: Fixed Window Counter, Sliding Window Log, Sliding Window Counter, Token Bucket, Leaky Bucket + GCRA.
- Thiết kế rate limiter hoạt động đúng trên nhiều instance (distributed) bằng Redis + Lua script nguyên tử.
- Đọc/ghi chuẩn header rate limit (`RateLimit*`, `Retry-After`, `429`) và chỉ ra các sai lầm phổ biến.
- Phân biệt rate limiting (điều chỉnh theo quota) vs throttling (làm chậm chủ động) vs retry storm.
- Đánh đổi được giữa độ chính xác, độ trễ, chi phí bộ nhớ — chọn đúng thuật toán cho đúng bài toán.

**Khái niệm chính**
- Fixed Window Counter: đơn giản nhưng boundary spike problem.
- Sliding Window Log: chính xác nhưng O(n) memory, không scale.
- Sliding Window Counter: compromise giữa accuracy và memory.
- Token Bucket: burst allowance, refill rate, capacity — phù hợp API có spike.
- Leaky Bucket + GCRA (Generic Cell Rate Algorithm): smooth output, phù hợp network shaping.
- Distributed rate limiter: Redis + Lua script nguyên tử, fail-open vs fail-closed, key design (user/IP/merchant).
- Multi-tier rate limiting: per-user, per-IP, per-merchant, per-downstream-service — composition pattern.

**Dự án thực hành**
- Lab 1: Token Bucket concurrency-safe (Java 17) — API search 10 req/s, burst 20, nhiều thread đồng thời, không dùng `synchronized` thô, dùng AtomicLong/CAS.
- Lab 2: Rate limiter phân tán Redis + Express (TypeScript) — 4 instance Node.js, tổng thống = 100 req/phút (không phải 400), Lua script nguyên tử, header `X-RateLimit-*` + `Retry-After`, fail-open có log khi Redis mất.
- Lab 3: Multi-tier rate limiting cho Payment API — tier merchant (100 req/phút), per-IP anti-abuse (30 req/10s), daily cap (10.000 req/ngày), budget riêng cho downstream fraud-service (50 req/s).

**Tiêu chí đánh giá**
- Token Bucket thread-safe: 1M concurrent acquire < 500ms, 0 race condition.
- Distributed limiter: 4 instance tổng = 100 req/phút (sai số < 2%).
- Multi-tier composition: merchant vượt tier → deny, IP vượt burst → deny, fraud-service vượt budget → deny, tất cả log structured.

## Bài 29: Monitoring, Logging, and Observability — Xây dựng hệ thống production-grade từ zero đến hero

**Mục tiêu học tập**
- Hiểu rõ 3 trụ cột của Observability: Logs, Metrics, Traces — và trade-off giữa chúng.
- Thiết kế chiến lược structured logging có correlation cho distributed systems.
- Triển khai distributed tracing với OpenTelemetry (context propagation, span, sampling).
- Xây dựng monitoring dashboard và alerting strategy theo SLO, tránh alert fatigue.
- Phân biệt monitoring vs observability và biết khi nào cần cái gì.
- Implement production-grade observability stack (Prometheus, Grafana, ELK/Loki, Jaeger/Tempo).

**Khái niệm chính**
- Three pillars: Logs (discrete events), Metrics (aggregated time series), Traces (request flow across services).
- Structured logging: JSON format, correlation ID, context enrichment, log level discipline, PII scrubbing.
- Metrics: counter, gauge, histogram, summary; RED (Rate, Errors, Duration) vs USE (Utilization, Saturation, Errors) metrics.
- Distributed tracing: span, context propagation (W3C traceparent), sampling (head vs tail), trace ID correlation với log.
- Alerting strategy: SLO-based alerting, multi-window burn rate, avoid alert fatigue, actionable alerts.
- Observability stack: Prometheus (metrics), Grafana (visualization), Loki/ELK (logs), Jaeger/Tempo (traces), OpenTelemetry (SDK + collector).

**Dự án thực hành**
- Lab 1: Build Structured Logging System (Node.js) — JSON structured logs, auto-generate correlation ID, context enrichment (user ID, request path, duration), log level filtering, sensitive data masking (credit card, password).
- Lab 2: Implement Metrics và Alerting — business metrics (orders/min, revenue, cart abandonment), technical metrics (request rate, error rate, latency percentiles), resource metrics, alerting rules theo SLO.
- Lab 3: Distributed Tracing với OpenTelemetry — API Gateway → Order Service → Payment Service, trace propagation qua HTTP, DB span, visualize trong Jaeger, correlation log ↔ trace.

**Tiêu chí đánh giá**
- Structured log: 100% JSON format, correlation ID xuyên suốt request flow, 0 PII leak.
- Metrics dashboard: RED metrics cho mọi service, alert fire đúng SLO violation, 0 false positive trong 24h test.
- Distributed trace: end-to-end trace qua 3 service + DB, trace ID match với log, sampling rate 1% vẫn đủ debug production issue.

## Bài 30: Microservices Architecture: Boundaries and Communication

**Mục tiêu học tập**
- Vẽ bounded context và ranh giới service theo domain, không theo layer.
- Chọn synchronous (gRPC/REST) vs async (events) cho từng tương tác.
- Tránh distributed monolith và nano-service anti-pattern.

**Khái niệm chính**
- DDD lite: aggregate, bounded context, ubiquitous language (đại cương).
- Communication: request/response vs event-driven; retry & timeout budgets.
- Chain of calls → fan-out; cascading failure; circuit breaker.
- Database per service; shared DB anti-pattern.
- Saga liên kết (Bài 23).

**Dự án thực hành**
- "Split the Monolith": tách Mini-Platform thành Orders + Inventory + Payments với giao tiếp REST (sync) cho query và events (async) cho side effects; vẽ C4 diagrams; đo latency breakdown mỗi hop.

**Tiêu chí đánh giá**
- Không có service nào truy cập DB của service khác (test qua grants/network).
- Có 1 giao tiếp async chứng minh được decoupling (stop consumer, sender vẫn ok).
- Latency budget ghi rõ mỗi hop và measured value.

## Bài 31: Service Mesh: Istio và mTLS

**Mục tiêu học tập**
- Cài đặt service mesh cơ bản và hiểu data plane/sidecar.
- Áp dụng mTLS zero-trust giữa service, retry/timeout/circuit breaker qua policy.
- Đo và so sánh overhead của sidecar proxy.

**Khái niệm chính**
- Control plane vs data plane; Envoy sidecar.
- mTLS: identity SPIFFE (đại cương); strict vs permissive mode.
- VirtualService/DestinationRule: traffic splitting (canary), retries, timeouts.
- Observability từ mesh: golden metrics (RED).
- Overhead: latency, CPU của sidecar.

**Dự án thực hành**
- Istio trên cluster demo: bật strict mTLS, deploy canary 90/10 cho Mini-Platform, áp dụng timeout+retry policy, đo golden metrics và so sánh latency có/không sidecar.

**Tiêu chí đánh giá**
- Traffic không qua mesh bị từ chối (chứng minh bằng curl lỗi).
- Canary 10% traffic xác nhận qua access log.
- Overhead sidecar được đo và chấp nhận được (< 5ms p95).

## Bài 32: Chaos Engineering and Resilience Testing

**Mục tiêu học tập**
- Thiết kế experiment: steady-state hypothesis → inject → verify.
- Thực hiện các fault injection: kill pod, network delay, disk full, dependency down.
- Biết blameless improvement loop sau mỗi thử nghiệm.

**Khái niệm chính**
- Chaos principles (Netflix); blast radius; steady-state hypothesis.
- Tools: Litmus/Chaos Monkey, tc netem, pod kill.
- Failure modes: latency spike, partial outage, retry storm, cascading failure.
- Game day; chaos in staging trước production.
- Resilience: bulkhead, timeout budget, graceful degradation.

**Dự án thực hành**
- "Game Day": viết 5 experiment cho Mini-Platform (kill 1/3 pods, increase DB latency 200ms, full disk log volume, broker down, clock skew nhẹ) với hypothesis + expected result; ghi kết quả pass/fail và hành động sửa.

**Tiêu chí đánh giá**
- Mỗi experiment có hypothesis viết trước, không "bấm nút rồi xem".
- Ít nhất 2 weakness được tìm ra và có fix + regression test.
- Hệ thống vẫn phục hồi tự động ở 4/5 experiment.

## Bài 33: Authentication — OAuth 2.0, JWT, OIDC

**Mục tiêu học tập**
- Giải thích được OAuth 2.0 là authorization framework (KHÔNG phải authentication protocol) và vì sao cộng đồng hay nhầm lẫn.
- Code được full Authorization Code Flow + PKCE end-to-end (Node.js/TypeScript và/hoặc Java 17).
- Phân tích được cấu trúc JWT (`header.payload.signature`), thuật toán ký (HS256 vs RS256/ES256), và các claim chuẩn (`iss`, `sub`, `aud`, `exp`, `nbf`, `iat`, `jti`, `scope`).
- Giải thích được OIDC là tầng identity xây trên OAuth 2.0 (ID Token, `/userinfo`, discovery document) và khi nào cần OIDC thay vì OAuth thuần.
- Nhận diện được attack surface: token leakage, algorithm confusion, token substitution, CSRF trong OAuth (`state`), open redirect, refresh token rotation.
- Thiết kế được chiến lược token lifecycle: access token TTL ngắn (5–15 phút), refresh token rotation + reuse detection, revocation (RFC 7009), introspection (RFC 7662).
- So sánh được Session cookie vs JWT self-contained vs opaque token + introspection.
- Áp dụng được BCP: PKCE bắt buộc, `state`, `nonce`, không đưa PII nhạy cảm vào JWT payload, key rotation JWKS.

**Khái niệm chính**
- OAuth 2.0 flows: Authorization Code (+ PKCE), Client Credentials, Device Code; Implicit flow deprecated.
- JWT structure: header (alg, typ, kid), payload (claims), signature (HMAC/RSA/ECDSA); alg=none attack.
- OIDC layer: ID Token (userinfo), discovery document (`/.well-known/openid-configuration`), JWKS endpoint.
- Token lifecycle: access token TTL (5–15 min), refresh token rotation + reuse detection, revocation (RFC 7009), introspection (RFC 7662).
- Session vs JWT vs opaque token: stateless vs stateful, revocation difficulty, scale vs security trade-off.
- Security best practices: PKCE mandatory, `state` parameter, `nonce` for OIDC, no PII in JWT payload, JWKS key rotation, secure redirect_uri (exact match, no regex).

**Dự án thực hành**
- Lab 1: "Sửa một Login tự chế hỏng hóc" — repo starter có login tự viết JWT với `alg:none` fallback, `redirect_uri` regex lỏng, state không tồn tại. Fix: ALLOWED_ALGS = ['RS256'], redirect_uri exact-match whitelist, state = randomBytes(16), PKCE verify S256.
- Lab 2: "OIDC RP với Google + tự host OP, JWKS rotation" — mock OP local (`oidc-provider`) hoặc Google OAuth client, Express + `openid-client` (TS) hoặc Spring Security OAuth2 Client (Java 17). Requirements: discovery, PKCE, nonce, token verify qua JWKS, refresh rotation, structured logging (không log token!), logout.
- Lab 3: "Thiết kế Auth cho 12 microservice theo bài 32" — event-driven system cần propagate identity + gateway verify token 1 lần (token exchange sang internal token). Viết ADR 1 trang: chọn JWT vs opaque, TTL, revocation strategy, key rotation runbook, threat model 5 mục (STRIDE).

**Tiêu chí đánh giá**
- Lab 1: 6/6 attack test bị chặn (alg:none, redirect_uri mismatch, missing state, PKCE fail, token expired, token tampered).
- Lab 2: OIDC flow hoạt động end-to-end, JWKS rotation không logout user, 0 token trong log.
- Lab 3: ADR có decision matrix, threat model đủ 5 STRIDE categories, peer review pass.

---

# Stage 6 — Security, Observability & Quality

## Bài 34: Authentication & Authorization — OAuth 2.0, OIDC, JWT

**Mục tiêu học tập**
- Phân biệt authentication vs authorization; implement đúng OAuth 2.0 flows.
- Thiết kế JWT: claim, expiry, refresh token rotation, revocation.
- Tránh được các lỗi kinh điển: none algorithm, token trong URL, confused deputy.

**Khái niệm chính**
- OAuth 2.0: authorization code + PKCE, client credentials; implicit bị deprecated.
- OIDC: id_token, userinfo, discovery.
- JWT: header/payload/signature; alg=none attack; key rotation.
- Refresh token rotation + reuse detection; token revocation limits.
- RBAC vs ABAC; scope vs role; service-to-service auth.

**Dự án thực hành**
- "Auth for Mini-Platform": tích hợp OIDC (Keycloak local), refresh token rotation, RBAC (admin/user/support) cho API, viết attack test: token hết hạn, token sửa claim, refresh token reuse bị phát hiện.

**Tiêu chí đánh giá**
- 6/6 attack test bị chặn (có test tự động).
- Flow PKCE hoạt động trên SPA demo.
- Key rotation được demo mà không logout user.

## Bài 35: Application Security — OWASP Top 10 và Secure Coding

**Mục tiêu học tập**
- Nhận diện và phòng tránh OWASP Top 10 trong code của chính mình.
- Áp dụng output encoding, parameterized query, CSRF/XSS defenses đúng chỗ.
- Chạy SAST/DAST và đọc kết quả không false-positive panic.

**Khái niệm chính**
- OWASP Top 10 (2021): broken access control, injection, crypto failures, etc.
- SQL injection; XSS (stored/reflected/DOM); CSRF; SSRF; IDOR.
- Parameterized query; content security policy; sameSite cookies.
- Secure headers (HSTS, frame options); rate limit login.
- Threat modeling lite: STRIDE theo component.

**Dự án thực hành**
- "Security fix sprint": 8 lỗ hổng cố ý trong Mini-Platform (IDOR, XSS comment, SSRF fetch, weak session, verbose error, no rate limit, mass assignment, path traversal); sửa hết, viết security regression test, chạy OWASP ZAP baseline.

**Tiêu chí đánh giá**
- ZAP baseline: 0 high vulnerability còn lại.
- Mọi fix có test chứng minh lỗ hổng bị đóng.
- Viết được threat model 1 trang cho module Orders.

## Bài 36: Secrets Management và Zero Trust Networking

**Mục tiêu học tập**
- Quản lý secret: injection lúc runtime, rotation, audit trail — không commit secret.
- Thiết kế zero trust: verify mọi request, least privilege, identity-based.
- Phân biệt secret vs config vs credential.

**Khái niệm chính**
- Vault/SOPS/Sealed Secrets/云 secret manager (đại cương); dynamic secret.
- Rotation policy; blast radius khi secret leak; audit log.
- Zero trust principles: never trust, always verify; micro-segmentation.
- mTLS (liên kết Bài 31); workload identity.
- 12-factor config; encrypt at rest & in transit checklist.

**Dự án thực hành**
- "No Secret in Git": quét repo bằng gitleaks (phát hiện secret đã commit), migrate sang Vault-style injection, viết runbook rotation 1 credential trong 15 phút; audit IAM policy của service (least privilege test).

**Tiêu chí đánh giá**
- Gitleaks CI pass, 0 secret trong history (đã rotate cái cũ).
- Service chỉ có đúng quyền cần (demonstrate bằng deny test).
- Rotation drill hoàn thành < 15 phút.

## Bài 37: Logging, Metrics, Distributed Tracing — OpenTelemetry

**Mục tiêu học tập**
- Thiết kế structured logging có correlation id xuyên service.
- Instrument application bằng OpenTelemetry SDK; nối trace qua async boundary.
- Thiết kế log levels và sampling policy cho production volume.

**Khái niệm chính**
- Structured log (JSON), log level discipline, PII scrubbing.
- Metrics: counter/gauge/histogram; label cardinality trap.
- Tracing: span, context propagation (W3C traceparent), sampling (head/tail).
- OpenTelemetry: SDK, exporter, collector.
- Correlation: trace_id ↔ log ↔ metrics.

**Dự án thực hành**
- "Trace a request": instrument Mini-Platform bằng OTel (HTTP + DB + queue spans), gửi request đi qua 3 service + 1 async consumer, truy vết end-to-end trong Jaeger; thêm log thiếu correlation và sửa.

**Tiêu chí đánh giá**
- 1 trace thể hiện đủ 3 service + 1 consumer span (ảnh chụp thật).
- Log query theo trace_id trả đúng dòng của request.
- Label metrics không vượt 1000 unique series (đo được).

## Bài 38: Prometheus và Grafana — Monitoring at Scale

**Mục tiêu học tập**
- Viết PromQL cho RED/USE dashboard; thiết kế scrape và retention.
- Xây dashboard hành động (actionable) và recording rules cho query nặng.
- Đánh giá được cardinality và cost của metric.

**Khái niệm chính**
- Pull model; labels; time series cardinality cost.
- PromQL: rate, histogram_quantile, aggregation, joins.
- Recording rules & alerting rules; Alertmanager routing/inhibition.
- Dashboards: RED per service, saturation, business metrics.
- Retention, remote write (đại cương).

**Dự án thực hành**
- "Ops Dashboard": stack Prometheus + Grafana cho Mini-Platform, 1 dashboard RED, 3 alert (error rate, latency, saturation), tạo incident bằng fault injection và điều hướng qua dashboard để tìm root cause trong < 10 phút.

**Tiêu chí đánh giá**
- Alert firing đúng fault, resolve tự động khi hết fault.
- Dashboard trả lời được "service nào đang lỗi" trong 1 thao tác.
- PromQL demo: tính p99 latency theo service từ histogram.

## Bài 39: Event-Driven Architecture & CQRS — Tách Write/Read Model cho hệ thống phân tán

**Mục tiêu học tập**
- Giải thích EDA bằng first principles — tại sao temporal coupling (coupling theo thời gian) là gốc rễ vấn đề của kiến trúc đồng bộ chặt.
- Phân biệt Command vs Event, và vì sao Command không phải là Event (từ ngữ nghĩa, tính bất biến, khả năng bị từ chối).
- Implement CQRS: tách Write model (normalized, transactional) khỏi Read model (denormalized, tối ưu cho view), với eventual consistency và projection.
- Chọn đúng pattern: sync request/response vs pub/sub vs CQRS — và khi nào không cần CQRS.
- Phát hiện & xử lý các lỗi đặc thù: dual-write problem, ordering violation, poison message, read-model drift.

**Khái niệm chính**
- Event-Driven Architecture: temporal decoupling, eventual consistency, scalability trade-off.
- Command vs Event: Command = intent (có thể bị từ chối), Event = fact (đã xảy ra, bất biến).
- CQRS pattern: separate write model (normalized, ACID) và read model (denormalized, optimized for query).
- Projection: event → read model update, idempotent (xử lý lại event 2 lần không đổi kết quả).
- Dual-write problem: viết DB + publish event không atomic → outbox pattern (liên kết Bài 20).
- Event ordering: partition key, single-writer per partition, idempotent consumer.
- Poison message: malformed event → DLQ (dead letter queue), alert, manual repair.
- Read-model drift: projection bug → read model sai → rebuild from event store.

**Dự án thực hành**
- Lab 1: "Đơn hàng & eventual consistency" (TypeScript) — mini checkout: command `PlaceOrder` publish `OrderPlaced`, projector ghi read-model, query endpoint trả summary. Outbox in-memory nhưng transactional, idempotent projector, poll-based read-your-write.
- Lab 2: "Tách Read model cho catalog 50k RPS" (Java 17) — cùng 1 DB, read query chậm do write lock; tách thành write repo + denormalized read store. 2 repository interface (`ProductWriteRepository`, `ProductReadRepository`), projection từ `ProductUpdated` event, benchmark 1000 read trước/sau.
- Lab 3: "Sự cố production: DLQ & schema evolution" (ops-focused) — mô phỏng consumer nhận event version 2 có field mới → crash; và 1 event malformed rơi vào vòng lặp retry. Script Node mô phỏng broker với retry + DLQ, consumer fail → NACK → retry 3 lần → DLQ, alert log có `correlationId`.

**Tiêu chí đánh giá**
- Lab 1: Idempotent projector xử lý lại event 2 lần không đổi kết quả, read-your-write < 100ms.
- Lab 2: Read throughput tăng ≥ 3x sau khi tách read model (benchmark thật).
- Lab 3: Poison message vào DLQ, không block queue, alert có correlationId để debug.

## Bài 40: Performance Profiling and Optimization

**Mục tiêu học tập**
- Dùng profiler (async-profiler/clinic.js) tìm hotspot CPU, lock contention, memory.
- Ứng dụng phương pháp: đo → giả thuyết → fix → đo lại (không optimize mù).
- Nhận diện anti-pattern: N+1, chatty I/O, sync block rộng.

**Khái niệm chính**
- CPU flame graph; allocation profile; lock contention.
- p50/p95/p99 vs mean; Amdahl's law.
- Latency breakdown: app vs db vs network vs queue.
- Backpressure vs queueing theory cơ bản (Little's law).
- Performance regression test trong CI.

**Dự án thực hành**
- "Make it 10x faster": service demo có 3 bottleneck cố ý (N+1 query, hot lock, sync DNS); dùng profiler tìm từng cái, fix, đo lại — target: p95 giảm ≥ 10x trên cùng dataset.

**Tiêu chí đánh giá**
- Flame graph trước/sau được lưu làm bằng chứng.
- Mỗi fix đi kèm số liệu p95 trước/sau.
- Không fix nào phá correctness (test suite xanh).

## Bài 41: Testing Strategies — Unit, Integration, E2E, Contract

> **⚠️ Ghi chú reference lệch (L41):** syllabus hứa nội dung "Testing Strategies", nhưng **file thật** `lessons/stage-06/lesson_41.md` / `.html` lại là **"Domain-Driven Design: Bounded Contexts"** (Module: Architecture, Stage 6). Nội dung Testing được bù đắp ở **Bài 61 (Advanced Testing Strategies)** — dùng Bài 61 làm bài thay thế khi cần học Testing; file DDD thật vẫn giữ ở `lessons/stage-06/lesson_41.*`.

**Mục tiêu học tập**
- Thiết kế test pyramid phù hợp team; chọn đúng level cho từng bug.
- Viết integration test với testcontainers; contract test giữa service.
- Đo và tăng mutation score / coverage có ý nghĩa.

**Khái niệm chính**
- Test pyramid vs trophy; ice-cream cone anti-pattern.
- Fakes vs mocks vs real (testcontainers); test isolation.
- Contract testing: Pact-style consumer-driven.
- E2E: Playwright/Cypress; when to use.
- Coverage vs mutation testing; flaky test policy.

**Dự án thực hành**
- "Test portfolio" cho Mini-Platform: unit (business logic), integration (DB+queue với testcontainers), contract (2 service), E2E (critical path 5 bước); đo coverage + mutation (PIT/mstry), viết test policy cho team.

**Tiêu chí đánh giá**
- E2E critical path ổn định 10 lần liên tiếp (0 flaky).
- Contract test bắt được 1 breaking change được tiêm vào.
- Coverage ≥ 70% dòng nghiệp vụ chính + mutation ≥ 50%.

## Bài 42: System Design: URL Shortener at Scale — Rút gọn link ở quy mô 100M request/ngày

**Mục tiêu học tập**
- Phân tích requirements (functional/non-functional) của một URL shortener và ước lượng capacity (QPS, storage, bandwidth) bằng số liệu tự tính, không cảm tính.
- So sánh 3 chiến lược sinh mã ngắn: auto-increment + Base62, hash (SHA-256) + cắt ngắn, pre-generated ID (Snowflake/HiLo) — biết trade-off từng loại và chọn đúng cho bài toán cụ thể.
- Thiết kế data model & database choice (SQL vs NoSQL vs KV) cho cả chiều ghi (create) và đọc (redirect) — tách read/write path.
- Vận dụng caching (Redis/LRU), rate limiting, và 301/302 redirect để tối ưu độ trễ, chi phí và tính đúng đắn của analytics.
- Mở rộng theo chiều ngang: sharding key, hash-based vs range-based sharding, đối phó hot-key & sequence hotspot.
- Nhận diện failure modes (collision, DB down, cache stampede, spam/abuse) và đề xuất mitigation có thể kiểm chứng được.

**Khái niệm chính**
- Capacity estimation: 100M request/ngày → ~1150 QPS trung bình, peak 3x → ~3500 QPS; storage 100M link × 500 bytes ≈ 50GB; bandwidth 100M × 100 bytes ≈ 10GB/ngày.
- ID generation strategies:
  - Auto-increment + Base62: đơn giản, sequential, nhưng hotspot và predictable.
  - Hash (SHA-256) + cắt ngắn: collision probability (birthday paradox), retry logic.
  - Pre-generated ID (Snowflake/HiLo): distributed, no collision, nhưng complexity cao.
- Data model: `short_code` (PK), `original_url`, `created_at`, `expires_at`, `owner_id`; index on `short_code`.
- Database choice: SQL (PostgreSQL/MySQL) cho ACID, NoSQL (DynamoDB/Cassandra) cho scale, KV (Redis) cho cache.
- Read path optimization: LRU cache (in-process) → Redis → DB replica; TTL 5 phút + jitter; 302 redirect (temporary) vs 301 (permanent) — analytics cần 302.
- Write path optimization: rate limit 10 create/giây/user (token bucket), validate URL format, check blacklist.
- Hot link mitigation: CDN edge cache → Redis → app LRU → DB replica; cache hit rate cần ≥ 97.5% cho 20K QPS hot link.
- Sharding: hash-based (uniform distribution) vs range-based (simple nhưng hotspot); shard key = `short_code` hash.

**Dự án thực hành**
- Lab 1 (Core — Java 17): "Xây URL Shortener với 3 chiến lược ID" — implement service rút gọn link in-memory với interface `IdStrategy` (Strategy pattern) + JUnit tests. Base62 encode/decode round-trip, collision retry cho hash strategy, rate limit 10 create/giây/user (token bucket viết tay).
- Lab 2 (Production-ish — TypeScript/Node.js): "Read path với cache nhiều tầng & 302 tracking" — triển khai server Express/Fastify có LRU cache (viết tay), 302 redirect, click event vào in-memory queue. Cache hit < 1ms trả về, miss query DB rồi populate, TTL 5 phút + jitter, endpoint `/metrics` trả `cacheHitRate`, `p99`.
- Lab 3 (Gần production — System design + code): "Đối phó hot link & phân phối ID" — một short link viral chạm 20K QPS trong 60 giây, DB chỉ phục vụ 500 QPS. Thiết kế & code demo giải pháp: ước lượng hit rate cần ≥ 97.5%, HiLo allocator (Java), multi-tier cache (CDN → Redis → LRU → DB).

**Tiêu chí đánh giá**
- Lab 1: 3 ID strategy chạy đúng, 0 collision trong 1M test, Base62 round-trip pass.
- Lab 2: Cache hit rate ≥ 90% ở steady state, p99 latency < 10ms, 302 redirect trả về đúng header.
- Lab 3: Hot link 20K QPS, DB load < 500 QPS (cache absorb 97.5%), 0 failed request trong 60s test.

---

# Stage 7 — Principal: Architecture & Leadership

## Bài 43: Software Architecture Patterns — Modular Monolith → Microservices

**Mục tiêu học tập**
- Đánh giá modular monolith vs microservices theo cost of change, team topology.
- Thiết kế module boundaries trong monolith để tách sau này dễ dàng.
- Áp dụng đúng pattern: strangler fig, anticorruption layer.

**Khái niệm chính**
- Monolith vs modular monolith vs microservices: decision matrix.
- Module: public API nội bộ, enforced dependency rules (ArchUnit/JDepend).
- Strangler fig migration; branch by abstraction.
- Team topology liên quan (Conway's law — đại cương).
- Cost: distributed system tax vs deployment independence.

**Dự án thực hành**
- "Architecture decision": viết ADR so sánh 3 phương án cho Mini-Platform phase 2 (giữ monolith có module / tách 2 service / tách 6 service) với tiêu chí đo được (deploy frequency, coupling, team size); defend trước peer.

**Tiêu chí đánh giá**
- ADR có tiêu chí định lượng, không phải cảm tính.
- Module dependency test tự động (chặn module A import internals B).
- Đề xuất migration plan có checkpoint rollback.

## Bài 44: Event-Driven Architecture và CQRS/Event Sourcing

**Mục tiêu học tập**
- Thiết kế event schema versioning và boundary ownership.
- Áp dụng CQRS/ES đúng chỗ — và biết khi nào là over-engineering.
- Xử lý eventual consistency trong UX.

**Khái niệm chính**
- Event-driven: notification vs event-carried state transfer.
- Schema evolution; upcaster (đại cương).
- CQRS: separate read/write model; sync vs async projection.
- Event sourcing: aggregate, snapshot, replay; audit benefits; complexity cost.
- Dual-write ban; outbox (liên kết).

**Dự án thực hành**
- "Event-sourced Orders": implement order aggregate với event store (Postgres table), projections cho read model, rebuild projection từ scratch; so sánh code complexity với CRUD version và viết recommendation.

**Tiêu chí đánh giá**
- Projection rebuild cho kết quả giống hệt (test deterministic).
- Event schema có versioning + migration path.
- Recommendation nêu được ≥2 trường hợp KHÔNG nên dùng ES.

## Bài 45: Data Architecture — Warehouse, Data Lake, Lakehouse

> **⚠️ Ghi chú reference lệch (L45):** syllabus hứa nội dung "Data Architecture", nhưng **file thật** `lessons/stage-06/lesson_45.md` / `.html` lại là **"Cross-Team Collaboration and Influence"** (Module: Leadership, Stage 6). Nội dung Data được bù đắp ở **Bài 62 (Data Engineering Fundamentals)** — dùng Bài 62 làm bài thay thế khi cần học Data Architecture/Engineering; file Leadership thật vẫn giữ ở `lessons/stage-06/lesson_45.*`.

**Mục tiêu học tập**
- Phân biệt OLTP/OLAP, warehouse vs lake vs lakehouse; chọn theo use case.
- Thiết kế pipeline ETL/ELT, star schema cho analytics.
- Quản lý data governance: quality, lineage, PII.

**Khái niệm chính**
- OLTP vs OLAP; ELT vs ETL; CDC từ DB (liên kết Bài 19).
- Star/snowflake schema; slowly changing dimension.
- Data lake: raw zone, bronze/silver/gold (medallion — đại cương).
- Lakehouse: table format (Iceberg/Delta — nhận diện).
- Data quality: freshness, completeness, anomaly checks; lineage.

**Dự án thực hành**
- "Analytics for Mini-Platform": CDC orders → warehouse star schema → 3 dashboard (revenue, funnel, retention); thêm data quality job cảnh báo khi freshness > 30 phút; viết data contract với producer team.

**Tiêu chí đánh giá**
- Dashboard khớp số với OLTP qua reconciliation query.
- Data quality job bắt được 1 injected bad batch.
- Data contract có schema + SLA freshness được enforce bằng test.

## Bài 46: API Governance và Platform Engineering

**Mục tiêu học tập**
- Thiết kế API standards + lint pipeline cho tổ chức nhiều team.
- Xây golden path: developer platform self-service (internal developer platform).
- Đo lường hiệu quả platform qua DORA-like metrics.

**Khái niệm chính**
- API style guide; linting (Spectral/OpenAPI); breaking-change check.
- Developer experience: template repo, SDK codegen, sandbox.
- Platform engineering vs DevOps; golden path vs paved road.
- Self-service provisioning; guardrails thay vì gatekeepers.
- Metrics: lead time, deployment frequency, change fail rate.

**Dự án thực hành**
- "Golden Path Starter": template repo có sẵn CI, observability, security scan, OpenAPI lint; scaffold 1 service mới trong < 30 phút từ template; viết RFC platform adoption + metric baseline.

**Tiêu chí đánh giá**
- Service mới có pipeline + dashboards + alerts mà 0 config thủ công.
- Breaking API change bị CI chặn (demo).
- Adoption plan có metric đo được sau 30/60/90 ngày.

## Bài 47: Technical Debt Management và Migration Strategies

**Mục tiêu học tập**
- Phân loại tech debt (reckless vs prudent) và quantify bằng data.
- Lập kế hoạch migration không đóng băng feature delivery.
- Đàm phán debt repayment với product/stakeholder.

**Khái niệm chính**
- Debt types: deliberate/accidental; hotspot analysis (code churn × complexity).
- Strangler fig, parallel run, expand-contract, feature flags.
- Migration SLIs: % migrated, dual-write window, rollback readiness.
- Refactoring economics: cost of delay.
- Definition of Done includes debt paydown.

**Dự án thực hành**
- "Debt burn-down": audit Mini-Platform (hotspot map, 5 debts được xếp hạng), chọn 1 migration (vd: library X → Y), viết plan 6 tuần với feature flags + parallel run + metric; simulate week-by-week status.

**Tiêu chí đánh giá**
- Debt backlog có giá trị ước lượng (giờ × impact).
- Migration plan có rollback trigger cụ thể (metric threshold).
- Communicate plan cho "stakeholder" (peer roleplay) và được approve với trade-off rõ.

## Bài 48: Design Docs, RFCs và Architectural Decision Records

**Mục tiêu học tập**
- Viết design doc 1 trang (context, goals, non-goals, options, decision).
- Sử dụng ADR để lưu quyết định kiến trúc có tính thời điểm.
- Dẫn dắt review hiệu quả: pre-read, feedback loop, decision log.

**Khái niệm chính**
- One-pager vs full RFC; non-goals section; success metrics.
- ADR lifecycle: proposed → accepted → superseded.
- Review mechanics: async comments, design review meeting agenda.
- Decision matrix & trade-off tables; risk register.
- Documentation as code; link from code (liên kết Stage 7 overall).

**Dự án thực hành**
- "Design doc drill": viết 1 design doc + 3 ADR cho scenario được giao (vd: multi-region replication cho Mini-Platform), tổ chức review với 2 peer, ghi lại feedback và revision; nộp kèm checklist chất lượng.

**Tiêu chí đánh giá**
- One-pager đọc hiểu trong 5 phút (peer test).
- Mỗi ADR có context/decision/consequences, ít nhất 1 ADR superseded đúng cách.
- Review loop: ≥3 feedback item addressed có ghi lại lý do.

## Bài 49: Engineering Leadership — Mentoring, Hiring, Roadmaps

**Mục tiêu học tập**
- Thiết kế 1-1, growth plan cho mentee; influence không có thẩm quyền.
- Xây cấu trúc phỏng vấn và rubric đánh giá giảm bias.
- Liên kết roadmap kỹ thuật với mục tiêu kinh doanh.

**Khái niệm chính**
- Mentoring models; feedback framework (SBI); growth conversation.
- Hiring: structured interview, work sample, rubric, debrief.
- Influence without authority; stakeholder mapping.
- Roadmap: outcome-based vs output-based; capacity vs commitment.
- DORA/SPACE metrics cho team health (đại cương).

**Dự án thực hành**
- "Leadership pack": (1) 30-60-90 growth plan cho 1 mentee giả định; (2) design 1 vòng phỏng vấn Senior với rubric + 2 câu behavioral + 1 work sample; (3) tech roadmap 2 quý gắn với 1 business OKR, kèm risk register.

**Tiêu chí đánh giá**
- Rubric phỏng vấn có behavioral anchors cho từng level (không "tùy cảm tính").
- Growth plan có milestone đo được và checkpoint review.
- Roadmap nêu được "nếu làm X thì OKR nào tăng bao nhiêu" (kèm assumption).

## Bài 50: Principal Capstone — End-to-End System Design Review

**Mục tiêu học tập**
- Tổng hợp toàn bộ 50 bài vào 1 thiết kế hệ thống end-to-end.
- Defense thiết kế trước panel: trade-off, risk, phasing, con người.
- Đọc phản biện của senior/principal khác và cải thiện thiết kế.

**Khái niệm chính**
- End-to-end flow: client → edge → services → data → analytics → ops.
- Trade-off inventory: consistency, latency, cost, team, compliance.
- Phased delivery: MVP → scale → global.
- Risk register + mitigation; rollback strategy per phase.
- Non-functional requirements: availability SLO, security baseline, cost budget.

**Dự án thực hành**
- **Capstone:** thiết kế & demo "Mini-Platform 2.0" (multi-region, event-driven, có analytics pipeline) dưới dạng: design doc + ADR set + working prototype (code hoặc architecture demo environment) + 30 phút defense trước panel (2 kỹ sư chấm theo rubric Principal) + bản kế hoạch phased delivery 6 tháng.

**Tiêu chí đánh giá (rubric panel)**
- **Architecture (30%):** lựa chọn có trade-off rõ, SLO/SLI định lượng, capacity plan.
- **Execution (25%):** prototype chạy được, demo end-to-end có observability.
- **Risk & ops (20%):** incident plan, rollback, cost estimate ±30%.
- **Communication (15%):** 1-pager dễ hiểu, trả lời phản biện không phòng thủ.
- **People & process (10%):** phased plan考虑 team topology, hiring/mentorship cần thiết.

---

---

# Stage 8 — Infrastructure & DevOps (Bổ sung)

## Bài 51: Docker Fundamentals — Images, Containers, Networking, Volumes, Multi-stage Build

**Mục tiêu học tập**
- Giải thích được mô hình Image → Container (copy-on-write, union filesystem, layers) và chỉ ra tại sao container nhẹ hơn VM (~MB vs ~GB, start ~ms vs ~s).
- Viết được Dockerfile multi-stage cho app Node.js/Java 17 có image cuối < 150MB (Alpine/distroless) thay vì > 1GB (chạy source trong image dev).
- Chạy được mạng bridge, tra DNS theo container name, kết nối 2 container với nhau — giải thích được packet đi đâu.
- Phân biệt bind mount vs named volume, chọn đúng loại cho: code hot-reload, DB data persistent, config secrets.
- Debug được 5 lỗi Docker kinh điển (cache invalidation, port conflict, orphan container, volume permission, image bloat).
- Diễn giải được trade-off security (root user, `:latest` tag, secrets trong image) và đề xuất hardening cho production.

**Khái niệm chính**
- Image layers: union filesystem (OverlayFS), copy-on-write, layer cache, `.dockerignore`.
- Multi-stage build: build stage (dev dependencies) → runtime stage (minimal runtime), distroless/Alpine base.
- Container networking: bridge network, DNS resolution by container name, port mapping (`-p host:container`), network isolation.
- Volumes: named volume (managed by Docker, persistent) vs bind mount (host path, dev convenience); volume driver, backup strategy.
- Security best practices: USER non-root, no `:latest` tag, secrets via Docker secrets/env (not in image), read-only filesystem, resource limits (memory/CPU).
- Docker Compose: multi-container app, service dependency (`depends_on`), healthcheck, environment variables.

**Dự án thực hành**
- Lab 1: Multi-stage Build cho Node.js API (45 phút) — viết Dockerfile multi-stage, build, chạy, verify image size < 150MB.
- Lab 2: Networking & Volume cho Stack App + Postgres (40 phút) — tạo user-defined network + named volume, 2 container giao tiếp theo tên, restart container data còn.
- Lab 3 (Bonus): Debug & Hardening (30 phút) — sửa 1 Dockerfile "dở" thành production-ready (thêm USER non-root, multi-stage, resource limits, healthcheck).

**Tiêu chí đánh giá**
- Image size < 150MB, build time < 2 phút (cache hit).
- 2 container giao tiếp được qua DNS name, data persistent qua container restart.
- Dockerfile production-ready: non-root user, no secrets in image, resource limits set.

## Bài 52: Kubernetes Core — Deployment, Service, Ingress, HPA, Probes, RBAC

**Mục tiêu học tập**
- Giải thích được Kubernetes giải quyết vấn đề gì mà Docker Compose không giải quyết được: orchestration trên nhiều node, self-healing, scaling, rolling update — kèm kịch bản cụ thể chứng minh.
- Viết được YAML hợp lệ cho 6 đối tượng cốt lõi: Deployment, Service (ClusterIP / NodePort / LoadBalancer), Ingress, HPA, Probe (liveness / readiness / startup), RBAC (ServiceAccount / Role / RoleBinding).
- Giải thích được control loop reconciliation: desired state (`spec`) vs actual state (`status`), và chỉ ra controller tương ứng cho từng object (Deployment controller, ReplicaSet, scheduler, kube-proxy, HPA controller, ingress controller, authorizer).
- Chẩn đoán được Pod ở trạng thái Pending / CrashLoopBackOff / ImagePullBackOff bằng `kubectl describe`, `kubectl get events`, `kubectl logs --previous`.
- Nhận diện các bẫy production: thiếu resource limits, probe sai (liveness check dependency ngoài), HPA không scale vì metrics-server thiếu, RBAC quá rộng dẫn tới privilege escalation.

**Khái niệm chính**
- Core objects: Pod (smallest deployable unit), ReplicaSet (maintain pod count), Deployment (rolling update/rollback), Service (stable endpoint), Ingress (HTTP routing), HPA (autoscaling).
- Control loop: desired state (spec) → controller → actual state (status); reconciliation loop, eventual consistency.
- Probes: liveness (restart if fail), readiness (remove from service if fail), startup (slow start app); probe configuration (httpGet, tcpSocket, exec).
- Resource management: requests (scheduling guarantee) vs limits (hard cap), QoS classes (Guaranteed, Burstable, BestEffort), OOM kill.
- Service discovery: ClusterIP (internal), NodePort (external via node IP), LoadBalancer (cloud LB); DNS resolution (`service-name.namespace.svc.cluster.local`).
- RBAC: ServiceAccount (identity), Role (permissions in namespace), ClusterRole (cluster-wide), RoleBinding/ClusterRoleBinding; least privilege principle.

**Dự án thực hành**
- Lab 1: Deploy ứng dụng web hoàn chỉnh với self-healing (45 phút) — từ minikube, deploy Deployment + Service + probes; giết pod và chứng minh self-healing; rolling update zero-downtime.
- Lab 2: Ingress + Service networking với DNS nội bộ (30 phút) — truy cập qua hostname, chứng minh service discovery bằng DNS và namespace scoping.
- Lab 3: HPA tự động scale + RBAC least privilege (45 phút) — chứng minh autoscaling theo CPU và kiểm chứng RBAC bằng `kubectl auth can-i`.

**Tiêu chí đánh giá**
- Pod bị kill tự restart < 30s, rolling update 0 failed request.
- Ingress route đúng host, DNS resolution hoạt động cross-namespace.
- HPA scale từ 3 → 10 replicas khi CPU > 50%, RBAC deny test pass (user không có permission không thể access secret).

## Bài 53: CI/CD Pipelines and GitOps — Quality Gates, ArgoCD, Flux

**Mục tiêu học tập**
- Phân biệt push-based CI/CD (Jenkins/GitHub Actions deploy) vs pull-based GitOps (controller trong cluster đọc Git).
- Giải thích "quality gate" là gì: unit test, coverage threshold, SAST, container scan, SBOM, image signing — gate nào chặn PR, gate nào chặn release.
- Viết pipeline GitHub Actions đầy đủ: lint → test → build → scan → sign → push, chạy lại được locally (act) và cho kết quả mong đợi.
- Triển khai ArgoCD Application và Flux Kustomization/GitRepository, giải thích vòng lặp reconciliation.
- Nhận diện & xử lý drift, sync failure, split-brain (kubectl apply cạnh tranh với GitOps).
- Đánh giá trade-off ArgoCD vs Flux, GitHub Actions vs GitLab CI, monorepo vs polyrepo.

**Khái niệm chính**
- CI/CD pipeline stages: lint, test, build, scan (SAST, container), sign (cosign), push (registry), deploy.
- Quality gates: coverage threshold (≥80%), SAST (no critical vulnerability), container scan (no HIGH/CRITICAL CVE), SBOM generation, image signing.
- GitOps principles: declarative (YAML), versioned (Git), pulled automatically (controller), continuous reconciliation.
- ArgoCD: Application CRD, sync policy (auto/manual), self-heal, prune, health check; UI dashboard.
- Flux: GitRepository, Kustomization, image automation; health checks, dependency ordering.
- Drift detection: manual `kubectl edit` vs Git state; GitOps controller revert manual change.
- Image automation: tag pattern (semver), policy (alphabetical, numeric), auto-commit bump digest.
- Secret management in GitOps: SOPS + age, Sealed Secrets, external-secrets operator.

**Dự án thực hành**
- Lab 1: Pipeline quality gates với GitHub Actions — viết `ci.yml` gồm lint → unit test + coverage gate ≥80% → docker build → Trivy scan block HIGH/CRITICAL → cosign ký → output SBOM; thêm secret scanning (gitleaks); cấu hình branch protection bắt job xanh.
- Lab 2: ArgoCD GitOps với drift detection & rollback — kind cluster + ArgoCD install; tạo Application cho app `payment-api` (Deployment 2 replicas + Service + ConfigMap) theo path `clusters/staging/`; bật auto-sync + selfHeal + prune; tạo thay đổi trên Git (bump image digest) và thay đổi trực tiếp trên cluster.
- Lab 3: Flux + image automation + SOPS (nâng cao) — Flux bootstrap repo; 1 Kustomization cho staging có healthChecks; bật image automation để tag `app:v1.x.y` mới tự tạo commit bump digest; mã hoá 1 Secret bằng SOPS+age trong Git.

**Tiêu chí đánh giá**
- Lab 1: PR với coverage 62% bị chặn merge, image chứa CVE HIGH bị Trivy block exit 1, SBOM sinh đúng format.
- Lab 2: Sau khi `kubectl edit` replicas=5, trong ≤60s cluster quay về 2 theo Git; commit đổi image → App Synced với revision mới.
- Lab 3: Push tag mới → ≤3 phút có commit tự động trong Git, secret encrypted trong Git nhưng `kubectl get secret` giải mã đúng.

## Bài 54: Terraform Infrastructure as Code — State, Modules, Drift & Workspaces

**Mục tiêu học tập**
- Giải thích được state trong Terraform là gì, tại sao nó là "nguồn sự thật" (source of truth) và cấu trúc bên trong (`resources`, `outputs`, `serial`, `lineage`).
- Viết được module tái sử dụng với input/output/versioning, hiểu semantic versioning của module registry.
- Phát hiện và xử lý configuration drift bằng `terraform plan/refresh/import`, phân biệt config drift vs state drift.
- Vận hành workspaces cho nhiều môi trường (dev/staging/prod) và biết khi nào nên tách repo/state thay vì dùng workspace.
- Thiết kế backend an toàn (S3 + DynamoDB locking, versioning, encryption) và quy trình `state mv/rm` đúng cách.
- Trả lời được câu hỏi Staff-level: "Khi nào module hóa là over-engineering?"

**Khái niệm chính**
- Terraform state: JSON file mapping resource → cloud resource ID; remote backend (S3, GCS, Terraform Cloud), state locking (DynamoDB), state versioning.
- Modules: reusable infrastructure unit, input variables, output values, module source (local, Git, registry), semantic versioning.
- Configuration drift: manual change outside Terraform → `terraform plan` shows diff; resolution: `terraform refresh` + `terraform apply` or `terraform import`.
- State drift: state file không match reality (manual delete, cloud provider change); resolution: `terraform refresh`, `terraform import`, or `terraform state rm`.
- Workspaces: multiple state files in same config, environment separation; limitation: same code, different state; alternative: directory-per-env, repo-per-env.
- Backend configuration: S3 + DynamoDB locking, encryption at rest (KMS), access control (IAM policy), state file size limit (soft limit 50MB).
- State manipulation: `terraform state mv` (rename), `terraform state rm` (remove from state, not cloud), `terraform state list/show` (inspect).

**Dự án thực hành**
- Lab 54.1: "Phòng thí nghiệm Drift" (30–45 phút) — mô phỏng và chẩn đoán cả 2 loại drift (config drift: manual change trong cloud console; state drift: manual delete resource).
- Lab 54.2: "Module hóa + Workspaces 3 môi trường" (45–60 phút) — xây module `app_config` tái sử dụng và chạy dev/prod bằng workspace.
- Lab 54.3 (tùy chọn, stretch): "Backend S3 với LocalStack/MinIO" — mô phỏng backend S3 + DynamoDB lock locally.

**Tiêu chí đánh giá**
- Lab 1: Phát hiện drift qua `terraform plan`, resolution đúng (refresh + apply hoặc import).
- Lab 2: Module tái sử dụng qua 3 môi trường, workspace switch không mất state.
- Lab 3: Backend S3 hoạt động, state locking prevent concurrent apply.

## Bài 55: Secrets Management — Vault, Secret Manager, Rotation & Audit Trail

**Mục tiêu học tập**
- Phân biệt secret vs config vs credential vs token, nêu được 4 tính chất của secret tốt (không nằm trong code/git, không sống vĩnh viễn, được audit, có chủ sở hữu rotation).
- Vận hành HashiCorp Vault: mount KV v2, policy ACL, AppRole auth, lease/TTL, audit device file — giải thích được seal/unseal và vì sao Vault "zero-trust by default".
- So sánh AWS Secrets Manager vs SSM Parameter Store vs GCP Secret Manager vs Vault self-managed: pricing model, rotation support, cross-account, blast radius.
- Thiết kế zero-downtime rotation: dual-credential window (tạo B → switch consumers → revoke A), rotation schedule vs lease-based dynamic credentials, anti-pattern "cache vĩnh viễn".
- Đọc hiểu audit trail: Vault audit request/response entries (HMAC), AWS CloudTrail/GCP Audit Logs, correlation với app log, tamper-evident; phân biệt "log để gỡ rối" vs "audit để chứng minh".
- Trả lời được câu hỏi Staff-level: "Khi nào tự host Vault là over-engineering, và secret rotation nên là SLO hay nhiệm vụ hàng quý?"

**Khái niệm chính**
- Secret types: API key, database password, TLS certificate, OAuth client secret; secret vs config (config = non-sensitive, secret = sensitive).
- HashiCorp Vault: KV v2 (versioned secret), policy ACL (path-based permission), AppRole auth (machine identity), lease/TTL (automatic expiration), audit device (tamper-evident log).
- Vault seal/unseal: master key split (Shamir's Secret Sharing), auto-unseal (AWS KMS, GCP CKMS), seal status.
- Cloud secret managers: AWS Secrets Manager (automatic rotation, cross-account), SSM Parameter Store (hierarchical, free tier), GCP Secret Manager (IAM integration), Azure Key Vault (HSM-backed).
- Rotation strategies: manual rotation (schedule, runbook), automatic rotation (Lambda/cloud function), dual-credential window (zero-downtime), dynamic credentials (Vault database secret engine).
- Audit trail: Vault audit device (request/response, HMAC), CloudTrail/Stackdriver Logs (API call), correlation with app log (trace ID), tamper-evident (hash chain).
- Secret injection: environment variable (simple, but visible in `ps`), sidecar proxy (Vault Agent, AWS Secrets Manager CSI driver), application SDK (fetch on startup, refresh on TTL).

**Dự án thực hành**
- Lab 55.1: "Vault trong 45 phút" (30–45 phút) — chạy Vault local, cấp quyền đúng, chứng minh audit hoạt động. Mount KV v2, tạo policy, enable AppRole, write secret, read secret, enable audit device.
- Lab 55.2: "Rotation không downtime" với dual-credential (45–60 phút) — mô phỏng N consumers đang đọc secret, rotate credential mà 0 request lỗi. Tạo secret B → switch consumers → revoke A.
- Lab 55.3 (tùy chọn, stretch): Java/Spring Boot đọc secret fail-closed với LocalStack — mô phỏng AWS Secrets Manager locally, app fetch secret on startup, refresh on TTL, fail-closed khi secret unavailable.

**Tiêu chí đánh giá**
- Lab 1: Vault hoạt động, policy deny test pass, audit log có request/response.
- Lab 2: Rotation 0 failed request trong 60s window, consumers switch sang credential mới.
- Lab 3: App fetch secret thành công, refresh trước TTL expire, fail-closed khi secret deleted.

## Bài 56: Stream Processing — Kafka Streams KStream/KTable, Windowing & Flink

**Mục tiêu học tập**
- Phân biệt batch vs stream processing; KStream (append-only event log) vs KTable (changelog/state) — khi nào dùng cái nào.
- Viết một Kafka Streams topology hoàn chỉnh: source → filter/map → groupByKey → windowed aggregate → toStream/toTable, chạy được locally bằng `TopologyTestDriver` hoặc Docker Compose.
- Giải thích 4 loại window (tumbling, hopping, sliding, session) bằng diagram và lựa chọn đúng window cho một use-case (DAU, fraud detection, click-path).
- Phân biệt event time vs processing time, watermark, late data — và chính sách xử lý late event (drop / allow-lateness / side output).
- Hiểu exactly-once trong Kafka Streams (`processing.guarantee=exactly_once_v2`) và Flink (checkpointing + two-phase commit) — tại sao idempotent sink vẫn cần.
- Đánh giá trade-off Kafka Streams vs Flink vs ksqlDB vs Spark Structured Streaming (bảng bắt buộc ở PART 9).
- Triển khai được Flink DataStream job cơ bản: source (Kafka) → transform → windowed agg → sink, với Exactly-once checkpoint lên filesystem/S3.

**Khái niệm chính**
- Stream processing primitives: KStream (append-only event log, each record = new event), KTable (changelog, each record = update to key), GlobalKTable (replicated dimension table).
- Topology: source → filter/map → groupByKey → windowed aggregate → toStream/toTable → sink; state store (in-memory, RocksDB), interactive queries.
- Windowing: tumbling (fixed-size, non-overlapping), hopping (fixed-size, overlapping), sliding (event-time based, variable size), session (activity-based, gap timeout).
- Time semantics: event time (when event occurred), processing time (when processed), ingestion time (when entered Kafka); watermark (track late data).
- Late data handling: drop (default), allow-lateness (emit update), side output (separate stream for late events).
- Exactly-once semantics: Kafka Streams (`processing.guarantee=exactly_once_v2`, transactional producer), Flink (checkpointing + two-phase commit sink); idempotent sink still needed (crash recovery).
- Flink DataStream API: source (Kafka, filesystem) → transform (map, filter, keyBy) → windowed agg (timeWindow, countWindow) → sink (Kafka, filesystem, JDBC); checkpointing (periodic, incremental), savepoint (manual, for upgrade).

**Dự án thực hành**
- Lab 56.1: "Realtime Revenue Dashboard với Kafka Streams" (45–60 phút) — xây topology KStream → windowed aggregate → KTable output, chứng minh đúng trên cả event trùng lặp và event trễ.
- Lab 56.2: "Flink Job với Exactly-once + Late Data Handling" (45–60 phút) — deploy Flink DataStream job, bật checkpointing, chứng minh crash recovery không double-count.
- Lab 56.3 (tùy chọn, bonus): "KStream-KTable Join cho Enrichment" (30–45 phút) — join payment stream với merchant dimension table.

**Tiêu chí đánh giá**
- Lab 1: Windowed aggregate đúng (tumbling 1 phút), duplicate event không double-count, late event xử lý đúng policy.
- Lab 2: Flink job crash recovery không double-count (exactly-once), checkpoint restore thành công.
- Lab 3: KStream-KTable join enrich đúng, GlobalKTable dùng cho dimension < 100MB, throughput > 10K events/s.

## Bài 57: SRE & Incident Management — SLI/SLO, Error Budget, P0–P3, Blameless Postmortem

**Mục tiêu học tập**
- Phân biệt chính xác SLI (measurement) / SLO (target) / SLA (contract) — biết cái nào đo, cái nào hứa, cái nào kiện.
- Thiết kế SLI đúng user experience, không phải vanity metric (request rate ≠ success-from-user-view).
- Tính error budget rolling 30 ngày, hiểu burn rate, biết khi nào freeze feature / shift to reliability.
- Phân loại incident P0–P3, thiết lập escalation policy, chạy Incident Command Structure (ICS: IC / Scribe / Comms / Subject-matter-expert).
- Viết blameless postmortem: tập trung system failure, không human blame; action item SMART (owner + deadline).
- Cấu hình Prometheus recording rules + multi-window burn-rate alerts (Google SRE book approach).
- Trade-off reliability vs feature velocity; dùng error budget làm ngôn ngữ chung với product.

**Khái niệm chính**
- SLI/SLO/SLA: SLI = metric đo (availability, latency, error rate), SLO = target (99.9% availability/30 ngày), SLA = contract với customer (penalty nếu vi phạm).
- Error budget: 1 - SLO (99.9% → 0.1% = 43.2 phút/30 ngày); burn rate = speed of consuming budget (14.4x → hết budget trong 1 ngày).
- Multi-window burn-rate alert: 1h window (fast burn, page), 6h window (sustained burn, ticket), 3d window (slow burn, review); avoid alert fatigue.
- Incident severity: P0 (critical, all hands, customer-facing down), P1 (high, major feature broken), P2 (medium, minor feature degraded), P3 (low, internal tool issue).
- Incident Command Structure: IC (Incident Commander, quyết định, không code), Scribe (timeline realtime), Comms (status update), SME (Subject-matter-expert, debug).
- Blameless postmortem: timeline (detect → triage → mitigate → resolve), root cause analysis (5 whys), action items (SMART: Specific, Measurable, Achievable, Relevant, Time-bound), owner + deadline.
- Toil reduction: automate repetitive manual work, estimate toil % (target < 50%), engineering time vs operational time.

**Dự án thực hành**
- Lab 57.1: "Error Budget Calculator + Burn Alert" (45–60 phút) — tự tay tính budget, cấu hình alert, chứng minh alert fire đúng lúc. Chọn service, viết 3 SLI definition, tính error budget, deploy recording rules vào Prometheus.
- Lab 57.2: "Fire Drill: P1 Incident + Blameless Postmortem" (60–90 phút, nhóm 3–4 người) — mô phỏng incident end-to-end với vai IC/Scribe/Comms/SME, viết postmortem. Setup service demo, seed script tạo sự cố (DB connection pool exhaustion), roles assignment, timeline documentation, action items.

**Tiêu chí đánh giá**
- Lab 1: Error budget tính đúng (43.2 phút cho SLO 99.9%/30 ngày), burn rate alert fire đúng threshold.
- Lab 2: Postmortem có timeline ≥ 8 events, 3 action items SMART (owner + deadline), 0 human blame.
- Lab 3: ICS hoạt động đúng vai trò, communication update 2 lần (15m + resolve), MTTD/MTTR đo được.

## Bài 58: OS/Linux Fundamentals — Process Management, Memory, File Systems, Networking

**Mục tiêu học tập**
- Giải thích được process lifecycle (fork/exec/wait/exit), process states (R/S/D/Z/T), và signal handling (SIGTERM vs SIGKILL, SIGCHLD).
- Hiểu memory management: virtual memory, paging, page fault, swap, OOM killer — và cách Linux quyết định kill process nào.
- Phân biệt file types (regular, directory, symlink, hardlink, socket, pipe) và file descriptors (stdin/stdout/stderr, dup2, redirect).
- Hiểu networking stack: socket API (TCP/UDP), bind/listen/accept/connect, epoll/select/poll cho I/O multiplexing.
- Đọc được /proc filesystem để debug process (status, fd, maps, net/tcp).
- Viết được bash script với proper error handling (set -euo pipefail, trap, exit codes).

**Khái niệm chính**
- Process: PID, PPID, UID/GID, nice value, cgroups, namespaces (container foundation).
- Memory: virtual address space, page table, TLB, page fault (minor vs major), swap, OOM score.
- File system: inode, dentry, VFS, ext4/xfs/btrfs trade-offs, mount namespaces.
- Networking: socket API, TCP state machine (TIME_WAIT, CLOSE_WAIT), epoll edge-triggered vs level-triggered.
- Signals: synchronous (SIGSEGV, SIGFPE) vs asynchronous (SIGINT, SIGTERM), signal handler reentrancy.
- Shell scripting: variable expansion, command substitution, here-doc, process substitution, subshell vs function.

**Dự án thực hành**
- Lab 58.1: "Process Debugger" (30–45 phút) — viết bash script liệt kê top 10 CPU-consuming processes, kill zombie processes, và monitor file descriptor usage cho một PID cụ thể.
- Lab 58.2: "Memory Analyzer" (45–60 phút) — dùng /proc/[pid]/maps và pmap để phân tích memory layout của một process, xác định heap/stack/shared library regions, và simulate OOM bằng cgroup memory limit.
- Lab 58.3: "Network Socket Inspector" (30–45 phút) — viết Python script dùng socket API tạo TCP server/client, dùng ss/netstat để inspect connection states, và debug TIME_WAIT accumulation.

**Tiêu chí đánh giá**
- Lab 1: Script kill đúng zombie processes (không kill orphan), FD monitoring chính xác.
- Lab 2: Memory layout giải thích đúng (heap grows up, stack grows down), OOM kill đúng process (highest OOM score).
- Lab 3: TCP handshake/teardown đúng states, TIME_WAIT giải thích được tại sao tích tụ.

## Bài 59: gRPC & Protocol Buffers — High-Performance RPC cho Microservices

**Mục tiêu học tập**
- So sánh gRPC vs REST: performance (binary protocol, HTTP/2 multiplexing), contract-first (Proto), code generation, streaming capabilities.
- Viết được .proto file: message, service, rpc (unary, server-stream, client-stream, bidirectional-stream).
- Hiểu Protocol Buffers serialization: field numbers, wire format, backward/forward compatibility rules.
- Implement gRPC server/client với interceptors (logging, auth, retry), deadline/timeout, cancellation propagation.
- Thiết kế API versioning strategy cho gRPC (package versioning, message evolution).
- Debug được gRPC errors (UNAVAILABLE, DEADLINE_EXCEEDED, RESOURCE_EXHAUSTED) và hiểu status codes.

**Khái niệm chính**
- gRPC: HTTP/2 (multiplexing, header compression, server push), Protocol Buffers (binary serialization), code generation (stub/skeleton).
- RPC types: unary (request-response), server streaming (server sends stream), client streaming (client sends stream), bidirectional streaming (both send streams).
- Protocol Buffers: field numbers (immutable), optional/required/repeated, oneof, map, nested messages, enums.
- Compatibility: adding fields (safe), removing fields (unsafe, reserve field number), changing types (unsafe), renaming (safe).
- Interceptors: client-side (metadata injection, retry), server-side (auth, logging, rate limiting), chain of interceptors.
- Deadline/timeout: context propagation, cancellation, resource cleanup, cascading timeout.
- Load balancing: client-side LB (pick_first, round_robin), service discovery (DNS, etcd), health checking.

**Dự án thực hành**
- Lab 59.1: "gRPC Service với 4 RPC Types" (60–90 phút) — viết .proto cho OrderService với unary (GetOrder), server-stream (ListOrders), client-stream (UploadOrders), bidirectional-stream (Chat); implement server/client, test với grpcurl.
- Lab 59.2: "Interceptors & Deadline Propagation" (45–60 phút) — thêm logging interceptor (request/response metadata), auth interceptor (JWT validation), deadline propagation (client sets 5s deadline, server propagates to DB call), cancellation handling.
- Lab 59.3: "Performance Benchmark: gRPC vs REST" (30–45 phút) — benchmark same API (GetOrder) với gRPC (protobuf) vs REST (JSON), đo latency p50/p95/p99, throughput (req/s), payload size; giải thích trade-off.

**Tiêu chí đánh giá**
- Lab 1: 4 RPC types chạy đúng, streaming không block, grpcurl test pass.
- Lab 2: Interceptors chain đúng thứ tự, deadline timeout trigger cancellation, auth reject invalid token.
- Lab 3: gRPC latency < REST (p95), payload size < 50% REST, throughput > 2x REST.

## Bài 60: TCP/TLS/DNS Internals — Handshake, Congestion Control, Certificate Chain, DNS Resolution

**Mục tiêu học tập**
- Giải thích TCP 3-way handshake (SYN/SYN-ACK/ACK), 4-way teardown (FIN/FIN-ACK), và tại sao TIME_WAIT tồn tại (2 MSL).
- Hiểu TCP congestion control: slow start, congestion avoidance, fast retransmit, fast recovery — và tại sao TCP fair (AIMD).
- Phân biệt TLS 1.2 vs 1.3: handshake rounds (2-RTT vs 1-RTT), forward secrecy (ECDHE), certificate chain validation, OCSP stapling.
- Hiểu DNS resolution: recursive vs iterative query, DNS cache (browser/OS/resolver), TTL, DNSSEC (DNS security extensions), DNS over HTTPS (DoH).
- Debug được network issues: packet loss (tcpdump/Wireshark), high latency (traceroute/mtr), DNS resolution failure (dig/nslookup).
- Thiết kế connection pooling strategy: keep-alive, max connections per host, idle timeout, retry strategy.

**Khái niệm chính**
- TCP: 3-way handshake (SYN, SYN-ACK, ACK), sequence number, acknowledgment number, window size, flow control (receiver window), congestion control (cwnd, ssthresh).
- TCP states: LISTEN, SYN_SENT, SYN_RECEIVED, ESTABLISHED, FIN_WAIT_1, FIN_WAIT_2, CLOSE_WAIT, TIME_WAIT, CLOSED.
- Congestion control: slow start (exponential growth), congestion avoidance (linear growth), fast retransmit (3 duplicate ACKs), fast recovery (halve cwnd).
- TLS 1.3: ClientHello (supported_versions, key_share), ServerHello (selected_version, key_share), EncryptedExtensions, Certificate, CertificateVerify, Finished; 0-RTT resumption.
- Certificate chain: root CA → intermediate CA → leaf certificate; certificate transparency (CT logs); certificate pinning (deprecated).
- DNS: A/AAAA (IPv4/IPv6), CNAME (alias), MX (mail), TXT (metadata), SRV (service discovery); recursive resolver (ISP DNS) vs authoritative server.
- DNS security: DNSSEC (DNSSEC validation chain), DoH (DNS over HTTPS, RFC 8484), DoT (DNS over TLS).

**Dự án thực hành**
- Lab 60.1: "TCP Handshake Analyzer" (30–45 phút) — dùng tcpdump capture TCP handshake/teardown, vẽ state diagram, giải thích TIME_WAIT (why 2 MSL = 4 minutes), và simulate packet loss (tc netem) để observe retransmission.
- Lab 60.2: "TLS Certificate Chain Validator" (45–60 phút) — dùng openssl s_client connect to google.com:443, inspect certificate chain, validate signature chain (root → intermediate → leaf), check certificate transparency (CT log), và simulate certificate expiry.
- Lab 60.3: "DNS Resolution Tracer" (30–45 phút) — dùng dig +trace để trace DNS resolution from root server to authoritative server, inspect TTL, cache hit/miss, và test DNS over HTTPS (DoH) với curl.

**Tiêu chí đánh giá**
- Lab 1: TCP states giải thích đúng, TIME_WAIT duration = 2 MSL, retransmission observe được.
- Lab 2: Certificate chain validate đúng, CT log check pass, certificate expiry detect được.
- Lab 3: DNS trace từ root → TLD → authoritative đúng, TTL respect được, DoH encrypt được.

## Bài 61: Advanced Testing Strategies — Property-Based, Chaos, Contract, Mutation Testing

**Mục tiêu học tập**
- Phân biệt testing levels: unit (function), integration (module + dependency), contract (API compatibility), E2E (user journey), và khi nào dùng level nào.
- Hiểu property-based testing (Hypothesis/QuickCheck): generate random inputs, assert invariants, shrink failing cases — và tại sao nó bổ sung example-based testing.
- Implement contract testing (Pact): consumer-driven contract, provider verification, contract versioning, pact broker.
- Hiểu mutation testing (PIT/Stryker): mutate code (change operator, delete statement), check if test catches mutation (kill mutant), mutation score = killed / total.
- Thiết kế chaos engineering experiment (Gremlin/Litmus): steady-state hypothesis, inject fault (kill pod, network delay), verify system recovers.
- Đo test quality: coverage (line/branch/path), mutation score, flaky test rate, test execution time.

**Khái niệm chính**
- Testing pyramid: unit (70%) → integration (20%) → E2E (10%); trophy anti-pattern (too much E2E).
- Property-based testing: generators (arbitrary inputs), properties (invariants: commutative, idempotent, inverse), shrinking (minimal failing case).
- Contract testing: consumer (client) defines expectation, provider (server) verifies implementation, pact file (JSON), pact broker (versioning, verification results).
- Mutation testing: mutants (code mutations: + → -, true → false, delete line), kill mutant (test fails), survive mutant (test passes, bad), mutation score (killed / total).
- Chaos engineering: steady-state hypothesis (normal behavior metric), fault injection (kill process, network partition, disk full), auto-recovery (circuit breaker, retry).
- Test quality metrics: code coverage (line/branch/path), mutation score (≥ 50% good), flaky test rate (< 1%), test execution time (< 10 min for CI).

**Dự án thực hành**
- Lab 61.1: "Property-Based Testing với Hypothesis" (45–60 phút) — viết property-based test cho function sort (invariant: sorted output, same elements), function merge (invariant: commutative, associative), và shrink failing case.
- Lab 61.2: "Contract Testing với Pact" (60–90 phút) — viết consumer test (OrderService client) generate pact file, write provider test (OrderService server) verify pact, setup pact broker (local), test contract versioning.
- Lab 61.3: "Mutation Testing với PIT" (30–45 phút) — run PIT trên project, analyze mutation report (killed/survived mutants), write test to kill survived mutant, target mutation score ≥ 60%.

**Tiêu chí đánh giá**
- Lab 1: Property-based test catch bug (off-by-one), shrink produce minimal failing case.
- Lab 2: Consumer test generate pact, provider test verify pact pass, contract versioning work.
- Lab 3: Mutation score ≥ 60%, survived mutant explain được (missing test case).

## Bài 62: Data Engineering Fundamentals — ETL/ELT, Data Pipeline, Data Quality, Data Governance

---

# Stage 5 Extension — Module Database Internals (PostgreSQL) (Bài 63–65)

> **Prerequisite chain:** **63 → 64 → 65** → 66 (InnoDB). Học theo thứ tự: storage layout → concurrency/MVCC → WAL & recovery. Sau khi hoàn thành PostgreSQL, chuyển sang InnoDB Internals (Bài 66–68) để so sánh cross-engine. File bài học: `lessons/stage-05/lesson_63.md` … `lesson_65.md`.

## Bài 63: PostgreSQL Storage Internals — Heap Pages, TOAST, Visibility Map, Vacuum/Autovacuum

**Mục tiêu học tập**
- Mô tả hierarchy PostgreSQL: database → relation → fork → heap page (8KB) → tuple; page là đơn vị I/O nhỏ nhất.
- Đọc 24-byte page header bằng Python parser (pd_lower, pd_upper, pd_special, pruned/xmin/xmax) từ file base/<dboid>/<relfilenode>.
- Giải thích TOAST (The Oversized-Attribute Storage Technique): khi nào tuple bị toast (>u0002~2KB), chunking strategy, và ảnh hưởng đến I/O pattern.
- Chạy simulator visibility map + dead tuple accumulation, chứng minh table bloat sau 100k UPDATE không có VACUUM.
- Phân tích autovacuum tuning: `autovacuum_vacuum_scale_factor`, `autovacuum_vacuum_cost_delay`, `autovacuum_work_mem` theo workload.
- Tuning `shared_buffers` (25% RAM), `effective_io_concurrency`, `huge_pages` theo workload.

**Khái niệm chính**
- Heap page: 8KB, line pointer array + tuple data, H.O.T. (Heap-Only Tuple) update khi index column không đổi.
- Page header: pd_lower, pd_upper, pd_special, pd_flags (HAS_DEAD_LINES, HAS_FREE_LINE_POINTERS).
- TOAST: chunk table (pg_toast.pg_toast_<oid>), compression (pglz/lz4), inline vs external storage.
- Visibility map: bit per page, all-visible (skip heap scan for index-only scan), all-frozen (skip vacuum for XID wraparound).
- Dead tuple: UPDATE tạo bản mới, bản cũ marked dead (xmax set); VACUUM reclaim space.
- Table bloat: dead tuple không reclaimed → page waste → sequential scan chậm.

**Dự án thực hành**
- Lab 63.1: Page Header Parser (Python, 45 phút) — đọc raw page từ PostgreSQL data directory, parse 24-byte header, hiển thị line pointers + tuple offsets.
- Lab 63.2: TOAST & Bloat Experiment (40 phút) — insert 10k rows với column > 2KB, đo pg_toast size; UPDATE 100k lần, đo table bloat trước/sau VACUUM FULL.
- Lab 63.3: Autovacuum Tuning & Monitoring (30 phút) — cấu hình autovacuum cho high-write table, đo vacuum frequency, tune cost_delay để không ảnh hưởng OLTP.

**Tiêu chí đánh giá**
- Giải thích được page 8KB là đơn vị I/O và tại sao read 1 row vẫn tốn 8KB I/O.
- Table bloat giảm ≥ 80% sau VACUUM FULL (số đo thật từ pg_class.relpages).
- Autovacuum chạy đúng frequency, không gây IO spike (pg_stat_io_counters).

## Bài 64: PostgreSQL Concurrency & MVCC — XID Wraparound, Snapshot Isolation, Lock Manager

**Mục tiêu học tập**
- Hiểu MVCC trong PostgreSQL: mỗi tuple có xmin/xmax, reader không block writer bằng cách đọc snapshot.
- Phân biệt 4 isolation level: Read Uncommitted (thực tế = Read Committed), Read Committed, Repeatable Read, Serializable (SSI).
- Giải thích XID wraparound: 2 tỷ transaction → XID counter overflow → database freeze; autovacuum freeze tuple để prevent.
- Nắm lock hierarchy: row lock (FOR UPDATE/SHARE), table lock (ACCESS SHARE, ROW EXCLUSIVE, ACCESS EXCLUSIVE), advisory lock.
- Hiểu deadlock detection (wait-for graph + cycle detection), `deadlock_timeout`, `log_deadlocks`.
- Chọn isolation level cho use case (flash sale, social feed, financial ledger, inventory) bằng số liệu.
- Code: `pg_stat_activity`, `pg_locks`, Python psycopg2 isolation demo, concurrent stress test.

**Khái niệm chính**
- MVCC: xmin (creator XID), xmax (deleter XID), cmin/cmax (command counter); visibility rule theo snapshot.
- Snapshot: active XID list tại thời điểm BEGIN; reader thấy tuple nếu xmin < snapshot.xmin và (xmax is null or xmax > snapshot.xmax).
- XID wraparound: 2^31 XID → wraparound → tuple visibility ambiguity; autovacuum freeze (set xmin = FrozenTransactionId).
- Isolation level: RC (statement-level snapshot), RR (transaction-level snapshot), Serializable (predicate lock, SSI).
- Lock types: row-level (FOR UPDATE, FOR NO KEY UPDATE, FOR SHARE, FOR KEY SHARE), table-level (AccessShareLock, RowExclusiveLock, AccessExclusiveLock).
- Deadlock: wait-for graph, cycle detection O(V+E), victim = transaction youngest; deadlock_timeout (default 1s).

**Dự án thực hành**
- Lab 64.1: MVCC Visibility Experiment (30–40 phút) — 2 session đọc snapshot khác nhau, quan sát tuple visibility theo xmin/xmax.
- Lab 64.2: XID Wraparound Simulation (30–40 phút) — disable autovacuum, chạy 2.1 tỷ transaction (mock bằng pg_xact), quan sát freeze behavior.
- Lab 64.3: Deadlock Detection & Resolution (30–40 phút) — tạo deadlock có chủ đích (2 transaction lock chéo), quan sát victim rollback.

**Tiêu chí đánh giá**
- Giải thích được visibility algorithm của snapshot với xmin/xmax/cmin/cmax.
- Deadlock bị detect và rollback đúng victim (ERROR 40P01 / pg_stat_activity).
- Chọn được isolation level cho banking system với justification bằng số liệu throughput/anomaly.

## Bài 65: PostgreSQL WAL & Recovery — Write-Ahead Log, Checkpoint, Crash Recovery, Streaming Replication

**Mục tiêu học tập**
- Mô tả vòng đời commit: WAL buffer → WAL file (16MB segment) → fsync → checkpoint; phân biệt WAL / Undo (PostgreSQL không có undo log riêng, dùng heap tuple cũ).
- Giải thích 3 phase crash recovery: scan WAL từ last checkpoint REDO point → apply WAL → ready for connection; tính ảnh hưởng WAL retention/checkpoint frequency đến recovery time.
- Phân tích Group Commit (`wal_writer_delay`, `commit_delay`, `synchronous_commit`) và đọc `pg_stat_wal`.
- Phân biệt synchronous replication (`synchronous_standby_names`) vs asynchronous, `synchronous_commit` modes (on, remote_write, remote_apply, off).
- Chọn combo durability an toàn (`synchronous_commit=on` + `wal_level=replica` + synchronous standby) kèm số liệu latency.
- Thiết kế DR playbook: base backup + WAL archiving, PITR bằng `pg_rewind` / `recovery.conf`, replica promotion.

**Khái niệm chính**
- WAL: append-only log, 16MB segment, LSN (Log Sequence Number) là byte offset; WAL record chứa page change.
- Crash recovery 3 phase: REDO from checkpoint → apply WAL → clear; recovery time ~ f(WAL size since checkpoint).
- Checkpoint: flush dirty pages từ shared_buffers → disk, write checkpoint record to WAL; checkpoint_completion_target (spread IO).
- Group Commit: wal_writerDelay, commit_delay (microsecond sleep để batch fsync), synchronous_commit (on/off/remote_write/remote_apply).
- Replication: streaming (WAL sender → WAL receiver), logical (pgoutput plugin), synchronous vs asynchronous.
- Commit-latency matrix: synchronous_commit × wal_level × synchronous_standby → cửa sổ mất dữ liệu.
- DR: base backup (pg_basebackup), WAL archiving (archive_command), PITR (recovery_target_time), replica promotion (promote_signal).

**Dự án thực hành**
- Lab 65.1: Crash Recovery Simulation (Python, không cần PostgreSQL) — MiniWAL, truncate log giữa chừng, verify recovery.
- Lab 65.2: Commit-Latency Matrix với PostgreSQL 16 thật — đổi synchronous_commit/wal_level/standby, đo p99 commit latency.
- Lab 65.3: Streaming Replication Cluster 2 node (Docker network) — primary + standby, kill primary, promote standby, measure RPO.

**Tiêu chí đánh giá**
- Giải thích được tại sao commit "thành công" vẫn có thể mất khi synchronous_commit=off.
- Tính đúng commit-latency matrix (cửa sổ mất dữ liệu theo từng combo config).
- Cluster streaming replication 2 node thiết kế đúng, RPO≈0 khi standby sống và WAL đã nhận.

**Mục tiêu học tập**
- Phân biệt ETL (Extract-Transform-Load) vs ELT (Extract-Load-Transform): khi nào dùng cái nào (warehouse capability, transformation complexity).
- Thiết kế data pipeline: batch (Airflow, scheduled) vs streaming (Kafka, real-time), và trade-off (latency vs throughput vs complexity).
- Hiểu data quality dimensions: accuracy, completeness, consistency, timeliness, validity, uniqueness — và cách đo từng dimension.
- Implement data validation (Great Expectations/Deequ): schema validation (type, nullable), range validation (min/max), relationship validation (foreign key), custom validation.
- Hiểu data governance: data lineage (where data comes from), data catalog (metadata management), data access control (RBAC, ABAC), data privacy (PII masking, GDPR).
- Thiết kế data lake architecture: raw zone (bronze), cleaned zone (silver), curated zone (gold), và medallion architecture.

**Khái niệm chính**
- ETL vs ELT: ETL (transform before load, traditional warehouse), ELT (load before transform, modern cloud warehouse like Snowflake/BigQuery).
- Data pipeline: batch (Airflow DAG, scheduled, high throughput, high latency), streaming (Kafka consumer, real-time, low latency, lower throughput).
- Data quality: accuracy (correct value), completeness (no missing), consistency (same across systems), timeliness (up-to-date), validity (follows rules), uniqueness (no duplicates).
- Data validation: schema validation (type check, nullable check), range validation (min/max, regex), relationship validation (foreign key, referential integrity), custom validation (business rule).
- Data governance: data lineage (column-level lineage, impact analysis), data catalog (metadata, search, tag), data access control (RBAC, ABAC, row-level security), data privacy (PII masking, encryption, GDPR right-to-be-forgotten).
- Data lake: raw zone (bronze, raw data, immutable), cleaned zone (silver, deduplicated, validated), curated zone (gold, business-ready, aggregated); medallion architecture (Delta Lake, Iceberg).

**Dự án thực hành**
- Lab 62.1: "ETL Pipeline với Airflow" (60–90 phút) — viết Airflow DAG: extract data from API → transform (clean, aggregate) → load to PostgreSQL; schedule daily, monitor execution, handle failure (retry, alert).
- Lab 62.2: "Data Quality với Great Expectations" (45–60 phút) — viết data quality check: schema validation (column type), range validation (age > 0), relationship validation (order_id exists in orders table), run check before load, block pipeline if fail.
- Lab 62.3: "Data Lineage & Catalog" (30–45 phút) — setup data catalog (OpenMetadata/Amundsen local), ingest metadata from PostgreSQL, visualize column-level lineage (table A → table B → table C), tag PII columns.

**Tiêu chí đánh giá**
- Lab 1: Airflow DAG chạy đúng, retry on failure, alert on fail.
- Lab 2: Data quality check catch invalid data, block pipeline, alert.
- Lab 3: Data lineage visualize đúng, PII tag chính xác.

---

# Stage 5 Extension — Module InnoDB Internals (Bài 66–68)

> **Prerequisite chain:** Bài 65 (PostgreSQL WAL & Recovery) → **66 → 67 → 68**. Học 65 trước để hiểu redo/undo log, rồi đi sâu InnoDB từ storage → concurrency → crash recovery/replication. File bài học: `lessons/stage-05/lesson_65.md` … `lesson_68.md`.

## Bài 66: InnoDB Storage Internals — Tablespace, Page Structure, Buffer Pool, Adaptive Hash Index

**Mục tiêu học tập**
- Mô tả hierarchy InnoDB: tablespace → segment → extent → page (16KB) → row; page là đơn vị I/O nhỏ nhất.
- Đọc 38-byte FIL header của page bằng Java parser (checksum, page number, prev/next, LSN, page type) từ file `.ibd`.
- Giải thích Buffer Pool: LRU midpoint insertion (37%), free list, flush list; tính hit ratio từ `performance_schema`.
- Chạy simulator LRU midpoint insertion, chứng minh hit ratio ~0% khi working set >> pool và ~49%+ khi hot set fit.
- Phân tích Adaptive Hash Index: khi nào build, O(1) vs B-tree O(log N), trade-off write overhead.
- Tuning `innodb_buffer_pool_size` (70–80% RAM), `innodb_io_capacity`, `innodb_adaptive_hash_index` theo workload.

**Khái niệm chính**
- Tablespace: system (`ibdata1`), file-per-table (`.ibd`), general, undo; page 16KB là đơn vị I/O.
- FIL header/trailer: checksum, page LSN, prev/next page — crash recovery đọc từ đây.
- Buffer Pool: LRU với midpoint insertion (young/old split 37%), free list, flush list (dirty pages).
- Adaptive Hash Index: InnoDB tự build khi page được search nóng; bật/tắt theo workload đọc/ghi.
- Fragmentation sau DELETE/UPDATE; `OPTIMIZE TABLE` / online DDL reclaim space.

**Dự án thực hành**
- Lab 66.1: Buffer Pool Tuning & Hit Ratio Optimization (45 phút) — cấu hình pool, đo hit ratio trước/sau.
- Lab 66.2: Adaptive Hash Index Benchmark On vs Off (40 phút) — benchmark read path.
- Lab 66.3: Tablespace Fragmentation Analysis & Recovery (30 phút) — đo wasted space, online DDL.

**Tiêu chí đánh giá**
- Giải thích được page là đơn vị I/O 16KB và tại sao read 1 row vẫn tốn 16KB I/O.
- Hit ratio ≥ 99% ở steady state với working set fit trong pool (số đo thật).
- AHI bật/tắt có benchmark chứng minh trade-off read gain vs write overhead.

## Bài 67: InnoDB Concurrency — MVCC Implementation, Undo/Redo Log, Gap Lock, Intention Lock, Deadlock Detection

**Mục tiêu học tập**
- Hiểu MVCC trong InnoDB: read view, undo log chain, hidden columns (`DB_TRX_ID`, `DB_ROLL_PTR`, `DB_ROW_ID`) — tại sao read không block write.
- Phân biệt undo log (rollback + MVCC) và redo log (crash recovery, WAL) — purpose, location, lifecycle.
- Nắm lock hierarchy: Record Lock, Gap Lock, Next-Key Lock, Intention Lock (IS, IX) theo isolation level.
- Hiểu deadlock detection (wait-for graph + cycle detection), `innodb_deadlock_detect=ON/OFF`.
- Chọn isolation level cho use case (flash sale, social feed, financial ledger, inventory) bằng số liệu.
- Code: `SHOW ENGINE INNODB STATUS`, `performance_schema.data_locks`, Java JDBC isolation demo, Python concurrent stress test.

**Khái niệm chính**
- MVCC: read view snapshot, undo chain traversal, visibility rule; hidden columns trên mọi InnoDB row.
- Undo log vs redo log: undo = rollback + MVCC versions; redo = durability/WAL, ghi page đã dirty.
- Lock hierarchy: Record → Gap → Next-Key (mặc định ở RR); Intention IS/IX ở table level cho multi-granularity.
- Deadlock: wait-for graph, cycle detection O(V+E), victim = transaction undo nhỏ nhất; lock wait timeout.
- Isolation level: RC vs RR vs SERIALIZABLE — anomaly nào bị chặn, throughput trade-off.

**Dự án thực hành**
- Lab 67.1: MVCC Visibility Experiment (30–40 phút) — 2 session đọc snapshot khác nhau.
- Lab 67.2: Deadlock Detection & Resolution (30–40 phút) — tạo deadlock có chủ đích, quan sát victim rollback.
- Lab 67.3: Gap Lock & Phantom Read Prevention (30–40 phút) — RR chặn phantom, RC không.

**Tiêu chí đánh giá**
- Giải thích được visibility algorithm của read view với undo chain.
- Deadlock bị detect và rollback đúng victim (ERROR 1213 / SHOW ENGINE INNODB STATUS).
- Chọn được isolation level cho banking system với justification bằng số liệu throughput/anomaly.

## Bài 68: InnoDB Crash Recovery & Replication — Redo Log, Binlog, Group Commit, Semi-Sync Replication

**Mục tiêu học tập**
- Mô tả vòng đời commit: Redo Log buffer → log file → fsync → checkpoint; phân biệt Redo / Undo / Binlog ("2 log problem").
- Giải thích 3 phase crash recovery: scan redo từ checkpoint LSN → apply redo → undo rollback; tính ảnh hưởng LSN/redo capacity đến recovery time.
- Phân tích Group Commit 3 stage (FLUSH / SYNC / COMMIT, `LOCK_log`) và đọc `Binlog_group_commit_stats`.
- Phân biệt semi-sync `after_commit` / `after_sync` / ACK flow, timeout → async fallback.
- Chọn combo durability an toàn (`innodb_flush_log_at_trx_commit=1` + `sync_binlog=1` + semisync `after_sync`) kèm số liệu latency.
- Thiết kế DR playbook: GTID, PITR bằng `mysqlbinlog`, replica promotion.

**Khái niệm chính**
- 2 log problem: Redo (durability) vs Binlog (replication + PITR); thứ tự fsync quyết định RPO.
- Crash recovery 3 phase: REDO from checkpoint → UNDO rollback → clear; recovery time ~ f(redo size).
- Group Commit: FLUSH → SYNC → COMMIT, `LOCK_log` bottleneck khi fsync chậm.
- Semi-sync: after_sync (ACK trước khi trả client — an toàn) vs after_commit (legacy, có window mất ACK).
- Commit-latency matrix: flush_log_at_trx_commit × sync_binlog × semi-sync → cửa sổ mất dữ liệu.
- DR: GTID, PITR (`mysqlbinlog`), replica promotion runbook.

**Dự án thực hành**
- Lab 68.1: Crash Recovery Simulation (Python, không cần MySQL) — MiniWAL, truncate log giữa chừng.
- Lab 68.2: Commit-Latency Matrix với MySQL 8.0 thật — đổi flush/sync/semi-sync, đo p99 commit latency.
- Lab 68.3: Semi-Sync Cluster 2 node (Docker network) — primary + replica, kill primary, quan sát RPO.

**Tiêu chí đánh giá**
- Giải thích được tại sao commit "thành công" vẫn có thể mất khi fsync chưa về.
- Tính đúng commit-latency matrix (cửa sổ mất dữ liệu theo từng combo config).
- Cluster semi-sync 3 node thiết kế đúng, RPO≈0 khi replica sống và ACK về trước khi trả client.

---

# Stage 5 Extension — Module Distributed Storage Internals (Bài 69–71)

> **Prerequisite chain:** Bài 68 (InnoDB Crash Recovery & Replication) → **69 → 70 → 71**. Học 68 trước để có nền storage engine node đơn lẻ, rồi đi sâu Distributed Storage từ storage engine phân tán → consistency/quorum → query engine. File bài học: `lessons/stage-05/lesson_69.md` … `lesson_71.md`.

## Bài 69: LSM-Tree & Log-Structured Storage — SSTable, Compaction, Bloom Filter, Write Amplification

**Mục tiêu học tập**
- Phân biệt LSM-Tree vs B-Tree theo cost model: B-Tree ghi random 1 trang (~10ms SSD), LSM ghi sequential vào memtable + WAL rồi flush thành SSTable.
- Giải thích pipeline: Write → WAL (crash safety) → MemTable (skiplist) → flush → L0 SSTable → compaction → L1..LN; tại sao L0 overlap còn L1..LN disjoint.
- Tính Bloom filter false positive rate theo công thức (1 − e^(−kn/m))^k, chọn k_opt = (m/n)·ln2; biết trade-off bit/key vs số lần đọc đĩa tránh được.
- Định lượng write amplification (WA = bytes ghi vào đĩa / bytes user ghi) cho Size-Tiered vs Leveled compaction; đọc amplification (số SSTable phải check).
- Phân biệt read/write/space amplification của 3 chiến lược: leveled, size-tiered (Cassandra STCS), FIFO.
- Thiết kế tuning RocksDB/Cassandra: level size multiplier T, bloom bits/key, compaction style theo workload (write-heavy vs read-heavy vs TTL).
- Nhận diện failure modes: compaction stall, write amplification spiral, L0 file explosion, bloom filter sai cấu hình.

**Khái niệm chính**
- LSM-Tree: Log-Structured Merge Tree — ghi sequential, đọc tốn nhiều I/O, bù lại bằng compaction.
- MemTable (skiplist) + WAL (crash safety) → flush thành L0 SSTable.
- SSTable: Sorted String Table — immutable, sorted by key, có index block + data block + bloom filter.
- Compaction: Size-Tiered (STCS — Cassandra) vs Leveled (RocksDB/LevelDB) vs FIFO (TTL workload).
- Bloom filter: giảm read amplification, tính FPR, chọn k_opt, trade-off RAM vs read I/O.
- Amplification metrics: WA (write), RA (read), SA (space) — 3 chiều trade-off.

**Dự án thực hành**
- Lab 69.1: Mini-LSM hoàn chỉnh (Python, 45 phút) — xây mini-LSM với WAL + memtable + flush + bloom + get/put/delete; test crash recovery (kill -9 giữa flush), đo FPR thực nghiệm.
- Lab 69.2: Compaction arena (Go, 45 phút) — implement STCS vs Leveled merger trên 100k keys, đo WA/RA/Space, verify get() trả về latest value sau compaction.
- Lab 69.3: Bloom filter tuning worksheet (TypeScript/Java, 30 phút) — cho workload 1 tỷ key, ngân sách RAM 1GB, tính m bits/key, k_opt, FPR; benchmark FNV-1a double-hash vs Java Murmur3.

**Tiêu chí đánh giá**
- Vẽ được end-to-end write/read path, tính đúng FPR với m=10 bits/key n=1000 key.
- Tính WA cho leveled compaction với T=10 L=5, chọn đúng compaction style cho 3 workload.
- Benchmark có số liệu chạy thật, FPR thực nghiệm khớp ±20% lý thuyết.

## Bài 70: Distributed Storage Internals — Consistent Hashing, Replication, Quorum, Conflict Resolution

**Mục tiêu học tập**
- Giải thích tại sao hashing đồng bộ `key % N` trên cluster 100 node khiến ~99% key phải di chuyển khi thêm node, chứng minh bằng số liệu chạy thật từ Python simulator.
- Phân biệt 4 replication strategy: Primary-Backup, Chain Replication, Dynamo-style (Sloppy Quorum + Hinted Handoff), Multi-Leader — theo ma trận write path / read path / failure mode / hệ thống thực tế.
- Tính availability & safety theo công thức quorum: `W + R > N` ⇒ stale read không xảy ra; mô phỏng xác suất stale 66.5% với `W=1, R=1` vs 0.0% với `W=2, R=2`.
- Viết code mô phỏng quorum read/write và conflict resolution (LWW, Vector Clock, CRDT G-Counter) bằng Python / Java 17 / TypeScript / Go.
- Nhận diện 7 failure scenario (network partition, replica lag, lost update, hint loss, clock skew, hot partition, repair storm) và đề xuất mitigation cụ thể.
- Đọc bảng trade-off CAP/PACELC trong context storage engine thật: Dynamo, Cassandra, Riak, CockroachDB, Spanner.
- Staff-level: thiết kế quorum/conflict policy per-workload cho hệ thống multi-service (session / inventory / metrics).

**Khái niệm chính**
- Consistent hashing: hash ring, virtual nodes (vnodes), migration ratio, load balance.
- Replication strategies: Primary-Backup, Chain, Dynamo-style (sloppy quorum + hinted handoff), Multi-Leader.
- Quorum: W + R > N ⇒ no stale read; weak quorum, tunable consistency.
- Conflict resolution: LWW (last-write-wins), Vector Clock (causality), CRDT (commutative/associative merge).
- CAP/PACELC trade-off: chọn consistency hay availability khi partition xảy ra.
- Hinted handoff, read repair, anti-entropy (Merkle tree).

**Dự án thực hành**
- Lab 70.1: Consistent Hash Ring (Python, 45 phút) — xây `ConsistentHashRing` với ≥150 vnodes/node, đo migration ratio khi 3→6 nodes (< 40% hoặc scenario 4→5 ~20%), đo load balance stddev/mean ≤ 0.15.
- Lab 70.2: QuorumStore mô phỏng (Java, 45 phút) — implement `QuorumStore(N, W, R)` với check `W+R>N`, demo stale read với weak quorum (N=3, W=1, R=1 → 66.5% stale), verify 0 stale với N=3, W=2, R=2.
- Lab 70.3: Conflict Resolution (TypeScript + Go, 45 phút) — implement vector clock (happensBefore, concurrent, merge), mô phỏng 2 client ghi cùng key → resolve bằng LWW vs merge; implement G-Counter CRDT (commutative, idempotent).

**Tiêu chí đánh giá**
- Chứng minh được tại sao modulo hashing fail khi scale, consistent hashing giải quyết thế nào.
- Mô phỏng được stale read với weak quorum, verify công thức W+R>N.
- Phân biệt được LWW vs Vector Clock vs CRDT, chọn đúng cho use case cụ thể.

## Bài 71: Query Engine Internals — Query Planning, Execution, Join Algorithms, Vectorized Execution, Parallel Query

**Mục tiêu học tập**
- Hiểu kiến trúc 2 giai đoạn của Query Engine: Planning (logical → physical) và Execution (iterator model vs vectorized vs codegen).
- Nắm vững các join algorithm cốt lõi: Nested Loop, Block Nested Loop, Sort-Merge, Hash Join (Grace, Hybrid), và khi nào chọn loại nào dựa trên cardinality, memory, selectivity.
- Phân biệt Row-at-a-time (Volcano/Iterator) vs Vectorized execution vs Codegen (LLVM) — trade-off CPU cache, branch prediction, function call overhead.
- Hiểu Parallel Query: intra-query parallelism (exchange operators, partitioned parallelism), cost model cho parallel plans, skew handling.
- Tự xây mini query optimizer với dynamic programming join ordering (System R style) và rule-based rewrites.
- Áp dụng vào thực tế: đọc EXPLAIN ANALYZE, tune query bằng cách hiểu execution plan, chọn storage format phù hợp với query pattern.

**Khái niệm chính**
- Query planning: parse → logical plan (relational algebra) → physical plan (operators), cost-based optimization (CBO) vs rule-based.
- Join algorithms: Nested Loop O(N×M), Block Nested Loop, Sort-Merge O(N log N + M log M), Hash Join (build/probe phase), Grace Hash Join (partitioned), Hybrid Hash Join.
- Execution models: Volcano/Iterator (row-at-a-time, simple nhưng function call overhead), Vectorized (batch processing, CPU cache friendly), Codegen (LLVM JIT, eliminate overhead).
- Parallel query: exchange operators (gather, distribute, broadcast), partitioned parallelism, skew handling.
- Cost model: cardinality estimation, selectivity, IO cost (pages accessed), CPU cost.
- EXPLAIN ANALYZE: đọc execution plan, identify bottleneck (scan type, join order, filter pushdown).

**Dự án thực hành**
- Lab 71.1: Mini Query Optimizer (Python, 45–60 phút) — xây cost-based optimizer chọn join order cho 3-table query (customers ⋈ orders ⋈ order_items), implement DP join ordering (System R style), so sánh optimal vs naive plan, benchmark 100K rows.
- Lab 71.2: Vectorized Execution Engine (Python/Go, 45–60 phút) — convert row-at-a-time executor thành vectorized executor, benchmark speedup (mục tiêu 3–10x), đo CPU cache miss rate.
- Lab 71.3: EXPLAIN ANALYZE解读 & tuning (TypeScript/Java, 30–45 phút) — cho 5 query thật, đọc EXPLAIN ANALYZE, identify bottleneck, propose tune (index, join order, filter pushdown), verify improvement.

**Tiêu chí đánh giá**
- Optimizer chọn đúng join order cho 3 tables, cost estimate sai số < 20%, optimal plan nhanh hơn naive ít nhất 2x.
- Vectorized executor nhanh hơn row-at-a-time 3–10x, giải thích được tại sao (CPU cache, branch prediction).
- Đọc được EXPLAIN ANALYZE, identify đúng bottleneck, propose tune có verify.

---

# Stage 5 Extension — Module Advanced Backend/Performance (Bài 72–73)

> **Prerequisite chain:** Bài 71 (Query Engine Internals — module Distributed Storage Internals 69–71) → **72 → 73**. Học 71 trước để có nền execution/planning, rồi đi sâu Advanced Concurrency (cách hệ thống xử lý song song đúng) → Performance Engineering (cách đo và tối ưu hệ thống đã chạy song song). File bài học: `lessons/stage-05/lesson_72.html` và `lesson_73.html`.

## Bài 72: Advanced Concurrency — Lock-Free, Memory Model, Deadlock, Actor/Channel

**Mục tiêu học tập**
- Giải thích được memory model (happens-before, memory visibility, memory barriers) và tại sao lock-free cần fence/barrier — không chỉ "không dùng lock là nhanh hơn".
- Viết được và chứng minh được lock-free structure (CAS-based stack/queue) bằng stress test: không deadlock, không lost update, linearizable qua linearizability checker.
- Phân biệt và mô hình hóa được deadlock (circular wait), livelock, starvation; implement deadlock detection (wait-for graph + cycle detection) và deadlock avoidance (lock ordering, try-lock + backoff).
- So sánh Actor model (message passing, mailbox, single-threaded actor) vs Channel/Go-style CSP vs shared-memory lock — chọn đúng model cho workload (CPU-bound vs I/O-bound, state ownership).
- Đánh giá được trade-off: lock-based (dễ hiểu, dễ debug) vs lock-free (không blocking, phức tạp, ABA problem) — biết khi nào không nên viết lock-free.

**Khái niệm chính**
- Memory model: happens-before, sequential consistency vs weak consistency, memory barriers (fence, acquire/release), Java Memory Model (JMM) volatile/synchronized, C++ memory_order.
- CAS (Compare-And-Swap): atomic RMW, ABA problem (solution: versioned pointer / hazard pointer / epoch-based reclamation), CAS retry loop, contention.
- Lock-free vs wait-free: system-wide progress guarantee, helping, livelock trong CAS retry.
- Deadlock: 4 Coffman conditions (mutual exclusion, hold-and-wait, no preemption, circular wait); prevention (lock ordering), avoidance (Banker's algorithm — nhận diện), detection (wait-for graph, cycle detection O(V+E)), recovery (victim rollback).
- Livelock vs starvation: retry với backoff (exponential, jitter), ticket lock, MCS queue lock (fairness).
- Actor model: message passing, mailbox, single-threaded actor (no shared state), supervision tree (Erlang/Akka), at-least-once delivery + idempotency.
- Channel/CSP: buffered vs unbuffered channel, select, backpressure, Go goroutine scheduler (GMP).
- Wait-free structures, hazard pointer, RCU (đại cương).

**Dự án thực hành**
- Lab 72.1: Lock-Free Stack with CAS (Java/Go/TypeScript, 60–90 phút) — implement Treiber stack bằng CAS, stress test 8 threads push/pop 1M elements, kiểm chứng linearizability (invariant: count chính xác, không lost update), giải thích ABA và cách versioned pointer giải quyết.
- Lab 72.2: Deadlock Detection & Recovery (Java 17, 45–60 phút) — implement wait-for graph + cycle detection cho transaction manager, tạo deadlock có chủ đích (lock chéo A→B, B→A), quan sát victim rollback (youngest/smallest), so sánh prevention (lock ordering) vs detection.
- Lab 72.3: Actor vs Channel vs Lock — Performance Showdown (Go/Java, 60 phút) — cùng 1 bài toán pipeline (validate → enrich → persist) với 3 model: synchronized lock, Go channel + goroutine, Akka/Quartz actor; benchmark throughput + latency p95 + context switch, viết memo chọn model cho 3 workload (I/O-bound, CPU-bound, stateful).

**Tiêu chí đánh giá**
- Lock-free stack không mất element qua 1M concurrent ops, linearizability checker pass.
- Deadlock bị detect và rollback đúng victim trong < 100ms (số đo), lock ordering prevention chứng minh bằng test không deadlock.
- Benchmark 3 model có số liệu thật, memo giải thích được trade-off (không chỉ "X nhanh hơn Y").

## Bài 73: Performance Engineering — Profiling, Latency, Cache, Benchmarking

**Mục tiêu học tập**
- Áp dụng methodology đo → giả thuyết → fix → đo lại (không optimize mù); đọc flame graph, allocation profile, lock contention để tìm hotspot.
- Phân tích latency breakdown (app vs db vs network vs queue) và áp dụng Little's law, Amdahl's law vào ước lượng speedup tối đa.
- Thiết kế benchmark đúng: warmup, JVM JIT/Node warmup, GC interference, percentile (p50/p95/p99) thay vì mean, outlier, JMH/JMH-like hoặc Criterion.
- Tối ưu theo cache hierarchy: CPU cache (L1/L2/L3), cache line, false sharing, prefetching, branch prediction; áp dụng data-oriented design, struct-of-arrays vs array-of-structs.
- Nhận diện & fix anti-pattern performance: N+1 query, chatty I/O, sync block rộng, memory leak/pressure, hot lock; viết performance regression test trong CI.

**Khái niệm chính**
- Profiling: CPU flame graph, allocation profile (heap), lock contention profile; async-profiler (Java), pprof (Go), clinic.js/V8 profiler (Node), perf (Linux).
- Latency: p50/p95/p99 vs mean (tail latency), Little's law (L = λ × W), Amdahl's law (speedup ≤ 1/(1−p)), latency breakdown (app/db/network/queue).
- Benchmark methodology: warmup (JIT, cache), multiple runs, percentile, statistical significance (confidence interval), avoid measuring noise (CPU frequency scaling, GC, turbo boost).
- Cache hierarchy: L1/L2/L3 cache, cache line (64B), false sharing (padding/`@Contended`), prefetching (hardware + software), branch prediction (branchless code), TLB.
- Data-oriented design: SoA vs AoS, memory layout, locality (spatial/temporal), avoid pointer chasing, vectorization (SIMD — đại cương).
- Anti-patterns: N+1 query, chatty I/O (batching), lock contention (sharding lock, striped lock, lock-free), memory leak (heap dump analysis), GC pressure (allocation rate).
- Performance regression test: benchmark trong CI, alert khi regression > ngưỡng (ví dụ 10%).

**Dự án thực hành**
- Lab 73.1: Flame Graph & Bottleneck Hunt (60–90 phút) — chạy demo service có 3 bottleneck cố ý (N+1 query, hot lock, sync DNS), dùng profiler tìm từng cái, fix, đo lại — target: p95 giảm ≥ 10x trên cùng dataset; lưu flame graph trước/sau làm bằng chứng.
- Lab 73.2: Benchmark Lab (Java JMH hoặc Criterion/Go, 60 phút) — benchmark 3 implementation của cùng function (naive, cache-friendly, lock-free) với warmup + percentile, verify kết quả có ý nghĩa thống kê (không phải noise); viết benchmark reproducible.
- Lab 73.3: Cache & False Sharing (C/C++/Java/Go, 45–60 phút) — demo false sharing: 2 threads increment 2 counter cùng cache line vs padding (64B); đo throughput trước/sau; viết performance regression test trong CI (ví dụ: fail nếu p95 > ngưỡng).

**Tiêu chí đánh giá**
- Flame graph trước/sau được lưu, mỗi fix đi kèm số liệu p95 trước/sau, 0 correctness regression (test suite xanh).
- Benchmark có warmup + percentile, kết quả reproducible (chạy lại 3 lần sai số < 10%).
- False sharing fix chứng minh throughput cải thiện (số đo thật), CI regression test bắt được regression khi cố tình引入.

---

# Stage 5 Extension — Module Progressive Delivery, Multi-tenancy, FinOps & Search (Bài 74–77)

> **Prerequisite chain:** Bài 73 (Performance Engineering — module Advanced Backend/Performance 72–73) → **74 → 75 → 76 → 77**. Học 73 trước để có nền đo lường/tối ưu, rồi 74 (progressive delivery: canary/feature flag/rollout an toàn), 75 (multi-tenancy & SaaS: nhiều tenant dùng chung hệ thống), 76 (FinOps & capacity planning: kiểm soát chi phí và quy mô), 77 (search systems internals: inverted index/ranking — tính năng search production) — đúng thứ tự từ tối ưu → triển khai an toàn → vận hành đa-tenant → chi phí → tính năng. File bài học: `lessons/stage-05/lesson_74.html` … `lesson_77.html`.

## Bài 74: Progressive Delivery — Canary, Feature Flags, A/B Testing, Dark Launch

**Mục tiêu học tập**
- Phân biệt và chọn đúng chiến lược rollout: canary release, feature flags, A/B testing, dark launch — biết khi nào dùng cái nào và tại sao không phải lúc nào cũng cần tất cả.
- Thiết kế feature flag system production-grade: targeting rules, percentage rollout, kill switch, flag lifecycle (tech debt prevention), audit trail.
- Implement canary deployment với traffic splitting (weight-based, header-based, user-segment-based) và automated rollback dựa trên metrics (error rate, latency p95, business KPIs).
- Thiết kế A/B testing infrastructure: randomization unit, sample size calculation, statistical significance (frequentist vs Bayesian), guardrail metrics.
- Nhận diện và tránh các bẫy: flag sprawl (hàng nghìn flag không cleanup), interaction effects giữa flags, sample ratio mismatch (SRM), peeking problem.

**Khái niệm chính**
- Progressive delivery: giảm blast radius bằng cách expose change cho subset user trước khi full rollout.
- Canary release: traffic splitting (5% → 25% → 50% → 100%), automated promotion/rollback dựa trên SLO.
- Feature flags: release toggles (short-lived) vs ops toggles (long-lived) vs permission toggles vs experiment toggles; targeting rules (user segment, percentage, geo, time).
- Dark launch: deploy code nhưng không expose user, dùng để smoke test trong production environment thật.
- A/B testing: control vs treatment, randomization unit (user vs session vs request), MDE (minimum detectable effect), power analysis, p-value, confidence interval, Bayesian vs frequentist.
- Automated rollback: canary analysis (Kayenta/Flagger), metrics comparison (baseline vs canary), statistical tests (Mann-Whitney, Kolmogorov-Smirnov), business KPI guardrails.
- Flag lifecycle: creation → rollout → cleanup (tech debt), flag review process, stale flag detection.
- SRM (Sample Ratio Mismatch): detect khi traffic split không đúng thiết kế (ví dụ 50/50 nhưng thực tế 48/52).

**Dự án thực hành**
- Lab 74.1: Feature Flag Service (TypeScript/Node.js, 60–90 phút) — build feature flag service với targeting rules (user ID, percentage, geo), REST API `/evaluate`, admin UI tạo/edit flag, flag evaluation cache (in-process LRU + Redis), audit log mọi change. Test: rollout 10% → 50% → 100%, verify targeting đúng.
- Lab 74.2: Canary Deployment với Automated Rollback (Kubernetes + Flagger/Kayenta, 60 phút) — deploy service lên K8s, config canary analysis: metrics (error rate < 1%, p95 latency < 200ms, success rate > 99%), promotion steps (5% → 25% → 50% → 100%), automated rollback nếu metrics vi phạm. Inject fault (tăng error rate 5%) → verify auto-rollback trong < 2 phút.
- Lab 74.3: A/B Testing Infrastructure (Python/TypeScript, 45–60 phút) — build A/B test framework: randomization unit (user ID hash), assignment API, metrics collection, statistical analysis (chi-square, t-test, Bayesian), SRM detection. Design experiment: treatment tăng conversion 2%, calculate sample size (power 80%, alpha 0.05), run experiment 2 tuần, analyze result.

**Tiêu chí đánh giá**
- Feature flag service: targeting rules đúng (100% accuracy qua 1000 evaluation), flag evaluation < 5ms p95, audit log đầy đủ.
- Canary deployment: auto-rollback trigger đúng khi metrics vi phạm (error rate > 1%), rollback time < 2 phút, 0 downtime cho user.
- A/B testing: sample size calculation đúng (±5% margin), SRM detection bắt được khi traffic split lệch > 2%, statistical analysis cho kết quả đúng (p-value, confidence interval).

## Bài 75: Multi-tenancy & SaaS — Isolation Models, Row/Schema/Shard, Tenant Fairness

**Mục tiêu học tập**
- Phân biệt 3 isolation model: shared database shared schema (row-level), shared database separate schema, separate database — biết trade-off từng loại (cost, complexity, isolation strength).
- Thiết kế multi-tenant architecture production-grade: tenant context propagation (request → service → DB), data isolation enforcement (RLS, schema prefix, connection pool per tenant), tenant-aware caching, tenant-aware monitoring.
- Implement tenant fairness: rate limiting per tenant, resource quota (CPU/memory/connection), noisy neighbor detection và mitigation, backpressure theo tenant priority.
- Thiết kế tenant onboarding/offboarding: zero-downtime provisioning, data migration giữa isolation model (ví dụ row-level → separate DB), tenant data export (GDPR compliance).
- Nhận diện và tránh các bẫy: cross-tenant data leak (bug trong query thiếu tenant_id), tenant ID spoofing, cascade failure (1 tenant heavy query ảnh hưởng tất cả), cost attribution sai.

**Khái niệm chính**
- Isolation models:
  - Shared DB, shared schema (row-level): tất cả tenant chung table, phân biệt bằng `tenant_id`, dùng RLS (Row Level Security) hoặc application-level filter. Pros: cost thấp, dễ scale. Cons: isolation yếu, complex query (luôn phải filter tenant_id), data leak risk cao.
  - Shared DB, separate schema: mỗi tenant có schema riêng (`tenant_123.orders`), chung database instance. Pros: isolation mạnh hơn, dễ backup/restore per tenant. Cons: schema migration phức tạp (phải migrate N schema), connection pool chia sẻ.
  - Separate database: mỗi tenant có database riêng. Pros: isolation mạnh nhất, dễ compliance, custom schema per tenant. Cons: cost cao (N database instance), operational complexity (manage N DB), hard to scale đến 1000+ tenant.
- Tenant context propagation: extract tenant_id từ request (JWT claim, subdomain, header) → propagate qua service call (gRPC metadata, HTTP header) → inject vào DB query (RLS variable, connection pool selection).
- Data isolation enforcement:
  - RLS (PostgreSQL): `CREATE POLICY tenant_isolation ON orders USING (tenant_id = current_setting('app.current_tenant'))`, set variable per connection.
  - Application-level: middleware inject `WHERE tenant_id = ?` vào mọi query, test coverage 100% cho filter.
  - Schema prefix: dynamic schema name trong query (`SELECT * FROM ${tenant_schema}.orders`), migration tool hỗ trợ multi-schema.
- Tenant fairness:
  - Rate limiting per tenant: token bucket riêng cho mỗi tenant, priority queue (premium tenant get higher quota).
  - Resource quota: CPU/memory limit per tenant (K8s ResourceQuota), connection pool size per tenant, query timeout per tenant.
  - Noisy neighbor detection: monitor resource usage per tenant, alert khi 1 tenant dùng > 50% resource, auto-throttle heavy tenant.
- Tenant onboarding: provisioning workflow (create schema/DB, seed data, config DNS), zero-downtime migration (dual-write → backfill → cutover), data export (GDPR: tenant request data export → generate dump → secure download link).

**Dự án thực hành**
- Lab 75.1: Multi-tenant SaaS với Row-Level Isolation (TypeScript/PostgreSQL, 60–90 phút) — build multi-tenant API (orders, products), tenant_id từ JWT, RLS enforcement (PostgreSQL policy), tenant-aware caching (Redis key prefix `tenant:{id}:`), tenant-aware monitoring (Prometheus label `tenant_id`). Test: 10 tenant, verify data isolation (tenant A không thấy data tenant B qua 1000 query), benchmark throughput per tenant.
- Lab 75.2: Noisy Neighbor Detection & Mitigation (Go/Java, 45–60 phút) — simulate 10 tenant, 1 tenant gửi heavy query (CPU 80%), detect noisy neighbor (monitor CPU per tenant), auto-throttle heavy tenant (reduce query rate 50%), verify other tenant không bị ảnh hưởng (latency p95 vẫn < 100ms).
- Lab 75.3: Tenant Migration từ Row-Level → Separate Schema (PostgreSQL, 60 phút) — migrate tenant từ shared table → separate schema: dual-write (write cả 2 place), backfill (copy data từ shared → separate), cutover (switch read path), verify (compare data 2 side). Zero-downtime: 0 failed query trong migration.

**Tiêu chí đánh giá**
- Data isolation: 0 cross-tenant leak qua 10000 query test, RLS enforcement 100% (test bypass attempt bị block).
- Noisy neighbor: detect heavy tenant trong < 30 giây, auto-throttle hoạt động, other tenant latency p95 < 100ms (không bị ảnh hưởng).
- Tenant migration: zero-downtime (0 failed query trong 60 giây cutover), data consistency 100% (compare row count, checksum).

## Bài 76: FinOps & Capacity Planning — Cost Attribution, Right-sizing, Forecasting

**Mục tiêu học tập**
- Hiểu FinOps framework: Inform → Optimize → Operate, biết khi nào dùng cái nào, áp dụng vào thực tế (cloud bill analysis, cost allocation, budget alert).
- Implement cost attribution: tag resource (team, project, environment, tenant), allocate cost (shared resource split theo usage), showback/chargeback dashboard (cost per team, per tenant, per feature).
- Thiết kế capacity planning: forecast demand (time series analysis, seasonality, growth trend), right-sizing resource (CPU/memory/storage based on actual usage), reserved instance vs on-demand vs spot analysis.
- Tối ưu chi phí cloud: identify waste (idle resource, over-provisioned, unattached volume), apply discount (reserved instance, savings plan, committed use), architect for cost (serverless vs container vs VM, storage tier, data transfer cost).
- Nhận diện và tránh các bẫy: cost surprise (bill tăng 10x do bug), under-provisioning (performance degradation), over-provisioning (waste 50% budget), không track cost per tenant (SaaS không biết tenant nào profitable).

**Khái niệm chính**
- FinOps framework:
  - Inform: visibility vào cost (dashboard, alert, tag resource), hiểu cost driver (compute, storage, data transfer, managed service).
  - Optimize: reduce waste (right-size, reserved instance, spot instance, delete idle resource), architect for cost (serverless, auto-scaling, storage tier).
  - Operate: continuous improvement (budget alert, cost anomaly detection, FinOps culture, team accountability).
- Cost attribution:
  - Tagging strategy: mandatory tag (team, project, environment, cost-center), tag enforcement (policy block untagged resource), tag compliance (auto-tag based on resource owner).
  - Cost allocation: direct cost (resource dùng riêng cho 1 team) vs shared cost (resource dùng chung, split theo usage metric — CPU time, request count, data stored).
  - Showback vs chargeback: showback (inform team về cost, không bill) vs chargeback (bill team theo usage, enforce budget).
- Capacity planning:
  - Demand forecasting: time series (ARIMA, Prophet, exponential smoothing), seasonality (daily/weekly/yearly pattern), growth trend (linear, exponential), anomaly detection (spike do marketing campaign).
  - Right-sizing: analyze actual usage (CPU utilization, memory usage, disk IOPS), recommend size (downsize nếu utilization < 30%, upsize nếu > 80%), consider workload type (CPU-bound vs memory-bound vs I/O-bound).
  - Pricing model analysis: on-demand (pay per hour, flexible), reserved instance (1-3 year commit, 30-70% discount), spot instance (up to 90% discount, interruptible), savings plan (flexible commitment, 20-40% discount).
- Cloud cost optimization:
  - Compute: right-size instance, use auto-scaling (scale to zero nếu idle), serverless (Lambda/Cloud Functions cho spiky workload), spot instance cho batch job.
  - Storage: tier data (hot/warm/cold/archive), delete unused volume, compress data, use object storage (S3) thay vì block storage (EBS) cho large file.
  - Data transfer: reduce cross-region transfer, use CDN (cache at edge), compress data, use VPC endpoint (avoid internet gateway fee).
  - Managed service: compare cost (self-hosted vs managed), consider operational cost (engineering time, maintenance), use managed khi operational cost > managed premium.

**Dự án thực hành**
- Lab 76.1: Cloud Cost Attribution Dashboard (Python/TypeScript, 60–90 phút) — fetch cloud bill (AWS Cost Explorer API hoặc mock data), parse tag (team, project, environment), allocate shared cost (split theo CPU usage), build dashboard (cost per team, per project, per environment), trend analysis (month-over-month growth), anomaly detection (alert nếu cost tăng > 20%).
- Lab 76.2: Right-sizing Analysis (Python, 45–60 phút) — analyze CloudWatch metrics (CPU, memory, disk IOPS) cho 100 EC2 instance, calculate utilization (avg, p95, p99), recommend right-size (downsize nếu avg CPU < 30%, upsize nếu p95 > 80%), calculate saving (current cost vs recommended cost), generate report (instance ID, current size, recommended size, monthly saving).
- Lab 76.3: Capacity Forecasting (Python, 60 phút) — forecast demand cho SaaS product (12 tháng tới), analyze historical data (request count, user growth), fit model (Prophet/ARIMA), account seasonality (weekday vs weekend, holiday spike), calculate required capacity (instance count, DB size, storage), compare cost (on-demand vs reserved), recommend pricing model.

**Tiêu chí đánh giá**
- Cost attribution: tag compliance 100% (0 untagged resource), cost allocation đúng (shared cost split theo usage, total match cloud bill), dashboard show cost per team/project/environment với drill-down.
- Right-sizing: analyze 100 instance < 5 phút, recommendation đúng (utilization < 30% → downsize, > 80% → upsize), total saving ≥ 20% current cost (số liệu thật).
- Capacity forecasting: forecast accuracy ≥ 85% (compare với actual sau 3 tháng), recommend pricing model đúng (stable workload → reserved, spiky → on-demand/savings plan), cost estimate ±10% actual.

## Bài 77: Search Systems Internals — Inverted Index, Ranking, Relevance, Scale

**Mục tiêu học tập**
- Hiểu kiến trúc search system production-grade: ingestion pipeline (parse → analyze → index), query pipeline (parse → rewrite → execute → rank), storage layer (inverted index, doc store, vector index).
- Implement inverted index từ đầu: term → posting list (doc ID, term frequency, position), compression (varint, delta encoding), merge strategy (segment merge, compaction), update strategy (real-time segment + immutable segment).
- Thiết kế ranking algorithm: BM25 (term frequency, document length normalization, IDF), learning-to-rank (feature extraction, model training — LambdaMART, neural rank), relevance tuning (A/B test ranking algorithm, user feedback loop).
- Scale search system: distributed indexing (shard by doc ID, replica for read), distributed query (scatter-gather, merge result), caching (query cache, filter cache, node cache), near-real-time search (refresh interval, translog).
- Nhận diện và tránh các bẫy: relevance drift (ranking algorithm không update theo user behavior), index bloat (không merge segment, không delete old doc), query latency spike (complex query không cache, hot shard), recall vs precision trade-off.

**Khái niệm chính**
- Inverted index:
  - Structure: term → posting list (doc ID, term frequency, position, payload), dictionary (sorted term list, FST — Finite State Transducer cho compression).
  - Compression: varint encoding (doc ID delta, term frequency), delta encoding (position), block compression (PFOR, Simple9).
  - Update strategy: real-time segment (in-memory buffer, flush to disk sau N giây), immutable segment (read-only, merge thành larger segment), delete (tombstone, physical delete khi merge).
  - Merge strategy: tiered merge (small segment → large segment), compaction (reduce segment count), merge policy (size tiered, leveled).
- Text analysis:
  - Tokenization: whitespace, punctuation, language-specific (Chinese/Japanese word segmentation).
  - Normalization: lowercase, accent removal, stemming (Porter, Snowball), lemmatization.
  - Stop word removal: remove common word (the, a, is), custom stop word list.
  - Synonym expansion: query time (expand query) vs index time (expand document), synonym file management.
- Ranking:
  - BM25: score = IDF × (TF × (k1 + 1)) / (TF + k1 × (1 − b + b × docLen/avgDocLen)), tune parameter (k1 = 1.2, b = 0.75).
  - Learning-to-rank (LTR): feature extraction (BM25 score, doc age, click count, page rank), model training (LambdaMART, XGBoost, neural network), evaluation (NDCG, MAP, precision@k).
  - Relevance tuning: A/B test ranking algorithm (compare NDCG), user feedback loop (thumbs up/down, click-through rate), manual adjustment (boost important doc, demote spam).
- Distributed search:
  - Sharding: shard by doc ID (hash-based, range-based), shard size (50M doc per shard), replica count (1 primary + 2 replica).
  - Query execution: scatter-gather (coordinator → shard → merge), query rewrite (expand synonym, boost field), result merge (sort by score, top-k).
  - Caching: query cache (cache result cho frequent query), filter cache (cache filter result — term filter, range filter), node cache (cache frequently accessed doc).
  - Near-real-time (NRT): refresh interval (1 giây), translog (write-ahead log cho durability), flush (translog → segment).
- Search quality:
  - Recall vs precision: recall (percentage of relevant doc retrieved), precision (percentage of retrieved doc relevant), trade-off (increase recall → decrease precision).
  - Evaluation metric: NDCG (Normalized Discounted Cumulative Gain), MAP (Mean Average Precision), precision@k, recall@k.
  - Relevance judgment: human labeling (gold set), synthetic judgment (click data, user behavior), evaluation framework (Elasticsearch Evaluate API).

**Dự án thực hành**
- Lab 77.1: Build Inverted Index từ đầu (Python/Java, 90–120 phút) — implement inverted index: tokenizer (whitespace + lowercase), posting list (doc ID, TF, position), compression (varint), query engine (boolean query: AND, OR, NOT), ranking (BM25). Test: index 1M document, query latency < 50ms p95, recall@10 ≥ 80% (compare với ground truth).
- Lab 77.2: Distributed Search với Elasticsearch (Elasticsearch + Python, 60 phút) — deploy Elasticsearch cluster (3 node), index 10M document, config sharding (5 shard, 1 replica), custom analyzer (Vietnamese tokenizer), custom ranking (BM25 + boost field), benchmark: index throughput (doc/s), query latency (p50, p95, p99), search quality (NDCG@10).
- Lab 77.3: Learning-to-Rank cho Search Relevance (Python + Elasticsearch, 60–90 phút) — extract feature (BM25 score, doc age, click count, page rank), train LambdaMART model (XGBoost), deploy model (Elasticsearch learning-to-rank plugin), A/B test (baseline BM25 vs LTR model), evaluate (NDCG@10, precision@5).

**Tiêu chí đánh giá**
- Inverted index: index 1M document < 60 giây, query latency < 50ms p95, recall@10 ≥ 80% (ground truth test), compression ratio ≥ 5x (raw posting list vs compressed).
- Distributed search: index throughput ≥ 10000 doc/s, query latency p95 < 100ms, search quality NDCG@10 ≥ 0.7 (compare với ground truth), cluster health xanh (0 unassigned shard).
- Learning-to-rank: LTR model improve NDCG@10 ≥ 10% so với baseline BM25 (số liệu thật), model inference latency < 10ms, A/B test result statistically significant (p-value < 0.05).

---

# Stage 7 Extension — Module AI Engineering & Durable Execution (Bài 78–81)

> **Prerequisite chain:** Bài 77 (Search Systems Internals — stage-05) → **78 → 79 → 80 → 81**. Học 77 trước để có nền inverted index/ranking (đầu vào của RAG), rồi 78 (RAG production: ingestion, retrieval, ranking, evaluation pipeline), 79 (LLM evals & cost engineering: golden set, LLM-as-judge, token cost budget), 80 (AI-assisted development workflow: agent-driven coding, review gates, guardrails), 81 (durable execution engines: workflow orchestration, replay, exactly-once side effects) — đúng thứ tự từ retrieval → đo lường & chi phí → quy trình phát triển → vận hành dài hạn. File bài học: `lessons/stage-07/lesson_78.html` … `lesson_81.html`.

## Bài 78: RAG Production Stack — Ingestion, Retrieval, Ranking, Evaluation Pipeline

**Mục tiêu học tập**
- Thiết kế RAG pipeline production-grade end-to-end: ingestion (parse → chunk → embed → index), retrieval (hybrid search: BM25 + vector), reranking, generation với citation — biết bottleneck và failure mode từng bước.
- Implement chunking strategy đúng: semantic chunking vs fixed-size, overlap, metadata retention — hiểu tại sao chunking sai làm quality sụp dù model tốt.
- Xây dựng hybrid retrieval: dense vector search + sparse BM25 (learned sparse như SPLADE), score fusion (RRF — Reciprocal Rank Fusion), cross-encoder reranking.
- Đánh giá RAG bằng offline metrics: retrieval (recall@k, MRR, NDCG), generation (faithfulness, answer relevance, citation correctness) — tách lỗi retrieval khỏi lỗi generation.
- Nhận diện và tránh các bẫy: stale index (data đổi nhưng không re-embed), chunk boundary artifacts, embedding drift khi đổi model, evaluation trên data train (contamination), cost blowup khi retrieval top-k quá lớn.

**Khái niệm chính**
- Ingestion pipeline: document parsing (PDF/HTML/DOCX → clean text), chunking (fixed-size 512 token + overlap 50, semantic chunking theo embedding similarity), metadata (source, timestamp, ACL), embedding (batch, dimension, model choice), index (vector DB: pgvector, Qdrant, Milvus; hybrid: OpenSearch/BM25 + vector).
- Retrieval: dense (cosine/dot similarity), sparse (BM25 term scoring), hybrid + RRF (k=60 typical), query rewriting (HyDE, multi-query), metadata filter (ACL, time range trước khi search).
- Reranking: cross-encoder (ms-marco-MiniLM) chấm (query, doc) pair — chính xác hơn bi-encoder nhưng chậm → chỉ rerank top-20 → top-5.
- Generation: context assembly (source order, dedup), prompt với citation instruction, groundedness check (mỗi claim trích được chunk nào).
- Evaluation: retrieval metrics (recall@k với gold relevant docs), RAGAS-style (faithfulness = claim-supported-by-context ratio, answer relevance), golden set (100–500 câu hỏi thật + expected source).

**Dự án thực hành**
- Lab 78.1: RAG Pipeline từ đầu (Python, 90–120 phút) — build ingestion (PDF → chunk → embed → vector store), retrieval (hybrid BM25 + vector + RRF), generation với citation. Dataset: 1000 document. Test: recall@5 ≥ 70% trên gold set 100 câu, mỗi answer kèm source chunk ID.
- Lab 78.2: RAG Evaluation Harness (Python, 60 phút) — build eval pipeline: golden set 100 câu (câu trả lời + expected source), tính retrieval metrics (recall@k, MRR), generation metrics (faithfulness qua LLM-as-judge), regression gate (quality giảm > 5% → fail CI).
- Lab 78.3: Chunking & Reranking A/B (Python, 60 phút) — so sánh chunking strategy (fixed 512 vs semantic) và reranking (top-k=20 → cross-encoder) trên cùng eval set; viết memo chọn strategy với số liệu (recall, latency p95, cost/query).

**Tiêu chí đánh giá**
- Retrieval: recall@5 ≥ 70%, MRR ≥ 0.6 trên golden set (số liệu thật, không manual claim).
- Groundedness: faithfulness ≥ 85% (mỗi answer claim trích được context), 0 answer bịa nguồn không tồn tại.
- Regression gate: eval chạy trong CI, fail khi quality giảm > 5% so với baseline; p95 latency retrieval < 500ms.

## Bài 79: LLM Evals & Cost Engineering — Golden Set, LLM-as-Judge, Token Budgets

**Mục tiêu học tập**
- Thiết kế eval strategy cho LLM application: offline (golden set, deterministic checks) + online (A/B, human feedback) — biết eval nào trả lời câu hỏi nào.
- Implement LLM-as-judge đúng cách: rubric-based grading, pairwise comparison, calibration với human labels — biết bias (self-preference, position bias) và cách mitigate.
- Quản lý cost engineering: token accounting (input/output/cache), cost per feature, budget alerting, cost-quality trade-off (model tiering: small model cho easy case).
- Thiết kế CI/CD cho LLM: eval gate trước khi deploy, drift detection (output distribution), prompt versioning — tránh regression âm thầm.
- Nhận diện và tránh các bẫy: eval contamination (test set rò vào prompt), judge agrees với mọi thứ (lenient bias), optimize metric sai (Goodhart), cache sai (stale cache trả lời cũ cho query mới).

**Khái niệm chính**
- Eval taxonomy: deterministic (regex, JSON schema, exact match, unit test) → cheap, deterministic nhưng chỉ check format; model-based (LLM-as-judge, embedding similarity) → check semantic nhưng có noise; human (pairwise, rubric) → gold standard nhưng đắt.
- Golden set design: stratified sampling (mỗi intent/category), adversarial cases (edge, ambiguous), versioned (golden set v1 → v2), contamination check (không để golden set vào few-shot prompt).
- LLM-as-judge: rubric (0–4 scale với anchor mô tả mỗi level), pairwise (A/B so sánh — reliable hơn absolute score), calibration (judge vs human agreement ≥ 80% thì tin judge), bias mitigation (swap position, hide model name, multiple judges).
- Cost engineering: token counting (tiktoken/usage API), cost = input_tokens × price_in + output_tokens × price_out; caching (prefix cache giảm input cost 50–90%), model tiering (routing easy query sang small model), prompt compression (remove few-shot khi không cần).
- CI/CD: eval gate (chạy golden set trước deploy, fail nếu regression > threshold), canary (5% traffic với new prompt, monitor judge score + cost), prompt versioning (treat prompt như code: review, version, rollback).

**Dự án thực hành**
- Lab 79.1: Eval Suite cho LLM Feature (Python, 90 phút) — build eval: deterministic checks (JSON schema, citation format) + LLM-as-judge (rubric-based, 0–4) trên golden set 200 câu; calibration: so judge với human label 50 câu, tính agreement (≥ 80%).
- Lab 79.2: Cost Dashboard & Model Tiering (Python, 60 phút) — instrument token usage per request, build cost dashboard (cost per feature, per model, trend), implement model tiering (rule-based routing: simple → small model), verify: cost giảm ≥ 40% với quality drop < 3% (eval score).
- Lab 79.3: Eval Gate trong CI (Python + GitHub Actions, 45–60 phút) — chạy eval suite trong CI trước merge; fail PR nếu quality giảm > 5% hoặc cost tăng > 20%; prompt versioning (git-based, diff rõ ràng).

**Tiêu chí đánh giá**
- Eval quality: judge-human agreement ≥ 80% (calibration report), golden set stratified (mỗi category ≥ 10 câu), deterministic checks bắt được 100% format error.
- Cost: dashboard show cost per feature/model, cost alert khi budget vượt 80%, model tiering giảm cost ≥ 40% với quality drop < 3% (số liệu eval).
- CI gate: eval chạy < 10 phút trong CI, fail đúng khi cố tình regression (test với prompt xấu), 0 false-negative trên 10 PR thật.

## Bài 80: AI-assisted Development Workflow — Agent-Driven Coding, Review Gates, Guardrails

**Mục tiêu học tập**
- Thiết kế workflow development có AI assist (Copilot/Cursor/agent): khi nào dùng AI, khi nào không — biết risk (hallucination, security, dependency poisoning).
- Implement review gates: human-in-the-loop cho critical change, automated checks (test, lint, security scan) — không approve blind AI-generated code.
- Xây dựng guardrails: sandbox execution, permission model (tool allowlist), prompt injection defense (untrusted input), audit trail (AI quyết định gì, ai approve).
- Đo lường productivity thật: DORA-style metrics với AI (PR throughput, cycle time, defect rate) — không dựa vào cảm giác "nhanh hơn".
- Nhận diện và tránh các bẫy: AI-generated code pass test nhưng sai business logic, dependency hallucination (package không tồn tại), copy-paste vulnerability (AI gợi ý code có CVE), over-reliance (mất skill đọc code).

**Khái niệm chính**
- Workflow tiers: autocomplete (suggest inline) → chat (hỏi/đáp) → agent (autonomous multi-step: read repo, edit, run test) — risk tăng theo tier, cần gate chặt hơn.
- Review gates: AI-generated PR → mandatory human review (không self-approve), critical path (auth, payment, data migration) → 2 reviewer + extra test coverage; automated: test suite, SAST, dependency scan.
- Guardrails: sandbox (agent chạy trong container, network policy), permission (tool allowlist: read/write specific path, không rm -rf), prompt injection defense (untrusted content → treat as data không phải instruction), audit log (AI prompt, diff, reviewer decision).
- Productivity measurement: throughput (PR/week), cycle time (commit → merge), defect rate (bug per PR), review latency — so sánh pre/post AI với cùng team; qualitative: code comprehension (reviewer hiểu code không).
- Skill preservation: mandatory "explain this code" step, pair programming với AI (driver = human, AI = navigator), rotation (một tuần không AI để giữ skill).

**Dự án thực hành**
- Lab 80.1: AI-assisted PR Workflow (Git + CI, 60 phút) — thiết kế workflow: AI generate → human review checklist (correctness, security, business logic) → automated gates (test, lint, SAST) → merge; measure: PR throughput, review time, defect rate trước/sau 2 tuần.
- Lab 80.2: Prompt Injection Test Suite (Python, 45–60 phút) — viết test cases cho prompt injection (untrusted input cố gắng override system prompt), implement defense (input sanitization, output validation), verify: 0 successful injection qua 100 test case.
- Lab 80.3: AI Code Audit (review, 60 phút) — lấy 10 AI-generated PR thật, audit: security (CVE, injection), correctness (business logic), dependency (hallucinated package); viết report: % code pass review, common failure mode, recommendation cho workflow.

**Tiêu chí đánh giá**
- Workflow: 100% AI-generated PR qua human review (0 self-merge), automated gates bắt được ≥ 90% defect (test với seeded bug), audit log đầy đủ (prompt, diff, reviewer).
- Guardrails: prompt injection test pass 100% (0 bypass), sandbox chặn được destructive action (test với rm/network attempt), permission model least-privilege (agent không có access ngoài scope).
- Measurement: dashboard show 4 metrics (throughput, cycle time, defect rate, review latency), so sánh pre/post với statistical significance, qualitative report từ team (≥ 80% cho "hiểu code AI-generated").

## Bài 81: Durable Execution Engines — Workflow Orchestration, Replay, Exactly-once Side Effects

**Mục tiêu học tập**
- Hiểu durable execution: tại sao long-running workflow cần state machine (không phải code chạy 3 ngày không restart) — crash giữa chừng thì sao.
- Phân biệt orchestration model: workflow engine (Temporal, Cadence, AWS Step Functions) vs queue-based (Celery, BullMQ) vs choreography (event-driven) — biết khi nào chọn cái nào.
- Implement durable workflow: activity retry with backoff, timeout hierarchy (start-to-close, schedule-to-close), signal/query (human approval giữa workflow), saga (compensating transaction).
- Xử lý exactly-once side effects: idempotency key, outbox pattern, dual-write problem — hiểu tại sao exactly-once delivery không tồn tại nhưng exactly-once effect thì có.
- Nhận diện và tránh các bẫy: non-idempotent activity (retry tạo duplicate order), workflow versioning (đổi code khi workflow đang chạy), long-running transaction giữ lock, missing timeout (workflow treo vĩnh viễn).

**Khái niệm chính**
- Durable execution model: workflow = deterministic state machine (event-sourced: append event → replay → state), activity = side effect (non-deterministic, external call), worker = execute activity, persist result.
- Temporal/Cadence concepts: workflow (code như state machine), activity (retry policy, heartbeat), task queue, workflow ID (idempotency), continue-as-new (tránh event history quá lớn).
- Retry & timeout: retry policy (max attempts, backoff coefficient, non-retryable error), timeout hierarchy (schedule-to-start → start-to-close → heartbeat → schedule-to-close), circuit breaker tích hợp.
- Saga pattern: distributed transaction qua compensating action (order → payment → inventory; fail ở inventory → compensate payment → compensate order), orchestration-based (central saga coordinator) vs choreography (events).
- Exactly-once effects: idempotency key (client generate, server dedup), outbox pattern (transaction DB + event publish atomic), inbox pattern (consumer dedup), dual-write problem (DB + cache/queue không atomic → outbox giải quyết).
- Versioning: workflow versioning (patch với getVersion để handle incompatible change), migration strategy (run old workflow đến completion, new workflow cho instance mới).

**Dự án thực hành**
- Lab 81.1: Durable Workflow với Temporal (Python/Go, 90–120 phút) — implement order workflow: reserve inventory → process payment → ship; activity có retry (3 attempts, exponential backoff), timeout (payment 30s), signal (human approval cho order > $1000). Test: kill worker giữa chừng → workflow resume đúng (không duplicate order).
- Lab 81.2: Idempotency & Outbox (TypeScript/PostgreSQL, 60 phút) — build payment API với idempotency key (dedup duplicate request), outbox pattern (transaction + event publish atomic), consumer với inbox dedup. Test: send duplicate request → 1 side effect; kill giữa transaction → không duplicate event.
- Lab 81.3: Saga Compensation (Java/Go, 60 phút) — implement saga cho order flow (reserve → payment → ship) với compensating action; inject failure ở từng step, verify: state nhất quán (không order بدون payment), compensation chạy đúng thứ tự ngược.

**Tiêu chí đánh giá**
- Durability: kill worker 3 lần giữa workflow → 0 duplicate side effect, workflow hoàn thành đúng state (test với order workflow).
- Idempotency: 1000 duplicate request → 1 side effect (dedup rate 100%), outbox: 0 lost event qua 1000 transaction với fault injection.
- Saga: compensation chạy đúng khi fail ở mỗi step (3 test case), state nhất quán sau compensation (DB check: không có order orphan), workflow history < 10000 events (continue-as-new nếu vượt).

---

## Đánh giá tổng thể (Program-level)

| Hạng mục | Trọng số | Hình thức |
|---|---|---|
| Lab & dự án từng bài (81 bài) | 50% | Chạy đúng + writeup |
| 4 Checkpoint (A, B, C, Final) | 20% | Bài kiểm tra + thiết kế |
| Capstone (Bài 50) | 20% | Panel defense |
| Peer review & ADR/tech note | 10% | Số lượng & chất lượng |

**Ngưỡng hoàn thành:** ≥ 70% tổng điểm, 100% lab bắt buộc, không qua được Final nếu thiếu ≥ 3 checkpoint.

**Answer keys:** Đáp án chi tiết cho tất cả 81 bài lab và assessment nằm trong thư mục `/answers/` (file `lesson_01.md` đến `lesson_81.md` — bài 63–71 dùng answer key inline trong lesson). Self-learner có thể tự chấm bằng cách so sánh kết quả với answer key, đọc giải thích trade-off, và hiểu tại sao decision đó đúng.

*Xem lộ trình, sơ đồ tiên quyết và thời gian: [curriculum-map.md](./curriculum-map.md)*
*Xem báo cáo audit curriculum: [CURRICULUM_AUDIT.md](../CURRICULUM_AUDIT.md)*
