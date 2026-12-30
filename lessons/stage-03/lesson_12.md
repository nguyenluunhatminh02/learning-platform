# Lesson 12 — GraphQL vs REST: Cuộc Chiến Kiến Trúc API — Chọn Gì, Khi Nào và Trade-offs Thực Tế

> **Stage 03 | API Design | Bài 12**
> Bài trước: `stage-03/lesson_11` — RESTful API Design Principles and Best Practices
> Bài sau: `stage-03/lesson_13` — API Versioning Strategies and Migration
> Ngôn ngữ code: **Java 17 (Spring Boot 3)** và **TypeScript (Apollo Server 4)**

---

## PART 1 – Learning Objectives

**Tên bài:** "GraphQL vs REST: Cuộc Chiến Kiến Trúc API — Chọn Gì, Khi Nào và Trade-offs Thực Tế"

**Module:** Stage 3 — API Design, Lesson 12 (đứng sau RESTful API Design, trước API Versioning).

**Objectives** — sau bài này bạn có thể trả lời được:

1. Bản chất mỗi kiến trúc ở mức wire protocol: REST là gì (resources, stateless, uniform interface — 6 constraint của Fielding), GraphQL là gì (query language, type system/SDL, execution engine).
2. *Tại sao* GraphQL ra đời: over-fetching / under-fetching / N+1 ở REST khi phục vụ frontend đa client.
3. Đọc và so sánh được **data flow, caching model, error model, versioning model** của hai bên — không phải theo mức slogan mà theo mức mechanism.
4. Quyết định được theo context (không theo hype): dùng REST hay GraphQL cho API của mình, và giải thích trade-off bằng ngôn ngữ kỹ thuật có bằng chứng.
5. Nhận diện được rủi ro production của cả hai: N+1 query, query complexity/depth attack, cache hit ratio sụt, monitoring "im lặng" vì luôn HTTP 200, schema evolution.

**Prerequisites:** Lesson 11 (RESTful API Design Principles and Best Practices — dùng lại toàn bộ vocabulary: resources, idempotency, status codes, HATEOAS, pagination); kiến thức HTTP, JSON, dependency injection cơ bản; đọc sơ qua [GraphQL spec](https://spec.graphql.org/) (chỉ phần "Query" và "Type System").

**Estimated time:** 90–120 phút (đọc + chạy code + 3 lab).

**Liên hệ bài trước/sau:** Bài trước (lesson_11) dạy thiết kế REST API *đúng chuẩn*; bài này so sánh REST với GraphQL và dạy cách *chọn* — cùng một problem domain, hai contract model. Bài sau (lesson_13) mở rộng sang versioning/migration: chính là "bước tiếp theo" khi bạn đổi kiến trúc hoặc khi quyết định chọn sai cần điều chỉnh dần. Lưu ý: GraphQL cũng cần governance về schema evolution — nên lesson_13 áp dụng cho cả hai phía.

---

## PART 2 – Problem First

### Tình huống production

E-commerce **ShopFast** có 3 client dùng chung 1 backend:

| Client | Màn hình | Dữ liệu cần |
|---|---|---|
| Mobile app | Product Detail | product + 5 reviews + 3 related products + stock (nested) |
| Web app | Product List | list có filter/sort/pagination, chỉ `name`, `price`, `image` |
| Partner B2B | Integration | chỉ `price` + `stock`, **không** cần reviews |

**Với REST** (bài 11 vừa học):

- `GET /api/v1/products/{id}` trả **full** product (product + reviews + related + stock) → partner nhận ~12KB trong đó ~10KB không dùng (**over-fetching**).
- Web list cần `stock` riêng nên phải gọi thêm `GET /products/{id}/stock` → 2 round-trips (**under-fetching**).
- Mobile 1 lần gọi nhưng nhận đủ field mà UI không hiển thị.

**Với GraphQL:** 1 schema duy nhất, mỗi client viết query đúng shape mình cần:

```graphql
# Partner — khoảng 200 bytes
{ product(id: "123") { price stock { available } } }

# Mobile — đúng 5 reviews, 3 related
{ product(id: "123") {
    name price
    reviews(first: 5) { rating author { name } }
    related(first: 3) { id name price }
    stock { available }
} }
```

### Mở vấn đề kỹ thuật sâu hơn (dừng ở đây thì vẫn là hype)

Nếu chỉ nói "GraphQL linh hoạt hơn" thì bài học kết thúc sai chỗ. Câu hỏi thật:

1. **Caching:** REST có HTTP caching gần như free (`ETag`, `Cache-Control`, CDN, browser cache). GraphQL thường là `POST /graphql` — CDN không cache POST. Vậy cache thế nào? (Persisted queries + GET, field-level `@cacheControl`, APQ — xem PART 5/8.)
2. **Query tùy ý:** attacker gửi query lồng 10.000 cấp, hoặc fanout `first: 100000` — server CPU/DB sập. **Ai kiểm soát cost của một query?** (depth limit, complexity budget — Lab 2.)
3. **Error model:** REST trả HTTP status code quen thuộc; GraphQL spec cho phép trả HTTP 200 kèm `errors[]`. Alert của team dựa trên `status >= 500` sẽ **im lặng** dù error rate 3%.
4. **Ai sở hữu contract?** REST: server quyết định response shape (DTO). GraphQL: client quyết định shape, server quyết định *schema*. Mọi khác biệt còn lại gần như suy ra từ trục này.

### Câu hỏi mở dẫn vào bài

> "Nếu team bạn phải phục vụ 3 client với ngân sách 2 kỹ sư, bạn chọn kiến trúc nào — và **điều kiện nào khiến câu trả lời đổi chiều**?"

Đó là câu hỏi của Staff Engineer, không phải của Junior. Cả bài này là cách trả lời nó bằng bằng chứng.

---

## PART 3 – Runnable Code First

Hai block song song **cùng domain Product/Review/Stock** để so sánh apples-to-apples.

### A. REST baseline (Java 17 + Spring Boot 3)

```java
package com.shopfast.api;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class ProductController {

    private final ProductService service;

    // Full detail: product + reviews + related + stock — MỌI client nhận cùng shape
    @GetMapping("/products/{id}")
    public ProductDetailDto getProduct(@PathVariable Long id) {
        return service.getProductDetail(id);
    }

    // List: chỉ summary, nhưng KHÔNG có stock → web phải gọi thêm endpoint
    @GetMapping("/products")
    public Page<ProductSummaryDto> list(
            @RequestParam(required = false) String category,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return service.list(category, PageRequest.of(page, Math.min(size, 100)));
    }

    // Stock tách riêng → under-fetching với web list
    @GetMapping("/products/{id}/stock")
    public StockDto stock(@PathVariable Long id) {
        return service.getStock(id);
    }
}
```

**Cách chạy:**

```bash
./mvnw spring-boot:run
curl -s localhost:8080/api/v1/products/123 | jq
curl -s -o /dev/null -w "bytes=%{size_download}\n" localhost:8080/api/v1/products/123
```

**Expected output** (shape cố định, kể cả partner không dùng reviews):

```json
{
  "id": 123,
  "name": "Tai nghe Bluetooth X100",
  "price": 1290000,
  "description": "...",          // 4KB text — partner KHÔNG đọc
  "images": ["...", "..."],      // 5 URLs — partner KHÔNG dùng
  "reviews": [ /* 5 review, ~6KB */ ],
  "related": [ /* 3 product, ~2KB */ ],
  "stock": { "available": 42, "warehouse": "HN" }
}
```

Đo bằng `size_download`: partner nhận ~12.000 bytes, thực sự dùng ~2.000 bytes.

**Kiểm tra:** gọi 3 endpoint cho 3 client, **đếm round-trips**: mobile = 1 (nhưng wasted bytes), web list + stock = 2 (waterfall nếu stock phụ thuộc id list), partner = 1 (wasted ~10KB).

### B. GraphQL equivalent (TypeScript + Apollo Server 4)

**Schema (SDL):**

```graphql
type Query {
  product(id: ID!): Product
  products(category: String, first: Int = 20, after: String): ProductConnection!
}

type Product {
  id: ID!
  name: String!
  price: Float!
  reviews(first: Int = 10): [Review!]!
  related(first: Int = 4): [Product!]!
  stock: Stock!
}

type Review { rating: Int!, comment: String!, author: Author! }
type Author { name: String! }
type Stock { available: Int!, warehouse: String! }

type ProductConnection { edges: [ProductEdge!]!, pageInfo: PageInfo! }
type ProductEdge { node: Product!, cursor: String! }
type PageInfo { hasNextPage: Boolean!, endCursor: String }
```

**Server + resolver chống N+1 bằng DataLoader:**

```typescript
import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';
import DataLoader from 'dataloader';

const typeDefs = `#graphql
  type Query { product(id: ID!): Product }
  type Product { id: ID!, name: String!, price: Float!,
    reviews(first: Int = 10): [Review!]!, stock: Stock! }
  type Review { rating: Int! }
  type Stock { available: Int! }
`;

// Batch loader: gộp N key trong 1 tick thành 1 query duy nhất
const productLoader = new DataLoader<string, ProductRow>(
  async (ids) => batchGetProducts([...ids]) // SELECT * FROM products WHERE id IN (...)
);

const resolvers = {
  Query: {
    product: (_: unknown, args: { id: string }) => productLoader.load(args.id),
  },
  Product: {
    reviews: async (p: ProductRow, args: { first: number }) =>
      db.query('SELECT rating FROM reviews WHERE product_id = $1 LIMIT $2', [p.id, args.first]),
    stock: async (p: ProductRow) =>
      db.query('SELECT available FROM stock WHERE product_id = $1', [p.id]),
  },
};

const server = new ApolloServer({ typeDefs, resolvers });
const { url } = await startStandaloneServer(server, { port: 4000 });
console.log(`🚀 GraphQL ready at ${url}`);
```

**Cách chạy:**

```bash
npm install @apollo/server graphql dataloader
npm run dev
curl -s localhost:4000/graphql -H 'content-type: application/json' \
  -d '{"query":"{ product(id:\"123\") { name price reviews(first:5){ rating } stock { available } } }"}'
```

**Expected output — đúng bằng query, không hơn không kém:**

```json
{
  "data": {
    "product": {
      "name": "Tai nghe Bluetooth X100",
      "price": 1290000,
      "reviews": [{ "rating": 5 }, { "rating": 4 }, { "rating": 5 }, { "rating": 3 }, { "rating": 5 }],
      "stock": { "available": 42 }
    }
  }
}
```

Partner chỉ viết `{ product(id:"123"){ price stock { available } } }` → response ~200 bytes.

**Kiểm tra:** ① đếm bytes response của 3 client; ② bật query logging / `extensions.tracing` để thấy resolver graph; ③ chạy query lồng sâu (Lab 2) để thấy lỗi `MaxQueryDepth` / `QUERY_TOO_DEEP`.

### C. Đo lường đối chiếu (bằng chứng cho mọi claim trong bài)

```bash
# REST: đo bytes + round-trips
for ep in "products/123" "products?category=audio" "products/123/stock"; do
  curl -s -o /dev/null -w "$ep → %{size_download}B %{time_total}s\n" "localhost:8080/api/v1/$ep"
done

# GraphQL: đo bytes từng profile + số query DB (bật query log)
curl -s -o /dev/null -w "partner → %{size_download}B\n" localhost:4000/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ product(id:\"123\"){ price stock { available } } }"}'
```

Ba chỉ số cần ghi lại cho mọi so sánh: **số round-trips**, **bytes response**, **số query DB** (Spring: `spring.jpa.show-sql=true`; Node: log `pg_stat_statements` hoặc counter trong repository). Không có 3 con số này thì mọi claim "GraphQL nhanh hơn" chỉ là cảm nhận.

---

## PART 4 – First Principles Explanation

### REST bản chất

REST (Roy Fielding, dissertation 2000) là **kiến trúc dựa trên 6 constraint**: client-server, stateless, cacheable, uniform interface, layered system, và code-on-demand (optional). Ý nghĩa từng constraint:

- **Stateless**: mỗi request mang đủ thông tin; server không nhớ session → dễ scale ngang, nhưng mỗi lần gọi phải truyền auth/token.
- **Cacheable**: response phải tự khai báo mình cache được hay không (`Cache-Control`, `ETag`, `Last-Modified`) → giảm tải nhưng sinh ra bài toán invalidation.
- **Uniform interface**: resource nhận dạng bằng URI, thao tác qua HTTP verbs, self-descriptive messages (metadata), HATEOAS (optional) → client evolve được bằng cách follow links.
- **Giả định cốt lõi**: *resource có boundary ổn định, và server biết trước client cần gì* (nên server đóng gói DTO). Giả định này chính là thứ bị frontend đa client phá vỡ.

### GraphQL bản chất

GraphQL (Facebook, 2015; [graphql.org](https://graphql.org/)) không phải giao thức thay HTTP mà là **query language + type system thống nhất**:

1. Server expose **1 schema** (SDL — Schema Definition Language) làm contract tĩnh.
2. Client gửi **query = tree**; shape của response **trùng khít** với shape của query.
3. **Execution engine** duyệt tree theo từng field, gọi **resolver per-field**, gom kết quả thành `{ data, errors }`.

**Giả định cốt lõi**: *dữ liệu có quan hệ graph, schema là contract tĩnh, và server chịu được cost của query tùy ý* — giả định thứ ba là nơi mọi failure scenario trong PART 8 sinh ra.

### Lifecycle & data flow

**REST:** route → middleware (auth, rate limit, tracing) → controller → service → serialize theo **DTO cố định** → HTTP response với status code. *Response shape do server quyết định.*

**GraphQL:** parse query → **AST** → **validate against schema** (introspection/known types) → **plan execution** (field-level parallelism) → resolvers (DataLoader batching) → merge → response `{ data, errors }`. *Shape do client quyết định; server quyết định ranh giới schema.*

### Memory / Performance

- **REST**: cache ở browser/CDN/proxy gần như free; response predict, CPU serialize thấp; cost chính là **bandwidth thừa** và **round-trips** khi resource lồng nhau.
- **GraphQL**: CPU phía server tăng (parse + validate + plan mỗi request), query cost khó predict → cần cost analysis; benefit: **bandwidth tối ưu**, **ít round-trip**, và BFF có thể bỏ qua nếu client tự chọn field.

### Trade-off cốt lõi

> **Ai kiểm soát contract?** Server (REST) hay client (GraphQL)?

Mọi khác biệt sau — caching, error, versioning, testing, team organization — đều suy ra từ trục này. Giả định bị vi phạm (cache predictability, response predictability) chuyển thẳng sang PART 8.

---

## PART 5 – Deep Technical Exploration

### Architecture

- **REST**: resource-oriented; có thể thêm HATEOAS; đằng sau là API gateway / **Backend-for-Frontend (BFF)** khi nhiều client. Routing bằng radix/trie; HTTP/2 multiplexing giảm effective round-trip; ETag = hash của representation để compare cheap.
- **GraphQL**: single endpoint (`POST /graphql`, đôi khi `GET ?query=`); **schema registry** (Apollo Studio, Hive, GraphOS); **gateway/federation** (Apollo Federation, Apollo Router, GraphQL Mesh) để nhiều team sở hữu subgraph; **persisted queries** (APQ — Automatic Persisted Queries) để client chỉ gửi hash query.

### Algorithms & data structures

- **Query execution**: tree traversal; các field cùng depth chạy **parallel** (Promise.all / async); mỗi field một resolver.
- **DataLoader = micro-batching**: gom mọi key load() trong cùng 1 tick event loop thành 1 batch call duy nhất → chống **N+1**. Cấu trúc: Map<key, Promise> + queue batch.
- **Query cost analysis**: cost≈ depth × fanout. Thư viện kinh điển: `graphql-depth-limit` (chặn depth), `graphql-cost-analysis` (mỗi field cost 1, list cost × `first`).
- **REST**: HTTP caching bằng metadata; invalidation khó nhưng hit ratio cao khi URL ổn định.

### Concurrency

Cả hai đều concurrent theo request. GraphQL thêm **parallelism per-field**, nhưng resolver *không tự biết batching* — nếu không dùng DataLoader, 50 products × 2 field = 100 query DB (N+1). Batching window của DataLoader có thể tạo **stale read** nếu có write race giữa các batch.

### Failure handling

- **REST**: HTTP status (4xx/5xx), `application/problem+json` (RFC 9457), retry theo idempotency, circuit breaker theo endpoint.
- **GraphQL**: **partial success** — `data` có thể null từng field, `errors[]` kèm `path` và `extensions.code` (`BAD_USER_INPUT`, `UNAUTHENTICATED`, `INTERNAL_SERVER_ERROR`); top-level HTTP thường 200 → client **bắt buộc** có convention xử lý `errors[]` (Apollo error link, `errorPolicy`).

### Scalability

- REST: scale stateless + cache layers (CDN → proxy → app).
- GraphQL cần: **persisted queries** (chặn query tùy ý), **rate limiting theo complexity** thay vì request count, caching tại field level (`@cacheControl`, CDN với `GET ?extensions.persistedQuery`), và **N+1 là kẻ thù số 1**.

### Security surface

- **GraphQL**: introspection leak schema → tắt ở production; **query depth/complexity attack**; **batching attack** (một mảng nhiều query qua aliases để vượt rate limit); mutation không idempotent → cần idempotency key như REST POST.
- **REST** (ôn lại lesson 11): mass assignment, verbose error leak stacktrace, version sprawl.

### Sơ đồ sẽ vẽ ở PART 6

1. `sequenceDiagram` — REST: Client → CDN → Gateway → Service → DB (nhấn cache hit).
2. `sequenceDiagram` — GraphQL: Query → Parse/Validate → Resolver plan (DataLoader) → DB → Assemble `{data, errors}`.
3. `graph TD` — Microservices + BFF/Federation: 3 clients → REST BFF (partner) + GraphQL gateway (mobile/web) → services.
4. `graph LR` — Decision flow: client diversity / data shape / caching requirement → REST / GraphQL / hybrid.

---

## PART 6 – Visual Explanation

### Sơ đồ 1 — Round-trip: REST 3 calls vs GraphQL 1 call (product detail page)

```mermaid
sequenceDiagram
    participant M as Mobile App
    participant CDN as CDN/Edge
    participant API as API Gateway
    participant SVC as Product Service
    participant DB as Database

    rect rgb(255, 240, 240)
    Note over M,DB: REST — waterfall 3 round-trips (khi resource lồng nhau chưa gộp)
    M->>CDN: GET /products/123 (miss)
    CDN->>API: GET /products/123
    API->>SVC: load product
    SVC->>DB: SELECT product JOIN reviews
    DB-->>M: 200 OK, 12KB (chỉ 4KB dùng)
    M->>CDN: GET /products/123/related
    CDN-->>M: 200 OK, 3KB
    M->>CDN: GET /products/123/stock
    CDN-->>M: 200 OK, 200B
    Note over M,DB: 3 RTT × latency Mạng = bottleneck mobile 4G
    end

    rect rgb(240, 255, 240)
    Note over M,DB: GraphQL — 1 round-trip, response đúng shape
    M->>API: POST /graphql {product{reviews related stock}}
    API->>SVC: validate → plan → resolvers (DataLoader batch)
    SVC->>DB: 3 batched queries (IN-list)
    DB-->>M: 200 OK {data: ...}, ~5KB đúng ý mobile
    Note over M,DB: 1 RTT; bottleneck chuyển sang CPU server + DB batch
    end
```

**Caption:** Ở REST, bottleneck của mobile là **số round-trip × RTT** (waterfall); ở GraphQL, bottleneck chuyển sang **parse/validate + số query DB** — nếu viết resolver đúng (DataLoader) thì 1 RTT thắng. CDN cache hit ở REST là lợi thế ẩn: nếu product ít đổi, request 2 và 3 có thể served từ edge mà không chạm origin.

### Sơ đồ 2 — Query tree → execution plan → DB queries (trước/sau DataLoader)

```mermaid
graph TD
    Q[query products { name reviews rating stock }] --> V[Parse → AST → Validate against schema]
    V --> P[Execution plan: field-level parallel]
    P --> R1[Resolver: products]
    P --> R2[Resolver: reviews per item]
    P --> R3[Resolver: stock per item]
    R1 --> DB1[(DB: 1 query)]
    R2 -->|KHÔNG DataLoader| DBN[(N+1: 20 queries)]
    R2 -->|CÓ DataLoader| DBB[(1 batched IN query)]
    R3 -->|KHÔNG DataLoader| DBM[(N+1: 20 queries)]
    R3 -->|CÓ DataLoader| DBC[(1 batched IN query)]
    DB1 --> ASM[Assemble { data, errors }]
    DBN --> ASM
    DBB --> ASM
    DBM --> ASM
    DBC --> ASM
```

**Caption:** Cùng 1 query, 20 sản phẩm: **trước** DataLoader → 1 + 20 + 20 = 41 query DB (DB CPU spike khi list page); **sau** → 1 + 1 + 1 = 3 query. Bottleneck N+1 nằm ở resolver layer, không nằm ở network — đó là lý do "GraphQL chậm" thường thực ra là "resolver không batching".

### Sơ đồ 3 — So sánh kiến trúc theo layer (HTML/CSS)

```html
<div class="arch-compare">
  <table>
    <tr><th>Layer</th><th>REST</th><th>GraphQL</th></tr>
    <tr><td>Client</td><td>Gọi nhiều endpoint theo màn hình</td><td>1 query = đúng shape màn hình</td></tr>
    <tr><td>Contract</td><td>OpenAPI/Swagger (server-owned)</td><td>SDL schema (shared, client queries)</td></tr>
    <tr><td>Execution</td><td>Controller → Service → DTO</td><td>Parse → Validate → Plan → Resolvers</td></tr>
    <tr><td>Caching</td><td>HTTP cache/CDN free (GET + ETag)</td><td>Phải tự thiết kế: APQ, GET, field cache</td></tr>
    <tr><td>Error</td><td>HTTP status code + problem+json</td><td>HTTP 200 + errors[] + extensions.code</td></tr>
    <tr><td>Versioning</td><td>URI/header version (lesson_13)</td><td>Schema evolution, deprecation directive</td></tr>
  </table>
</div>
```

**Caption:** Mỗi hàng là một quyết định vận hành thật: Contract layer khác → CI khác (OpenAPI diff vs schema check); Error layer khác → alert rule khác; Caching layer khác → team phải *trả tiền* bằng công sức cho thứ REST cho free.

### Sơ đồ 4 — Federation: 2 subgraphs → Router → client

```mermaid
graph LR
    C1[mobile] --> R[Apollo Router / Gateway]
    C2[web] --> R
    R --> S1[Product subgraph<br/>team Catalog]
    R --> S2[Order subgraph<br/>team Checkout]
    S1 --> D1[(product DB)]
    S2 --> D2[(order DB)]
    R -.->|query plan + entity resolution| R
```

**Caption:** Federation giải quyết "1 schema monolith chết khi 15 team cùng commit": mỗi team sở hữu subgraph của mình, router gom theo `_entities` reference. Đổi lại: bạn cần schema registry, CI check compatibility, và người hiểu query planning — **operational cost tăng rõ rệt**.

### Sơ đồ 5 — Decision flow

```mermaid
graph LR
    A[Bắt đầu: cần API mới?] --> B{Nhiều client với<br/>data shape khác nhau?}
    B -->|Không, CRUD chuẩn, partner/public| R[REST + OpenAPI]
    B -->|Có| C{Caching CDN là<br/>yêu cầu cứng?}
    C -->|Có, cache hit ratio phải cao| R
    C -->|Không / chấp nhận tự quản cache| D{Team sẵn sàng đầu tư<br/>query governance?}
    D -->|Không| BFF[BFF: REST/GraphQL<br/>per client]
    D -->|Có| E{Company scale,<br/>nhiều team?}
    E -->|Không| G[GraphQL monolith<br/>+ depth/cost limits]
    E -->|Có| H[Hybrid: REST public<br/>+ GraphQL internal/Federation]
```

**Caption:** Đây là flow *suy luận*, không phải checklist dán nhãn: caching requirement và team ability là 2 nhánh quyết định thường bị bỏ qua nhất trong các bài "GraphQL vs REST" trên mạng.

---

## PART 7 – Real-World Engineering

### 1. E-commerce ShopFast (tình huống chính)

**Context:** 3 client (mobile, web, partner), team 2 backend engineers. Sau PART 3, số liệu đo được:

| Chỉ số | REST (baseline) | GraphQL (DataLoader) |
|---|---|---|
| Round-trip product detail | 3 (waterfall) | 1 |
| Payload mobile | ~50KB (chỉ dùng 8KB) | ~8KB (−85%) |
| Payload partner | ~12KB | ~0.2KB |
| Query DB / detail | 2 | 3 (batched, ổn định) |
| CDN cache hit ratio | 92% (GET tĩnh) | ~60% ban đầu → 89% sau APQ+GET |

**Quyết định:** *REST cho public/partner API (caching + ổn định + compliance), GraphQL cho app nội bộ (flexibility)* — hybrid. **Trade-off chấp nhận:** phải đầu tư depth limit + persisted queries + alert trên `errors[]` (thêm ~1 sprint đầu tiên). **Đo bằng:** p95 latency, bytes, error rate, cache hit ratio — không bằng cảm nhận.

### 2. High-traffic content API (caching)

**Context:** API tin tức, GET-heavy, 80% traffic là read. Khi migrate sang GraphQL (POST), **cache hit ratio rơi từ 92% → 60%** vì CDN không cache POST và mọi request đều unique-theo-body → cache stampede vào origin.

**Cách phục hồi:** bật **Automatic Persisted Queries** (client gửi hash thay vì body đầy), đổi sang `GET ?extensions.persistedQuery` để CDN cache được, cộng `@cacheControl(maxAge)` theo field. Sau 2 tuần: hit ratio phục hồi **89%**. Bài học: caching không phải freebies — nó là *đặc quyền của REST GET*, GraphQL phải *mua lại* bằng tooling.

### 3. Fintech / payment

**Context:** Payment API có `Idempotency-Key`, webhook signature, compliance audit (PCI-ish). **Quyết định: vẫn REST.** Lý do không phải "REST nhanh hơn" mà là: semantics của HTTP (409 Conflict khi idempotency key trùng, 402/402-style business errors) đã được infra (gateway, retry libs, partner SDK) hiểu sẵn; GraphQL mutation không có HTTP-level retry story rõ ràng; partner ngân hàng cần contract ổn định (OpenAPI) hơn flexibility. **Đây là bằng chứng cho "when to use REST"** — compliance và ecosystem tooling thắng benchmark.

Mỗi tình huống trên đều kèm: context → quyết định → trade-off đã chấp nhận → cách đo (p95, bytes, error rate, cache hit).

---

## PART 8 – Failure Scenarios

Mỗi mục có **cách phát hiện** (log/metric/alert) + **cách xử lý** (code/config).

### 1. N+1 query trong GraphQL (kẻ thù #1)

- **Hiện tượng:** list page làm DB CPU spike; query log lặp lại SELECT giống nhau với id khác nhau.
- **Phát hiện:** `pg_stat_statements` (same query, many calls); counter số query/request; APM (Datadog/NewRelm) trace.
- **Xử lý:** `DataLoader` per-request (batch theo tick); repository dùng `WHERE id = ANY($1)`; cấm resolver gọi DB trực tiếp trong loop (code review rule).

### 2. Over-fetching "trá hình" trong resolver

- **Hiện tượng:** resolver trả `Product` entity đầy đủ → GraphQL trả đúng query nhưng **resolver đã load thừa** (memory/CPU).
- **Phát hiện:** profile resolver, log payload entity vs query fields.
- **Xử lý:** mapper per-field hoặc `SELECT` đúng cột; tách DTO theo read model.

### 3. Cache invalidation / CDN miss

- **Hiện tượng:** `POST /graphql` không được CDN cache → cache stampede, origin nóng.
- **Phát hiện:** cache hit ratio (Cloudflare/CloudFront metric), origin QPS.
- **Xử lý:** APQ + `GET` persisted query; `@cacheControl` theo field; rate limit theo complexity.

### 4. Monitoring sai lệch — "alert im lặng"

- **Hiện tượng:** luôn HTTP 200 → alert `5xx rate` không bao giờ fire dù `errors[]` rate 3%.
- **Phát hiện:** audit: so error rate trong `errors[]` vs dashboard status code.
- **Xử lý:** middleware đếm lỗi theo `errors[].extensions.code`; alert trên `graphql_error_ratio`; trace `path` lỗi.

### 5. Query complexity attack / deep nesting

- **Hiện tượng:** query lồng 20–10.000 cấp hoặc `first: 100000` → CPU/DB exhaustion, timeout hàng loạt.
- **Phát hiện:** query depth/complexity metric, p99 latency, timeout rate.
- **Xử lý:** `graphql-depth-limit(10)`; cost analysis (mỗi field cost 1, list × `first`); rate limit theo cost; timeout server-side; **tắt introspection ở production**; bật persisted queries để chặn query tùy ý.

### 6. Partial failure mishandled

- **Hiện tượng:** client bỏ qua `errors[]` → UI hiển thị data thiếu lặng lẽ (vd: stock null nhưng checkout vẫn enabled).
- **Phát hiện:** log `path` lỗi trùng field UI quan trọng; bug "data null mà không crash".
- **Xử lý:** Apollo `errorPolicy: 'all'` có kiểm soát + error link; type-nullability hợp lý (`Stock!` thay vì `Stock`); contract test assert không có null ở field bắt buộc.

### 7. REST side (ôn lại lesson 11)

Version sprawl (`/v1`, `/v2` song song vĩnh viễn), aggregation endpoint thành N+1 ở tầng service, verbose DTO không paginate → payload phình. Phát hiện qua endpoint-level metrics; xử lý qua pagination chuẩn, DTO tối giản, sunset policy (lesson_13).

### Các nhóm còn lại

- **Concurrency:** race khi 2 resolver cập nhật cùng entity → optimistic concurrency (`If-Match`/ETag ở REST; version field hoặc `@client` optimistic ở GraphQL); DataLoader batch window có thể stale read → đọc-after-write cần invalidate loader (`clear(id)`).
- **Resource exhaustion:** fanout 10k items trong 1 query; subscriptions giữ WebSocket mở → connection limit, cần心跳 + idle timeout.
- **Network:** retry mutation không idempotent → **idempotency key** bắt buộc (giống REST POST); retry GET/query thì an toàn.
- **Security:** introspection leak schema, batching attack (array nhiều query qua 1 request để vượt rate limit → limit theo số operation); REST: verbose 401/500 leak stacktrace, mass assignment.
- **Data consistency:** mutation trả optimistic response → cần refetch/invalidation policy; REST dùng ETag/If-Match cho optimistic concurrency.

---

## PART 9 – Engineering Trade-offs

### Bảng chính

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **REST (resource endpoints, DTO)** | HTTP caching free; status code chuẩn; tooling trưởng thành (OpenAPI, curl, CDN); contract ổn định, dễ audit | Over/under-fetching đa client; nhiều round-trip khi data lồng; BFF sinh ra để bù | Thấp–trung bình | CDN hit cao; predict | Thấp (infra đã có) | API public/partner, CRUD chuẩn, cache là ưu tiên, team nhỏ, compliance (payment) |
| **GraphQL (single endpoint, schema-first)** | Query đúng shape; 1 round-trip; typed schema; developer experience mạnh (GraphiQL, codegen) | N+1, cache POST, luôn 200, attack surface (depth/cost), learning curve | Trung bình–cao | Bandwidth tốt; CPU server cao hơn; phụ thuộc resolver | Trung bình–cao (governance, observability) | Nhiều client shape khác nhau, data nested sâu, mobile ưu tiên payload, team sẵn sàng đầu tư query governance |
| **BFF (1 BFF/client)** | Mỗi client có API tối ưu riêng; team frontend sở hữu contract; cô lập thay đổi | Lặp logic giữa BFF; nhiều deploy unit; drift giữa các BFF | Trung bình | Tốt (endpoint gọn) | Trung bình (nhiều service nhỏ) | 2–4 client khác biệt rõ; muốn GraphQL "chỉ cho mobile" mà không nhận rủi ro public |
| **GraphQL Federation / Gateway** | Nhiều team sở hữu subgraph; scale org (Conway); 1 graph cho client | Query planning phức tạp; schema registry + CI bắt buộc; debugging phân tán | Cao | Tốt nếu router cache plan | Cao (Apollo Router, studio, hiring skill) | Công ty lớn, nhiều team, nhiều bounded context đã sẵn service |
| **Hybrid (REST public + GraphQL internal)** | Lấy 2 thế mạnh: partner/cache ổn định + app linh hoạt; migration dần được | 2 contract phải giữ đồng bộ; team phải hiểu 2 mô hình | Trung bình | Tốt overall | Trung bình | **Pattern thực tế cho ShopFast** và đa số công ty scale vừa |

### Bảng phụ — so sánh theo tiêu chí

| Tiêu chí | REST | GraphQL |
|---|---|---|
| Caching model | HTTP semantics free (`Cache-Control`, ETag, CDN GET) | Phải tự thiết kế: APQ, GET persisted query, field `@cacheControl` |
| Error model | Status code + problem+json (RFC 9457) | HTTP 200 + `errors[]` + `extensions.code`, partial success |
| Versioning model | URI/header version (lesson_13) | Schema evolution, `@deprecated`, additive-first |
| Learning curve | Thấp (đã phổ biến) | Trung bình–cao (schema, resolver, DataLoader, cost) |
| Tooling | OpenAPI/Swagger, curl, Postman | Apollo Studio/GraphiQL, codegen, persisted queries |
| Testing | Contract test bằng OpenAPI diff | Schema check + query snapshot + resolver unit test |
| Team org impact | Endpoint ownership theo resource | Subgraph ownership (federation) / BFF ownership |
| Mobile payload | Cảm ơn DTO design | Lợi thế tự nhiên |
| Real-time | Polling / SSE | Subscriptions (WebSocket) |
| File upload | Multipart tự nhiên | Cần spec riêng (multipart request) |
| Partial update | PATCH / PUT semantics | Mutations tùy chỉnh (không chuẩn hóa) |

### "When to use" — dạng suy luận, không checklist cứng

- **Chọn REST khi:** API public/partner, resource CRUD chuẩn, caching CDN là ưu tiên, team nhỏ còn kinh nghiệm REST, compliance (payment).
- **Chọn GraphQL khi:** nhiều client với data shape khác nhau, data lồng sâu, mobile ưu tiên payload, team sẵn sàng đầu tư **query governance** (depth/cost/persisted queries) và observability.
- **Chọn hybrid/federation khi:** công ty scale, nhiều team sở hữu subgraph, cần cả hai thế mạnh — và có ngân sách cho operational cost.

---

## PART 10 – Hands-on Labs

### Lab 1 — "Đo và chứng minh" (payload & round-trips) — *gần production*

**Problem:** Đội mobile phàn nàn Product Detail load chậm do 3 round-trips waterfall.

**Requirements:** Xây cả REST (Spring Boot) và GraphQL (Apollo Server) cho cùng data (Product, Review, Stock); viết script benchmark (`k6` hoặc Node) đo: số request, bytes, p95 latency cho 3 client profile.

**Starter code:** REST controller + GraphQL schema/resolver từ PART 3; seed data 100 products.

```typescript
// benchmark.ts — 3 client profiles
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = { vus: 20, duration: '30s' };

export default function () {
  // Mobile detail (REST): 3 calls waterfall
  const p = http.get('http://localhost:8080/api/v1/products/123');
  http.get('http://localhost:8080/api/v1/products/123/related');
  http.get('http://localhost:8080/api/v1/products/123/stock');
  check(p, { 'status 200': (r) => r.status === 200 });

  // Mobile detail (GraphQL): 1 call
  const g = http.post('http://localhost:4000/graphql',
    JSON.stringify({ query: '{ product(id:"123"){ name price reviews(first:5){rating} stock{available} } }' }),
    { headers: { 'content-type': 'application/json' } });
  check(g, { 'gql 200': (r) => r.status === 200 });
}
```

**Tasks:** ① viết 3 queries/3 endpoint calls tương đương; ② chạy benchmark, ghi bảng số liệu; ③ bật N+1 cố ý (resolver per-item, không DataLoader) rồi sửa; ④ viết bảng kết quả 3 chỉ số (round-trips, bytes, DB queries).

**Expected behavior:** GraphQL 1 round-trip, payload nhỏ hơn; sau DataLoader: DB queries giảm từ O(n) → O(1) batch.

**Test cases:**

```typescript
// resolver.test.ts
it('batch loads products in ONE db call', async () => {
  const spy = jest.spyOn(db, 'query');
  await Promise.all(['1','2','3'].map(id => loader.load(id)));
  expect(spy).toHaveBeenCalledTimes(1);   // thay vì 3
});
```

**Hints:** `DataLoader` + log `db.query` count; so `Content-Length`/`size_download`.

**Acceptance criteria:** bảng số liệu **chạy thật**, phân tích 3 chỉ số, giải thích *tại sao* từng con số ra như vậy.

**Extension:** bật APQ + persisted query, so sánh cache hit ratio trước/sau.

### Lab 2 — "Harden GraphQL trước production" (query governance)

**Problem:** Staging bị slow-query do dev gửi query lồng 20 cấp.

**Requirements:** Triển khai depth limit, complexity analysis, rate limit theo cost, tắt introspection ở production, enable persisted queries.

**Starter code:** Apollo Server với schema Product/Review/Order lồng nhau (PART 3).

```typescript
import depthLimit from 'graphql-depth-limit';
import { createCostAnalysisRule } from 'graphql-cost-analysis';

const server = new ApolloServer({
  typeDefs, resolvers,
  validationRules: [
    depthLimit(10),                                  // ① chặn depth > 10
    createCostAnalysisRule({ maximumComplexity: 1000, // ② budget
      defaultCost: 1, listFactor: (args) => args.first ?? 10 }),
  ],
  introspection: process.env.NODE_ENV !== 'production', // ③ tắt introspection
  plugins: [persistedQueries({  // ④ APQ: chỉ chấp nhận query đã đăng ký/hash
    allowHttp200ResponsesForQueries: false,
  })],
});
// ⑤ rate limit theo cost (middleware): cost × token bucket
```

**Tasks:** ① gửi query tấn công (lồng 15 cấp, `first: 100000`) → quan sát timeout/reject; ② bật depth limit + cost analysis; ③ cấu hình APQ + block query tùy ý; ④ viết test vượt giới hạn.

**Expected behavior:** query sâu bị từ chối với lỗi rõ ràng (`QUERY_TOO_DEEP` / cost exceeded); legit query depth 5 vẫn 200.

**Test cases (Jest/Supertest):**

```typescript
it('rejects depth 15', async () => {
  const res = await query({ query: deepQuery(15) });
  expect(res.body.errors?.[0].extensions.code).toBe('QUERY_TOO_DEEP');
});
it('allows depth 5', async () => {
  const res = await query({ query: normalQuery });
  expect(res.body.errors).toBeUndefined();
});
```

**Hints:** `graphql-depth-limit`, `graphql-cost-analysis` (hoặc custom `validationRules`).

**Acceptance criteria:** 4 lớp phòng thủ hoạt động (depth, cost, introspection off, APQ) + có metric ghi nhận query cost.

**Extension:** log query complexity vào Prometheus (`graphql_query_complexity_seconds` histogram).

### Lab 3 — "Chọn kiến trúc & migration path" (Staff-level decision)

**Problem:** ShopFast muốn cho partner API mới; đồng thời mobile app cần nested data. Đưa recommendation **có số liệu** (dùng kết quả Lab 1).

**Requirements:** Viết ADR 1 trang: context, options (REST / GraphQL / hybrid / BFF), trade-off table, quyết định, consequences, migration plan 3 phase (ví dụ: REST giữ cho partner → BFF cho web → GraphQL cho mobile).

**Tasks:** ① vẽ sơ đồ kiến trúc target (Mermaid); ② liệt kê rủi ro + mitigation (cache, monitoring, team skill); ③ định nghĩa contract artifacts (OpenAPI cho REST, SDL cho GraphQL); ④ kế hoạch versioning nối tiếp sang lesson_13.

**Expected behavior:** ADR đủ để team review và quyết định.

**Test cases:** peer review checklist — coherence (mọi claim có số từ Lab 1), trade-off trung thực (có cả phần xấu), có **"when to reverse"** không.

**Hints:** dùng bảng PART 9 làm khung; mọi claim kèm số đo.

**Acceptance criteria:** quyết định có bằng chứng, trade-off trung thực, có rollback/reversal criteria.

**Extension:** phác thảo cost/effort ước tính theo sprint (bao gồm governance tooling).

---

## PART 11 – Staff Engineer Perspective

**Senior cần gì:** làm đúng REST conventions (lesson 11 — pagination, idempotency, status codes); viết resolver GraphQL đúng, tránh N+1 bằng DataLoader; hiểu rõ `status code` vs `errors[]`; đọc được benchmark và tự đặt câu "số này đo bằng gì".

**Staff cần sâu hơn** — *quyết định* kiến trúc theo context:

- Đặt câu hỏi trước khi chọn: **ai là client**, yêu cầu caching nào là cứng, team có ability quản trị GraphQL không (hay chỉ "thích dùng"?).
- Thiết kế hybrid hợp lý: public REST + internal GraphQL / BFF, với ranh giới contract rõ (ai sở hữu SDL, ai sở hữu OpenAPI).
- Định nghĩa **query governance**: depth/cost/persisted queries là policy, không phải optional plugin; và **observability** cho GraphQL (query logging, complexity metrics, alert trên `errors[]` rate).
- Lên plan migration **không downtime** (expand-contract — nối tiếp lesson_13); ảnh hưởng multi-team qua contract artifacts và BFF ownership.

**Principal quan tâm chiến lược:**

- API như **product/platform**: developer experience (tooling, docs, API portal), cost of ownership (gateway, federation ops, Apollo license).
- **Organizational fit**: Conway's law — federation mirror team ownership; nếu 15 team mà không ai chịu trách nhiệm schema registry thì federation là thảm họa.
- **Long-term evolution**: RFC process cho schema change, deprecation policy, versioning strategy (lesson_13), buy-vs-build (Apollo vs GraphQL Mesh vs custom).
- Khi nào **không** dùng GraphQL — đơn giản hóa; Principal nói "không" nhiều hơn nói "có".

**Nhấn mạnh:** quyết định kiến trúc là quyết định **tổ chức + kỹ thuật** — trade-off gồm cả operational cost và hiring/skill pool, không phải benchmark tối ưu trên laptop.

---

## PART 12 – Knowledge Assessment

*(Tự làm rồi tự chấm với rubric — không có đáp án ở đây.)*

### 5 câu hiểu biết

1. "State transfer" trong REST nghĩa là gì, và tại sao `stateless` + `cacheable` là 2 constraint liên quan chặt với nhau?
2. GraphQL execution engine làm gì với query tree **trước khi gọi resolver đầu tiên** (parse → validate → plan)? Tại sao validate phải trước?
3. Vì sao GraphQL có thể luôn trả HTTP 200 dù có lỗi, và hệ quả cụ thể cho monitoring/alerting của team?
4. DataLoader giải quyết vấn đề gì, và cơ chế **micro-batching** (gom key trong 1 tick event loop) hoạt động ra sao?
5. Persisted query/APQ là gì, và vì sao nó vừa là **optimization** vừa là **security control**?

### 3 phân tích tình huống

1. Đội mobile báo payload product detail 50KB nhưng chỉ dùng 8KB. Bạn cần thu thập bằng chứng gì, và điều gì chứng minh REST hay GraphQL **không** là nguyên nhân (gợi ý: có thể là DTO design)?
2. Sau khi adopt GraphQL, alert "im lặng" 2 tuần dù error rate 3%. Bạn phát hiện bằng cách nào và sửa monitoring ra sao?
3. CDN cache hit ratio giảm từ 92% xuống 60% sau migrate sang GraphQL. Liệt kê các nguyên nhân có thể và cách phục hồi (có số liệu mục tiêu).

### 2 bài thiết kế hệ thống

1. Thiết kế API layer cho e-commerce đa client (mobile, web, partner, admin): chọn hybrid/BFF/federation nào, vẽ kiến trúc, giải thích caching strategy và error strategy cụ thể.
2. Thiết kế GraphQL gateway cho công ty có 15 microservices REST sẵn (không có schema): federation, aggregator BFF, hay giữ REST + BFF? So sánh trade-off và lộ trình 6 tháng.

### 1 bài tổng hợp

Viết ADR 1 trang quyết định kiến trúc cho startup fintech sắp launch mobile app + partner API — dùng bảng PART 9, nêu rõ **reversal criteria** (điều kiện nào khiến quyết định bị đảo chiều).

---

## PART 13 – Flashcards

1. **REST uniform interface là gì và nó "mua" được gì cho hệ thống?** → Resource nhận dạng bằng URI + HTTP verbs + self-descriptive messages; mua được cacheability và evolvability (client follow links).
2. **GraphQL schema-first khác code-first thế nào?** → Schema (SDL) là contract trung tâm, code sinh từ/đối chiếu schema; code-first sinh schema từ model code — tooling và review theo schema khác nhau.
3. **Over-fetching vs under-fetching — ví dụ e-commerce product list?** → Over: REST trả full entity (reviews, images) khi UI chỉ cần name/price; Under: list không có stock → gọi thêm endpoint (round-trip waterfall).
4. **Tại sao GraphQL không cache được ở CDN bằng cách mặc định như REST GET?** → Vì mặc định là POST với body tùy ý; giải pháp: APQ + GET persisted query + `@cacheControl` field-level.
5. **Query depth attack là gì? Kể 2 cơ chế phòng vệ.** → Query lồng cấp sâu làm CPU/DB exhaustion; phòng vệ: `graphql-depth-limit` và cost analysis/budget theo fanout.
6. **Partial success (`data` + `errors[]`) xử lý phía client ra sao?** → Client phải set error policy chủ động (Apollo `errorPolicy: 'all'`), không được bỏ qua `errors[]`; nullability trong schema quyết định UI degrade thế nào.
7. **Federation giải quyết vấn đề gì so với 1 schema monolith?** → Nhiều team sở hữu subgraph độc lập; monolith schema trở thành bottleneck review/single-point-of-failure khi org lớn.
8. **Khi nào BFF tốt hơn cả REST lẫn GraphQL?** → Khi mỗi client có nhu cầu data/latency rất khác và team frontend muốn sở hữu contract; BFF cô lập thay đổi giữa các client.
9. **Idempotency key quan trọng với GraphQL mutation như REST POST thế nào?** → Cả hai đều là non-idempotent write qua network; retry sau timeout cần key để không charge/đặt hàng 2 lần — GraphQL không miễn trừ.
10. **REST ETag/If-Match dùng để làm gì, GraphQL có tương đương không?** → Optimistic concurrency (precondition trước write); GraphQL không có HTTP equivalent mặc định → dùng version field trong mutation hoặc policy refetch/invalidate.

---

## PART 14 – Summary & Completion Criteria

### Core concepts

REST (resource, stateless, cacheable, HTTP semantics), GraphQL (SDL, resolvers, execution engine, introspection), BFF, Federation, persisted queries/APQ, query cost governance, error model differences, caching model differences.

### Takeaways

1. **Không có kiến trúc "tốt nhất" — có kiến trúc *phù hợp context*.** Chọn bằng bằng chứng: payload bytes, round-trips, cache hit ratio, team skill — không bằng hype.
2. **Mọi lợi thế GraphQL đều đi kèm một nghĩa vụ vận hành**: governance (depth/cost/APQ), monitoring trên `errors[]`, caching tự quản, observability resolver.
3. **Hybrid pattern (REST public + GraphQL internal / BFF) thường là câu trả lời production thực tế** — và nó cũng là đường migration an toàn nhất.

### Checklist tự đánh giá (tự chấm)

- [ ] Giải thích được data flow của cả hai bằng sơ đồ (parse/validate/plan vs route/controller/DTO).
- [ ] Chạy được benchmark Lab 1 và **đọc hiểu** 3 chỉ số (round-trips, bytes, DB queries).
- [ ] Chỉ ra được ít nhất 5 failure modes của mỗi bên kèm **cách phát hiện + cách xử lý**.
- [ ] Viết được 1 ADR quyết định kiến trúc có số liệu và reversal criteria.
- [ ] Trả lời được câu: **"Điều kiện nào khiến quyết định REST↔GraphQL đảo chiều?"**

### Điều kiện hoàn thành

Hoàn thành 3 lab (đặc biệt Lab 1 có bảng số liệu chạy thật và Lab 3 có ADR), tự làm PART 12 (tự check với rubric), rồi nối tiếp sang **lesson_13 (API Versioning Strategies and Migration)** với kiến trúc đã chọn trong ADR — versioning cho REST (URI/header) và schema evolution cho GraphQL (additive + `@deprecated`) sẽ là phần tiếp theo của cùng một câu chuyện contract.

---

### Nguồn tham khảo

- Roy T. Fielding, *Architectural Styles and the Design of Network-based Software Architectures* (dissertation, 2000) — 6 constraints của REST.
- [GraphQL Specification](https://spec.graphql.org/) và [graphql.org](https://graphql.org/) — query language, type system, response format `{ data, errors }`.
- [Apollo GraphQL — DataLoader](https://www.apollographql.com/docs/graphql/data/dataloaders) và [Persisted Queries / APQ](https://www.apollographql.com/docs/apollo-server/performance/apq/) — chống N+1 và caching query.
- [graphql-depth-limit](https://github.com/4Catalyzer/graphql-depth-limit) & [graphql-cost-analysis](https://github.com/pa-bru/graphql-cost-analysis) — query governance.
- [OWASP GraphQL Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/GraphQL_Cheat_Sheet.html) — introspection, depth/batching attack, DoS.
- Netflix / Shopify engineering blog — case study GraphQL adoption và caching trade-offs (đọc song song với số liệu Lab 1 của bạn).
- RFC 9457 (`application/problem+json`) — error model REST (liên hệ lesson 11/13).
