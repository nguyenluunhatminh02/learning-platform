# Lesson 75 — Multi-tenancy & SaaS Architecture: Isolation Models, Noisy Neighbor, Tenant Data Partition

> **Stage 5 · Module: Distributed Systems & SaaS · Bài 75 · Thời gian ước tính: 90–120 phút**
> **Bài trước:** ../stage-05/lesson_74.html (Progressive Delivery) · **Bài sau:** lesson_76.html (FinOps & Capacity Planning)
> **Ngôn ngữ:** Tiếng Việt · Java 17 + Spring Boot 3 + TypeScript/Node.js + PostgreSQL + Python (code chạy được)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Phân biệt 3 mô hình isolation: Shared DB (row-level), Schema-per-tenant, DB-per-tenant — khi nào dùng mô hình nào, trade-off cost/isolation/complexity.
2. Cài đặt TenantContext propagation qua thread, async, và reactive stack (Java 17 + Spring Boot 3), tránh data leak giữa các request.
3. Triển khai Row-Level Security (RLS) trong PostgreSQL để ngăn cross-tenant data access ở tầng database — defense-in-depth.
4. Phát hiện và giảm thiểu Noisy Neighbor bằng tenant-aware rate limiting (token bucket per tenant), fair-share scheduling, QoS tiers.
5. Thiết kế TenantRouter — component điều hướng request tới đúng data partition (DB/schema/shard) dựa trên tenant_id, có cache, circuit breaker, fallback.
6. Đánh giá trade-off giữa cost, isolation, operational complexity khi chọn mô hình multi-tenancy cho SaaS ở các stage khác nhau.

**Prerequisites:**

- Bài 70–74: Distributed Storage, Query Engine, Transaction Processing, Progressive Delivery.
- Kiến thức Spring Boot 3 (Filter, @Async, AbstractRoutingDataSource).
- PostgreSQL cơ bản (schema, connection pool, session variables).
- TypeScript/Express.js middleware.

**Liên hệ bài trước:** Bài 74 (Progressive Delivery) kết luận "deploy an toàn bằng feature flags, canary, blue-green" — bài này nối tiếp: "khi system đã serve nhiều tenant, làm sao cô lập chúng để 1 tenant không ảnh hưởng tenant khác, và làm sao scale cost-efficient".

**Liên hệ bài sau:** Bài 76 (FinOps & Capacity Planning) dùng đúng kiến trúc multi-tenant này để tối ưu chi phí infra — right-sizing, reserved instance, cost allocation per tenant.

---

## PART 2 — Problem First

### Tình huống mở đầu

Công ty SaaS 'CloudCRM' có **10,000 khách hàng (tenant)**. Mỗi tenant có 100–50,000 users. Một ngày, tenant 'MegaCorp' (enterprise, trả $50k/tháng) chạy bulk import 2M records → DB connection pool cạn kiệt → **9,999 tenant khác bị timeout** → support tickets nổ, SLA violation, churn risk.

CTO yêu cầu:

1. **Cô lập dữ liệu tuyệt đối** giữa tenant (không để tenant A đọc data tenant B).
2. **Không để 1 tenant ảnh hưởng tenant khác** (no noisy neighbor).
3. **Chi phí infra không tăng 10x** (vẫn phải có lãi).

Câu hỏi mở bài (blockquote socratic):

> **"Nếu dùng 1 DB chung cho 10,000 tenant, làm sao đảm bảo tenant A không đọc được data của tenant B? Nếu tách riêng 10,000 DB, chi phí vận hành và backup sẽ ra sao?"**

Các câu hỏi cụ thể:

- Nếu dùng 1 DB chung cho 10,000 tenant, làm sao đảm bảo tenant A không đọc được data của tenant B? (WHERE clause? RLS? App-level bug → data leak?)
- Nếu tách riêng 10,000 DB, chi phí vận hành và backup sẽ ra sao? (10,000 connection pools, 10,000 backup jobs, migration tooling phức tạp)
- Làm sao phát hiện tenant nào đang 'gây ồn' (noisy neighbor) và cô lập ảnh hưởng?
- Khi tenant yêu cầu 'xuất toàn bộ data' (GDPR data portability), kiến trúc nào hỗ trợ nhanh nhất?

**Motivation:** Multi-tenancy là nền tảng của mọi SaaS. Chọn sai mô hình isolation → data leak (catastrophic, GDPR fine 4% revenue), hoặc chi phí nổ (business failure). Bài này trang bị framework ra quyết định, không chỉ lý thuyết.

---

## PART 3 — Runnable Code First

### Overview

3 đoạn code chạy thật:

1. **Java 17 + Spring Boot 3**: TenantContext propagation với ThreadLocal + TaskDecorator cho @Async.
2. **Java 17 + Spring Boot 3**: AbstractRoutingDataSource — dynamic DB routing per tenant.
3. **TypeScript + Express.js + PostgreSQL**: Tenant middleware + RLS injection.

### Code 1 — TenantContext propagation (Java 17 + Spring Boot 3)

File: `TenantContext.java`

```java
package com.cloudcrm.tenant;

import java.util.Optional;
import java.util.UUID;

/**
 * TenantContext lưu tenant_id per request thread.
 * Dùng ThreadLocal để isolate giữa các request đồng thời.
 * MUST be cleared sau mỗi request (try-with-resources) để tránh leak sang request khác.
 */
public final class TenantContext implements AutoCloseable {

    private static final ThreadLocal<TenantContext> HOLDER = new InheritableThreadLocal<>();

    private final UUID tenantId;
    private final String tenantTier;  // "free" | "pro" | "enterprise"
    private final long createdAt;

    private TenantContext(UUID tenantId, String tenantTier) {
        this.tenantId = tenantId;
        this.tenantTier = tenantTier;
        this.createdAt = System.nanoTime();
    }

    public static TenantContext create(UUID tenantId, String tier) {
        TenantContext ctx = new TenantContext(tenantId, tier);
        HOLDER.set(ctx);
        return ctx;
    }

    public static Optional<TenantContext> current() {
        return Optional.ofNullable(HOLDER.get());
    }

    public static UUID requireCurrentTenant() {
        return current().orElseThrow(() ->
            new IllegalStateException("TenantContext not set — data leak risk!")
        ).tenantId;
    }

    public UUID getTenantId() { return tenantId; }
    public String getTenantTier() { return tenantTier; }

    /** Auto-clear khi dùng try-with-resources — prevents leak to next request on same thread. */
    @Override
    public void close() {
        HOLDER.remove();
    }
}
```

File: `AsyncTaskDecorator.java`

```java
package com.cloudcrm.tenant;

import org.springframework.core.task.TaskDecorator;

/**
 * Propagate TenantContext từ caller thread sang @Async worker thread.
 * Không có decorator này, @Async method chạy trên worker thread sẽ KHÔNG có tenant_id
 * → query không filter theo tenant → data leak hoặc wrong data.
 */
public class AsyncTaskDecorator implements TaskDecorator {

    @Override
    public Runnable decorate(Runnable runnable) {
        // Capture context từ caller thread (tại thời điểm submit task)
        TenantContext callerCtx = TenantContext.current().orElse(null);

        return () -> {
            // Restore context trên worker thread
            java.util.Optional<TenantContext> restored = java.util.Optional.empty();
            try {
                if (callerCtx != null) {
                    TenantContext.create(callerCtx.getTenantId(), callerCtx.getTenantTier());
                    restored = TenantContext.current();
                }
                runnable.run();
            } finally {
                // Clear trên worker thread — không để leak sang task khác
                TenantContext.current().ifPresent(TenantContext::close);
            }
        };
    }
}
```

File: `TenantFilter.java`

```java
package com.cloudcrm.tenant;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import java.util.UUID;

/**
 * Extract tenant_id từ header X-Tenant-ID hoặc subdomain (app.tenant.cloudcrm.com).
 * Set TenantContext cho toàn bộ request lifecycle.
 */
public class TenantFilter implements Filter {

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        HttpServletRequest httpReq = (HttpServletRequest) req;

        // Priority 1: explicit header (API clients)
        String tenantHeader = httpReq.getHeader("X-Tenant-ID");
        // Priority 2: subdomain (browser clients)
        if (tenantHeader == null) {
            String host = httpReq.getHeader("Host");
            if (host != null && host.contains(".")) {
                tenantHeader = host.split("\\.")[0];  // "mega" from "mega.cloudcrm.com"
            }
        }

        if (tenantHeader == null) {
            ((HttpServletResponse) res).sendError(400, "Missing tenant identifier");
            return;
        }

        UUID tenantId;
        try {
            tenantId = UUID.fromString(tenantHeader);
        } catch (IllegalArgumentException e) {
            // Assume it's a slug — lookup in registry (omitted for brevity)
            tenantId = lookupTenantBySlug(tenantHeader);
        }

        String tier = lookupTenantTier(tenantId);  // "free" | "pro" | "enterprise"

        try (TenantContext ctx = TenantContext.create(tenantId, tier)) {
            chain.doFilter(req, res);
        }
        // try-with-resources auto-clears TenantContext — no leak
    }

    private UUID lookupTenantBySlug(String slug) {
        // TODO: Redis cache → DB lookup
        return UUID.nameUUIDFromBytes(slug.getBytes());
    }

    private String lookupTenantTier(UUID tenantId) {
        // TODO: Redis cache → DB lookup
        return "pro";
    }
}
```

**Cách chạy:** Compile với Maven/Gradle, Spring Boot 3.2+. Tạo 2 request đồng thời với `X-Tenant-ID` khác nhau → verify mỗi thread thấy đúng tenant của mình.

**Expected output (log):**

```
[http-nio-8080-exec-1] TenantContext set: tenant=aaa-111, tier=enterprise
[http-nio-8080-exec-2] TenantContext set: tenant=bbb-222, tier=free
[async-executor-1] Async task inherited tenant=aaa-111  ← TaskDecorator worked
[http-nio-8080-exec-1] TenantContext cleared  ← try-with-resources worked
```

**Giải thích:** 3 lớp bảo vệ: (1) Filter extract tenant từ request, (2) ThreadLocal isolate per thread, (3) try-with-resources auto-clear. TaskDecorator bridge sang @Async thread. Thiếu 1 trong 3 → bug.

### Code 2 — AbstractRoutingDataSource (dynamic DB routing per tenant)

File: `TenantRoutingDataSource.java`

```java
package com.cloudcrm.tenant;

import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;

/**
 * Route mỗi request tới đúng DataSource (DB) dựa trên tenant_id.
 * Spring gọi determineCurrentLookupKey() trước mỗi query → return tenant_id → chọn DataSource.
 */
public class TenantRoutingDataSource extends AbstractRoutingDataSource {

    @Override
    protected Object determineCurrentLookupKey() {
        // Return tenant_id → Spring lookup trong targetDataSources map
        return TenantContext.current()
            .map(ctx -> ctx.getTenantId().toString())
            .orElse("default");  // fallback cho system-level queries
    }
}
```

File: `TenantDataSourceRegistry.java`

```java
package com.cloudcrm.tenant;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.springframework.stereotype.Component;
import javax.sql.DataSource;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Cache DataSource per tenant — lazy init, cấu hình pool size theo tier.
 * Enterprise: max 100 connections. Pro: max 20. Free: max 5.
 */
@Component
public class TenantDataSourceRegistry {

    private final Map<String, DataSource> cache = new ConcurrentHashMap<>();
    private final TenantDbConfigRepository configRepo;

    public TenantDataSourceRegistry(TenantDbConfigRepository configRepo) {
        this.configRepo = configRepo;
    }

    public DataSource getDataSource(UUID tenantId) {
        String key = tenantId.toString();
        return cache.computeIfAbsent(key, k -> createDataSource(tenantId));
    }

    private DataSource createDataSource(UUID tenantId) {
        TenantDbConfig cfg = configRepo.findByTenantId(tenantId)
            .orElseThrow(() -> new IllegalArgumentException("Tenant not found: " + tenantId));

        HikariConfig hikari = new HikariConfig();
        hikari.setJdbcUrl(cfg.getJdbcUrl());          // jdbc:postgresql://host/tenant_db_xxx
        hikari.setUsername(cfg.getUsername());
        hikari.setPassword(cfg.getPassword());
        hikari.setMaximumPoolSize(maxPoolForTier(cfg.getTier()));
        hikari.setMinimumIdle(2);
        hikari.setConnectionTimeout(5000);
        hikari.setIdleTimeout(300_000);
        hikari.setPoolName("hikari-" + cfg.getSlug());

        return new HikariDataSource(hikari);
    }

    private int maxPoolForTier(String tier) {
        return switch (tier) {
            case "enterprise" -> 100;
            case "pro"        -> 20;
            case "free"       -> 5;
            default           -> 10;
        };
    }

    public void evict(UUID tenantId) {
        DataSource ds = cache.remove(tenantId.toString());
        if (ds instanceof HikariDataSource hds) {
            hds.close();
        }
    }
}
```

File: `DataSourceConfig.java`

```java
package com.cloudcrm.tenant;

import org.springframework.context.annotation.*;
import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;
import javax.sql.DataSource;
import java.util.HashMap;
import java.util.Map;

@Configuration
public class DataSourceConfig {

    @Bean
    public DataSource dataSource(TenantDataSourceRegistry registry, DataSource defaultDs) {
        TenantRoutingRoutingDataSource routing = new TenantRoutingDataSource();

        // Default DataSource (shared DB cho SMB tenants)
        Map<Object, DataSource> targetMap = new HashMap<>();
        targetMap.put("default", defaultDs);

        routing.setTargetDataSources(targetMap);
        routing.setDefaultTargetDataSource(defaultDs);
        routing.setLenientFallback(true);  // nếu tenant chưa có dedicated DB → fallback shared

        // Override resolve: dùng registry để lazy-load dedicated DB
        return new AbstractRoutingDataSource() {
            @Override
            protected Object determineCurrentLookupKey() {
                return TenantContext.current()
                    .map(ctx -> ctx.getTenantId().toString())
                    .orElse(null);
            }

            @Override
            protected DataSource determineTargetDataSource() {
                var ctx = TenantContext.current();
                if (ctx.isEmpty()) return defaultDs;

                UUID tenantId = ctx.get().getTenantId();
                String tier = ctx.get().getTenantTier();

                // Enterprise/Pro → dedicated DB. Free → shared DB.
                if ("enterprise".equals(tier) || "pro".equals(tier)) {
                    return registry.getDataSource(tenantId);
                }
                return defaultDs;
            }
        };
    }
}
```

**Cách chạy:** Spring Boot app với 2 PostgreSQL DB: `tenant_a_db`, `tenant_b_db`. Gửi request với `X-Tenant-ID: tenant_a` → query `users` table → trả data từ `tenant_a_db`. Gửi với `tenant_b` → data từ `tenant_b_db`.

**Expected output:**

```
GET /api/users X-Tenant-ID: tenant_a
→ HikariPool-tenant_a - Connection acquired (jdbc:postgresql://localhost/tenant_a_db)
→ SELECT * FROM users → 150 rows (from tenant_a_db)

GET /api/users X-Tenant-ID: tenant_b
→ HikariPool-tenant_b - Connection acquired (jdbc:postgresql://localhost/tenant_b_db)
→ SELECT * FROM users → 80 rows (from tenant_b_db)
```

**Giải thích:** AbstractRoutingDataSource là *trái tim* của DB-per-tenant. Mỗi request resolve tenant_id → chọn đúng DataSource. HikariCP pool per tenant → isolation ở tầng connection. Tier-based pool size → enterprise không bị free tier starve.

### Code 3 — Express.js Tenant Middleware + RLS injection (TypeScript)

File: `tenantMiddleware.ts`

```typescript
import { Request, Response, NextFunction } from 'express';
import { Pool } from 'pg';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 50,
  idleTimeoutMillis: 30_000,
});

/**
 * Extract tenant từ header X-Tenant-ID hoặc subdomain.
 * Set PostgreSQL session variable 'app.current_tenant' cho RLS.
 * RLS policy tự động filter mọi query: WHERE tenant_id = current_setting('app.current_tenant')
 */
export async function tenantMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const tenantId =
    req.headers['x-tenant-id'] as string |
    extractFromSubdomain(req.headers.host as string);

  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant identifier' });
    return;
  }

  // Validate UUID format
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
    res.status(400).json({ error: 'Invalid tenant UUID' });
    return;
  }

  // Attach to request object cho downstream handlers
  (req as any).tenantId = tenantId;

  // Acquire dedicated connection from pool — set RLS variable on it
  const client = await pool.connect();
  try {
    // SET LOCAL chỉ áp dụng cho transaction hiện tại — auto-reset sau COMMIT
    await client.query('SET LOCAL app.current_tenant = $1', [tenantId]);
    (req as any).dbClient = client;
    next();
  } catch (err) {
    client.release();
    next(err);
  }
}

/**
 * Release connection sau response — MUST call in finally block.
 */
export function releaseMiddleware(req: Request, res: Response, next: NextFunction) {
  res.on('finish', () => {
    const client = (req as any).dbClient;
    if (client) client.release();
  });
  next();
}

function extractFromSubdomain(host: string): string | null {
  if (!host) return null;
  const parts = host.split('.');
  if (parts.length < 3) return null;  // no subdomain
  return parts[0];  // "mega" from "mega.cloudcrm.com"
}
```

File: `rls-setup.sql` (chạy 1 lần trên PostgreSQL)

```sql
-- Enable RLS trên bảng orders
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

-- Force RLS cho cả table owner (trừ superuser)
ALTER TABLE orders FORCE ROW LEVEL SECURITY;

-- Policy: chỉ thấy orders của tenant hiện tại
CREATE POLICY tenant_isolation ON orders
  USING (tenant_id = current_setting('app.current_tenant')::uuid);

-- Policy cho INSERT: chỉ insert đúng tenant của mình
CREATE POLICY tenant_insert ON orders
  WITH CHECK (tenant_id = current_setting('app.current_tenant')::uuid);

-- Tương tự cho các bảng khác: users, invoices, etc.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON users
  USING (tenant_id = current_setting('app.current_tenant')::uuid);
```

File: `ordersRepository.ts`

```typescript
import { Request } from 'express';

/**
 * Query KHÔNG cần WHERE tenant_id = ? — RLS tự động filter.
 * Đây là defense-in-depth: dù dev quên WHERE, DB vẫn an toàn.
 */
export async function getOrders(req: Request): Promise<any[]> {
  const client = (req as any).dbClient;
  const tenantId = (req as any).tenantId;

  // RLS tự động thêm: WHERE tenant_id = current_setting('app.current_tenant')
  const result = await client.query(
    'SELECT id, amount, created_at FROM orders WHERE created_at > NOW() - INTERVAL \'7 days\''
  );

  console.log(`[tenant=${tenantId}] fetched ${result.rowCount} orders`);
  return result.rows;
}

/**
 * Test cross-tenant access — RLS phải block.
 */
export async function attemptCrossTenantAccess(req: Request, otherTenantId: string) {
  const client = (req as any).dbClient;

  // Attempt: set session variable sang tenant khác (không thể — SET LOCAL scoped to transaction)
  // Even if attacker injects WHERE tenant_id = 'other-uuid', RLS vẫn filter
  const result = await client.query(
    'SELECT * FROM orders WHERE tenant_id = $1',
    [otherTenantId]
  );

  // Expected: result.rowCount === 0 (RLS block)
  return result.rows;
}
```

**Cách chạy:**

```bash
# 1. Setup PostgreSQL RLS
psql -d cloudcrm -f rls-setup.sql

# 2. Insert test data
psql -d cloudcrm -c "INSERT INTO orders (tenant_id, amount) VALUES
  ('aaa-111-aaa', 100), ('aaa-111-aaa', 200),
  ('bbb-222-bbb', 300), ('bbb-222-bbb', 400);"

# 3. Start Express app
npm start

# 4. Test
curl -H "X-Tenant-ID: aaa-111-aaa" http://localhost:3000/orders
# → 2 orders (amount 100, 200)

curl -H "X-Tenant-ID: bbb-222-bbb" http://localhost:3000/orders
# → 2 orders (amount 300, 400)

# 5. Test cross-tenant (phải trả về 0 rows)
curl -H "X-Tenant-ID: aaa-111-aaa" http://localhost:3000/orders/attempt?other=bbb-222-bbb
# → [] (empty — RLS blocked)
```

**Expected output:**

```
[tenant=aaa-111-aaa] fetched 2 orders
[tenant=bbb-222-bbb] fetched 2 orders
Cross-tenant attempt: 0 rows (RLS blocked)
```

**Giải thích:** RLS là *defense-in-depth* — app code không cần WHERE tenant_id, DB tự filter. Dù dev quên, DB vẫn an toàn. SET LOCAL scoped to transaction → không leak sang request khác trên cùng connection.

---

## PART 4 — First Principles

### 4.1 Principle 1: Isolation vs Cost Trade-off

3 mô hình isolation nằm trên spectrum:

```
Shared DB (row-level)  →  Schema-per-tenant  →  DB-per-tenant
   cheapest                 balanced              most expensive
   least isolation                              strongest isolation
```

**Không có mô hình 'tốt nhất'**, chỉ có mô hình 'phù hợp nhất' cho stage và risk profile:

- **Early-stage SaaS (<1000 tenants, cost-sensitive)** → Shared DB. Chi phí thấp nhất, operational complexity thấp nhất. Risk: data leak nếu dev quên WHERE clause.
- **Growth-stage (1000–10,000 tenants, compliance needs)** → Schema-per-tenant hoặc hybrid. Isolation tốt hơn, backup per tenant dễ.
- **Enterprise SaaS (regulated industry, >$10k/month customers)** → DB-per-tenant. Physical isolation, GDPR/HIPAA compliance, dedicated backup.

### 4.2 Principle 2: Principle of Least Privilege cho Data

Mỗi tenant chỉ nên thấy data của mình ở **layer thấp nhất có thể**:

```
DB/OS level (RLS, separate DB)  >  App level (WHERE clause)  >  No isolation
         safest                        risky                     catastrophic
```

RLS ở DB an toàn hơn filter ở WHERE clause trong app code vì:

- App bug (quên WHERE) → data leak.
- RLS bug (PostgreSQL bug) → cực hiếm, có CVE track.
- Defense-in-depth: nhiều lớp bảo vệ, 1 lớp fail vẫn còn lớp khác.

### 4.3 Principle 3: Noisy Neighbor là hệ quả của Shared Resource

Khi resource (CPU, DB connection, network bandwidth) được chia sẻ, 1 tenant consume quá mức → tenant khác bị starve.

**Giải pháp:**

1. **Per-tenant quota**: max connections, max requests/sec, max storage.
2. **Fair-share scheduling**: weighted fair queuing, priority queue theo tier.
3. **Dedicated resource cho enterprise tier**: isolated DB pool, dedicated compute.
4. **Circuit breaker per tenant**: cô lập tenant gây lỗi, không để ảnh hưởng toàn system.

### 4.4 Principle 4: Tenant as a First-class Citizen

`tenant_id` phải xuất hiện ở **mọi layer**:

```
API Gateway → Service Mesh → DB Query → Cache Key → Message Queue → Log/Trace
```

Missing ở bất kỳ đâu → bug hoặc data leak:

- Missing ở cache key → cache poisoning (tenant A đọc cache tenant B).
- Missing ở message queue → wrong tenant processing message.
- Missing ở log → không debug được production issues.

### 4.5 Principle 5: Data Gravity và Migration Cost

Chọn mô hình isolation **dễ hơn** (Shared DB) rồi **UPGRADE** lên mô hình khó hơn (DB-per-tenant) cho enterprise tenant dễ hơn chịu ngược lại.

**Start shared, migrate up.** Lý do:

- Migration tooling đầu tư sớm → reuse cho nhiều tenant.
- Enterprise customer trả đủ tiền để justify migration cost.
- SMB customer không cần dedicated DB → giữ trên shared DB tiết kiệm chi phí.

---

## PART 5 — Deep Technical Exploration

### 5.1 3 Mô hình Isolation — Chi tiết kỹ thuật

#### Shared DB, Shared Schema (Row-level isolation)

**Architecture:** Tất cả tenant chung 1 DB, 1 schema, phân biệt bằng `tenant_id` column.

```sql
CREATE TABLE orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  amount DECIMAL,
  created_at TIMESTAMP
);

CREATE INDEX idx_orders_tenant ON orders(tenant_id);

-- App code MUST always filter:
SELECT * FROM orders WHERE tenant_id = ? AND id = ?;
```

**Ưu:**

- Đơn giản nhất, rẻ nhất (1 DB, 1 connection pool, 1 backup job).
- Dễ scale horizontally (shard by tenant_id hash).
- Cross-tenant analytics dễ (JOIN across tenants cho admin dashboard).

**Nhược:**

- Risk data leak cao nhất (app bug → tenant A đọc data tenant B).
- Complex query (luôn phải WHERE tenant_id = ?).
- Backup/restore toàn bộ DB (không restore riêng 1 tenant).
- Noisy neighbor risk cao (1 tenant heavy query → ảnh hưởng tất cả).

**Use-case:** Early-stage SaaS, SMB customers, cost-sensitive.

#### Shared DB, Schema-per-tenant

**Architecture:** 1 DB instance, mỗi tenant có riêng schema (`schema_a`, `schema_b`).

```sql
-- Schema A
CREATE SCHEMA tenant_a;
CREATE TABLE tenant_a.orders (...);

-- Schema B
CREATE SCHEMA tenant_b;
CREATE TABLE tenant_b.orders (...);

-- App code set search_path per request:
SET search_path TO tenant_a;
SELECT * FROM orders;  -- chỉ thấy data của tenant_a
```

**Ưu:**

- Isolation tốt hơn (RLS theo schema, hoặc search_path).
- Dễ backup riêng tenant (pg_dump schema).
- Schema customization per tenant (enterprise customer request custom columns).

**Nhược:**

- Schema migration phức tạp (phải migrate N schemas — dùng tool như Squash, Flyway multi-schema).
- PostgreSQL connection pool tăng theo số schema (mỗi schema có thể cần separate pool).
- Schema count limit (PostgreSQL OK với 10,000 schemas, nhưng management phức tạp).

**Use-case:** Growth-stage SaaS, need per-tenant backup, moderate customization.

#### DB-per-tenant

**Architecture:** Mỗi tenant có riêng DB instance.

```java
// Tenant A
jdbc:postgresql://host/tenant_a_db

// Tenant B
jdbc:postgresql://host/tenant_b_db
```

**Ưu:**

- Isolation tuyệt đối (physical separation).
- Dễ compliance (GDPR, HIPAA) — dedicated DB cho regulated tenant.
- Backup/restore độc lập (không ảnh hưởng tenant khác).
- Dễ customize schema per tenant.

**Nhược:**

- Chi phí cao (10-100x infra cost: connection pool per DB, backup per DB).
- Migration tooling phức tạp (migrate N DBs).
- Monitoring N DBs (Prometheus metrics per DB).
- Cross-tenant analytics khó (phải query nhiều DB, aggregate result).

**Use-case:** Enterprise SaaS, regulated industry, high-value customers (>$10k/month).

### 5.2 Noisy Neighbor — Nguyên nhân, Phát hiện, Giảm thiểu

#### Nguyên nhân

1. **Bulk operation**: import/export 10M records → DB connection pool cạn.
2. **Unoptimized query**: full table scan (quên index) → CPU spike.
3. **Traffic spike**: marketing campaign → 100x normal request rate.
4. **Background job**: report generation → long-running query lock resources.

#### Phát hiện

Monitor per-tenant metrics:

- **CPU time**: `pg_stat_activity` — query duration per tenant.
- **DB connection count**: HikariCP metrics — active connections per tenant.
- **API call rate**: API gateway metrics — requests/sec per tenant.
- **Queue depth**: RabbitMQ/Kafka — pending messages per tenant.

**Alert khi 1 tenant consume > 20% shared resource.**

Tools: Prometheus + custom exporter, Datadog per-tenant tag, Grafana dashboard.

```promql
# Prometheus query: top 5 tenants by DB query time
 topk(5, sum by (tenant_id) (rate(pg_stat_activity_query_duration_seconds[5m])))
```

#### Giảm thiểu

1. **Per-tenant rate limit** (token bucket per tenant_id):

```java
public class TenantRateLimiter {
    private final Map<UUID, TokenBucket> buckets = new ConcurrentHashMap<>();

    public boolean tryAcquire(UUID tenantId, String tier) {
        TokenBucket bucket = buckets.computeIfAbsent(tenantId,
            k -> new TokenBucket(capacityForTier(tier), refillRateForTier(tier)));
        return bucket.tryConsume(1);
    }

    private int capacityForTier(String tier) {
        return switch (tier) {
            case "enterprise" -> 10_000;
            case "pro"        -> 1_000;
            case "free"       -> 100;
            default           -> 50;
        };
    }
}
```

2. **Resource quota**: max DB connection per tenant (HikariCP pool per tenant).
3. **Priority queue**: enterprise tenant → high priority, free tenant → low priority.
4. **Circuit breaker per tenant**: cô lập tenant gây lỗi (Resilience4j CircuitBreaker per tenant).
5. **Dedicated resource cho enterprise tier**: isolated DB pool, dedicated compute.

### 5.3 Tenant Data Partition — Shard, Route, Cache

#### Sharding Strategy

1. **Shard by tenant_id hash** (even distribution):

```java
int shardIndex = Math.abs(tenantId.hashCode() % NUM_SHARDS);
```

2. **Shard by tenant tier** (enterprise → dedicated shard):

```java
String shardKey = "enterprise".equals(tier) ? "enterprise_" + tenantId : "shared";
```

3. **Geographic shard** (EU tenant → EU shard for GDPR):

```java
String shardKey = "eu".equals(region) ? "eu_shard" : "us_shard";
```

#### TenantRouter Component

```java
@Component
public class TenantRouter {

    private final RedisTemplate<String, String> redis;
    private final TenantDataSourceRegistry registry;
    private final CircuitBreaker circuitBreaker;

    /**
     * Resolve tenant_id → DataSource (DB endpoint, schema, shard).
     * Cache mapping trong Redis (TTL 5 phút).
     * Circuit breaker: nếu Redis down → fallback to default DataSource.
     */
    public DataSource route(UUID tenantId) {
        return circuitBreaker.executeSupplier(() -> {
            String cacheKey = "tenant:route:" + tenantId;
            String cached = redis.opsForValue().get(cacheKey);

            if (cached != null) {
                return registry.getDataSource(UUID.fromString(cached));
            }

            // Cache miss → lookup DB
            TenantRoute route = lookupRoute(tenantId);
            redis.opsForValue().set(cacheKey, route.getDataSourceId(), Duration.ofMinutes(5));

            return registry.getDataSource(route.getDataSourceId());
        }, () -> {
            // Fallback: shared DB
            return registry.getDefaultDataSource();
        });
    }

    private TenantRoute lookupRoute(UUID tenantId) {
        // TODO: DB lookup
        return new TenantRoute(tenantId, tenantId);  // 1:1 mapping
    }
}
```

#### Cache Isolation

**Cache key PHẢI include tenant_id:**

```
user:{tenant_id}:{user_id}  ← CORRECT
user:{user_id}              ← WRONG (cache poisoning)
```

**Redis namespace per tenant:**

```
tenant:{tenant_id}:user:{user_id}
tenant:{tenant_id}:session:{session_id}
```

**Prevent cache poisoning** — tenant A không đọc được cache entry của tenant B.

### 5.4 Row-Level Security (RLS) trong PostgreSQL — Chi tiết

#### Setup

```sql
-- 1. Enable RLS
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

-- 2. Force RLS cho cả table owner (trừ superuser)
ALTER TABLE orders FORCE ROW LEVEL SECURITY;

-- 3. Create policy
CREATE POLICY tenant_isolation ON orders
  USING (tenant_id = current_setting('app.current_tenant')::uuid);
```

#### How it works

Mỗi query tự động thêm: `WHERE tenant_id = current_setting('app.current_tenant')::uuid`.

App set session variable trước mỗi query:

```sql
SET LOCAL app.current_tenant = 'aaa-111-aaa';
SELECT * FROM orders;  -- RLS tự động filter
```

#### Ưu điểm

- **Defense-in-depth**: app bug không gây data leak.
- **Đơn giản**: không cần WHERE clause trong app code.
- **Transparent**: dev không cần biết RLS exist.

#### Nhược điểm

- **Performance overhead**: ~5–10% query time (RLS filter).
- **Không áp dụng cho superuser**: phân quyền DB admin cẩn thận.
- **Debug khó**: query trả 0 rows → không biết do RLS filter hay data không exist.

#### Testing

```sql
-- Integration test: verify RLS
BEGIN;
SET LOCAL app.current_tenant = 'aaa-111-aaa';
SELECT COUNT(*) FROM orders WHERE tenant_id = 'bbb-222-bbb';
-- Expected: 0 (RLS block)
COMMIT;
```

### 5.5 Tenant Context Propagation — Async & Reactive

#### Problem: ThreadLocal không propagate sang @Async thread

```java
@Async
public void processInBackground() {
    UUID tenantId = TenantContext.requireCurrentTenant();
    // ERROR: TenantContext not set — worker thread không inherit ThreadLocal
}
```

#### Solution 1: TaskDecorator (Spring)

```java
@Configuration
@EnableAsync
public class AsyncConfig implements AsyncConfigurer {

    @Override
    public Executor getAsyncExecutor() {
        ThreadPoolTaskExecutor executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(10);
        executor.setTaskDecorator(new AsyncTaskDecorator());  // ← propagate context
        executor.initialize();
        return executor;
    }
}
```

#### Solution 2: TransmittableThreadLocal (Alibaba TTL)

```java
// Auto-propagate qua thread pool, executor, completable future
TransmittableThreadLocal<TenantContext> tenantContext = new TransmittableThreadLocal<>();
```

#### Solution 3: Java 21 ScopedValue (Structured Concurrency)

```java
static final ScopedValue<TenantContext> TENANT = ScopedValue.newInstance();

ScopedValue.runWhere(TENANT, ctx, () -> {
    // TENANT available trong scope, auto-propagate sang virtual thread
    CompletableFuture.supplyAsync(() -> {
        TenantContext current = TENANT.get();  // OK
        return process(current);
    });
});
```

#### Reactive Stack (Spring WebFlux)

```java
// Reactor Context propagate qua reactive chain
Mono.deferContextual(ctx -> {
    UUID tenantId = ctx.get("tenantId");
    return orderRepository.findByTenantId(tenantId);
});
```

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — 3 Mô hình Isolation

```mermaid
graph TD
    subgraph "Shared DB, Shared Schema"
        A1[DB Instance] --> A2[Schema: public]
        A2 --> A3[Table: orders]
        A3 --> A4[Row: tenant_id=A]
        A3 --> A5[Row: tenant_id=B]
        A3 --> A6[Row: tenant_id=C]
    end

    subgraph "Shared DB, Schema-per-tenant"
        B1[DB Instance] --> B2[Schema: tenant_a]
        B1 --> B3[Schema: tenant_b]
        B1 --> B4[Schema: tenant_c]
        B2 --> B5[Table: orders]
        B3 --> B6[Table: orders]
        B4 --> B7[Table: orders]
    end

    subgraph "DB-per-tenant"
        C1[DB: tenant_a] --> C2[Table: orders]
        C3[DB: tenant_b] --> C4[Table: orders]
        C5[DB: tenant_c] --> C6[Table: orders]
    end
```

### Diagram 2 — Tenant Request Flow

```mermaid
sequenceDiagram
    participant Client
    participant APIGateway
    participant TenantRouter
    participant Service
    participant DB

    Client->>APIGateway: GET /orders (X-Tenant-ID: aaa)
    APIGateway->>APIGateway: Extract tenant_id from header
    APIGateway->>TenantRouter: Resolve tenant → DataSource
    TenantRouter->>TenantRouter: Cache lookup (Redis)
    TenantRouter-->>Service: DataSource for tenant_a
    Service->>Service: Set TenantContext (ThreadLocal)
    Service->>DB: SET LOCAL app.current_tenant = 'aaa'
    Service->>DB: SELECT * FROM orders
    DB->>DB: RLS filter (tenant_id = 'aaa')
    DB-->>Service: 10 rows (only tenant_a)
    Service-->>APIGateway: Response
    APIGateway-->>Client: 200 OK
    Service->>Service: Clear TenantContext (try-with-resources)
```

### Diagram 3 — Noisy Neighbor Mitigation

```mermaid
graph LR
    A[Tenant Request] --> B[Token Bucket<br/>per-tenant rate limit]
    B --> C{Quota exceeded?}
    C -->|No| D[Priority Queue<br/>tier-based]
    C -->|Yes| E[HTTP 429<br/>Retry-After]
    D --> F[Worker Pool<br/>fair-share scheduling]
    F --> G[DB Connection Pool<br/>per-tenant HikariCP]
    G --> H[Database]
```

**Cách đọc các diagram:**

- Diagram 1: 3 mô hình isolation — từ trái sang phải, isolation tăng, cost tăng.
- Diagram 2: Request flow — tenant_id extract ở gateway, propagate qua service, enforce ở DB (RLS).
- Diagram 3: Noisy neighbor mitigation — rate limit → priority queue → fair-share → dedicated pool.

---

## PART 7 — Real-World Engineering

### 7.1 Slack

**Architecture:** Shared DB (MySQL) với shard by team_id. Mỗi shard chứa ~10,000 teams. Shard routing dùng Vitess. Khi team grow > threshold, migrate sang dedicated shard.

**Lesson:** Start shared, scale by sharding. Migration tooling quan trọng hơn kiến trúc ban đầu.

### 7.2 Salesforce

**Architecture:** Multi-tenant shared DB (Oracle) với row-level isolation. 'Pod' architecture — mỗi pod chứa nhiều org (tenant), pod isolation bằng separate DB instance.

**Lesson:** Hybrid approach — shared cho SMB, dedicated cho enterprise. Cost-efficiency + compliance.

### 7.3 Atlassian (Jira Cloud)

**Architecture:** DB-per-tenant cho Jira Cloud. Mỗi customer có riêng DB (PostgreSQL). Migration từ shared DB → dedicated DB mất 2 năm.

**Lesson:** DB-per-tenant đơn giản hóa operations nhưng migration cost cao. Phù hợp cho high-value enterprise customer.

---

## PART 8 — Failure Scenarios

### Failure 1 — Data Leak (Developer quên WHERE tenant_id)

**Scenario:** Developer quên thêm `WHERE tenant_id = ?` trong query. Tenant A đọc được data của Tenant B.

**Root cause:** App-level isolation (WHERE clause) thay vì DB-level (RLS).

**Prevention:**

- RLS ở DB layer (defense-in-depth).
- Integration test verify cross-tenant query return 0 rows.
- Code review checklist: mọi query phải có tenant_id filter.

**Detection:**

- Audit log: query trả về data từ nhiều tenant_id.
- Alert khi user access data không thuộc tenant.

**Recovery:**

- Revoke access, notify affected tenants, GDPR breach notification (72h).

### Failure 2 — Noisy Neighbor Cascade

**Scenario:** Tenant A chạy bulk import 10M records → DB connection pool cạn → tất cả tenant bị timeout → SLA violation → churn.

**Root cause:** Không có per-tenant resource quota. Shared connection pool.

**Prevention:**

- Per-tenant connection pool (HikariCP pool per tenant).
- Rate limit bulk operation.
- Background job queue với priority.

**Detection:**

- Monitor per-tenant DB connection count, query duration.
- Alert khi 1 tenant > 50% pool.

**Recovery:**

- Kill long-running query của noisy tenant.
- Scale connection pool (temporary).
- Refund SLA credit.

### Failure 3 — Tenant Context Leak (Async task)

**Scenario:** Async task (background job) không inherit TenantContext → query chạy không có tenant_id filter → data leak hoặc wrong data.

**Root cause:** ThreadLocal không propagate sang worker thread.

**Prevention:**

- TaskDecorator trong Spring @Async — copy TenantContext từ caller thread.
- MDC (Mapped Diagnostic Context) cho logging.
- Java 21 ScopedValue (structured concurrency).

**Detection:**

- Log audit: query không có tenant_id context.
- Test: async task verify TenantContext present.

**Recovery:**

- Fix TaskDecorator. Audit async task history, notify affected tenants.

### Failure 4 — Cache Poisoning

**Scenario:** Cache key không include tenant_id → Tenant A đọc cached data của Tenant B.

**Root cause:** Cache key design thiếu tenant dimension.

**Prevention:**

- Cache key format: `{tenant_id}:{entity}:{id}`.
- Redis namespace per tenant.
- Cache invalidation include tenant_id.

**Detection:**

- Cache hit analysis: user access data không thuộc tenant.
- Test: verify cache isolation.

**Recovery:**

- Flush cache. Fix cache key generation. Audit cache access log.

---

## PART 9 — Engineering Trade-offs (bảng)

### Bảng 1 — Isolation Model Trade-offs

| Model | Cost | Isolation | Operational Complexity | Best khi | Worst khi |
|---|---|---|---|---|---|
| Shared DB (row-level) | $ (rẻ nhất) | Thấp (app-level) | Đơn giản (1 DB) | Early-stage, SMB, <1000 tenants | Regulated industry, enterprise |
| Schema-per-tenant | $$ (trung bình) | Trung bình (schema-level) | Trung bình (N schemas) | Growth-stage, need per-tenant backup | >10,000 tenants (management phức tạp) |
| DB-per-tenant | $$$ (đắt nhất, 10-100x) | Cao (physical) | Phức tạp (N DBs) | Enterprise, regulated, >$10k/month | Cost-sensitive, <1000 tenants |

### Bảng 2 — Noisy Neighbor Mitigation Trade-offs

| Strategy | Cost | Complexity | Effectiveness | Best khi |
|---|---|---|---|---|
| Per-tenant rate limit | Thấp | Đơn giản | Trung bình (chỉ limit request rate) | API-heavy workload |
| Per-tenant connection pool | Trung bình | Trung bình | Cao (isolate DB resource) | DB-heavy workload |
| Priority queue | Thấp | Trung bình | Trung bình (priority-based) | Mixed tier (free/pro/enterprise) |
| Dedicated resource (enterprise) | Cao (10-100x) | Phức tạp | Tuyệt đối (physical isolation) | Enterprise tier, regulated |

### Bảng 3 — Tenant Context Propagation Trade-offs

| Method | Complexity | Performance | Best khi |
|---|---|---|---|
| ThreadLocal + try-with-resources | Đơn giản | Nhanh nhất | Sync request (Spring MVC) |
| TaskDecorator (@Async) | Trung bình | Nhanh | Spring @Async worker |
| TransmittableThreadLocal (TTL) | Trung bình | Nhanh | Complex thread pool, CompletableFuture |
| Java 21 ScopedValue | Đơn giản | Nhanh nhất | Virtual thread, structured concurrency |
| Reactor Context | Phức tạp | Trung bình | Reactive stack (WebFlux) |

### Decision Framework (4 câu hỏi)

1. **Số lượng tenant?** <1000 → Shared DB. 1000–10,000 → Schema-per-tenant hoặc hybrid. >10,000 → DB-per-tenant cho enterprise.
2. **Compliance requirement?** GDPR/HIPAA → DB-per-tenant cho regulated tenant. Không → Shared DB OK.
3. **Customer tier?** Enterprise (>$10k/month) → dedicated DB. Pro → schema riêng hoặc shared với RLS. Free → shared DB.
4. **Migration capability?** Có migration tooling → start shared, migrate up. Không → start simple nhất có thể.

---

## PART 10 — Hands-on Labs

### Lab 1 — Cài đặt Row-Level Security (RLS) trong PostgreSQL (30–45 phút)

**Objective:** Triển khai RLS để ngăn cross-tenant data access. Verify tenant A không đọc được data của tenant B.

**Requirements:**

1. Tạo PostgreSQL DB với 2 table: `tenants (id, name)`, `orders (id, tenant_id, amount)`.
2. Insert 2 tenant và 10 orders cho mỗi tenant.
3. Enable RLS: `ALTER TABLE orders ENABLE ROW LEVEL SECURITY;`
4. Create policy: `CREATE POLICY tenant_isolation ON orders USING (tenant_id = current_setting('app.current_tenant')::uuid);`
5. Test: `SET app.current_tenant = 'tenant_a_uuid'; SELECT * FROM orders;` → expect 10 rows.
6. Test cross-tenant: `SET app.current_tenant = 'tenant_b_uuid'; SELECT * FROM orders WHERE tenant_id = 'tenant_a_uuid';` → expect 0 rows (RLS block).
7. Verify: Attempt INSERT với wrong tenant_id → expect error hoặc silent filter.

**Starter code:**

```sql
-- Setup
CREATE TABLE tenants (id UUID PRIMARY KEY, name TEXT);
CREATE TABLE orders (id UUID PRIMARY KEY, tenant_id UUID REFERENCES tenants(id), amount DECIMAL);

INSERT INTO tenants VALUES ('aaa-111-aaa', 'Tenant A'), ('bbb-222-bbb', 'Tenant B');

INSERT INTO orders (id, tenant_id, amount)
SELECT gen_random_uuid(), 'aaa-111-aaa', 100 + i
FROM generate_series(1, 10) AS i;

INSERT INTO orders (id, tenant_id, amount)
SELECT gen_random_uuid(), 'bbb-222-bbb', 200 + i
FROM generate_series(1, 10) AS i;

-- Enable RLS
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON orders
  USING (tenant_id = current_setting('app.current_tenant')::uuid);

-- Test
BEGIN;
SET LOCAL app.current_tenant = 'aaa-111-aaa';
SELECT COUNT(*) FROM orders;  -- Expected: 10
SELECT COUNT(*) FROM orders WHERE tenant_id = 'bbb-222-bbb';  -- Expected: 0 (RLS block)
COMMIT;
```

**Acceptance criteria:**

1. AC1: Query với `SET app.current_tenant` chỉ trả về orders của tenant đó.
2. AC2: Cross-tenant query (WHERE tenant_id = other_tenant) trả về 0 rows.
3. AC3: Attempt INSERT với tenant_id ≠ current_setting → error hoặc row không visible.

**Bonus:** Benchmark query performance với RLS enabled vs disabled. Report overhead %.

### Lab 2 — Tenant-aware Rate Limiting với Token Bucket (45–60 phút)

**Objective:** Cài đặt per-tenant rate limit ngăn noisy neighbor. Verify tenant vượt quota bị throttle.

**Requirements:**

1. Cài đặt `TokenBucket` class (Java/TypeScript) với capacity, refill_rate per tenant.
2. `TenantRateLimitFilter` (Spring/Express) → extract tenant_id, check token bucket.
3. Redis-backed token bucket → store per-tenant token count (key: `rate_limit:{tenant_id}`).
4. Test: Send 100 requests/second cho tenant A (quota: 50 req/s). Expect 50 success, 50 throttled (HTTP 429).
5. Test: Tenant B (quota: 100 req/s) không bị ảnh hưởng bởi tenant A's throttling.
6. Monitor: Log throttled requests per tenant. Alert khi 1 tenant > 80% quota.

**Starter code (Java):**

```java
public class TokenBucket {
    private final int capacity;
    private final double refillRate;  // tokens per second
    private double tokens;
    private long lastRefillTime;

    public TokenBucket(int capacity, double refillRate) {
        this.capacity = capacity;
        this.refillRate = refillRate;
        this.tokens = capacity;
        this.lastRefillTime = System.nanoTime();
    }

    public synchronized boolean tryConsume(int count) {
        refill();
        if (tokens >= count) {
            tokens -= count;
            return true;
        }
        return false;
    }

    private void refill() {
        long now = System.nanoTime();
        double elapsed = (now - lastRefillTime) / 1_000_000_000.0;
        tokens = Math.min(capacity, tokens + elapsed * refillRate);
        lastRefillTime = now;
    }
}

public class TenantRateLimitFilter implements Filter {
    private final Map<UUID, TokenBucket> buckets = new ConcurrentHashMap<>();

    @Override
    public void doFilter(ServletRequest req, ServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        UUID tenantId = TenantContext.requireCurrentTenant();
        String tier = TenantContext.current().get().getTenantTier();

        TokenBucket bucket = buckets.computeIfAbsent(tenantId,
            k -> new TokenBucket(capacityForTier(tier), refillRateForTier(tier)));

        if (!bucket.tryConsume(1)) {
            ((HttpServletResponse) res).sendError(429, "Rate limit exceeded");
            return;
        }

        chain.doFilter(req, res);
    }

    private int capacityForTier(String tier) {
        return switch (tier) {
            case "enterprise" -> 10_000;
            case "pro"        -> 1_000;
            case "free"       -> 100;
            default           -> 50;
        };
    }

    private double refillRateForTier(String tier) {
        return capacityForTier(tier);  // refill to capacity per second
    }
}
```

**Acceptance criteria:**

1. AC1: Tenant vượt quota nhận HTTP 429 với Retry-After header.
2. AC2: Tenant khác không bị ảnh hưởng (independent token bucket).
3. AC3: Token bucket refill đúng rate (verify bằng time-based test).

**Bonus:** Implement tier-based quota (free: 10 req/s, pro: 100 req/s, enterprise: 1000 req/s).

### Lab 3 — AbstractRoutingDataSource — Dynamic DB Routing (45–60 phút)

**Objective:** Cài đặt Spring AbstractRoutingDataSource để route request tới đúng DB per tenant. Verify tenant A dùng DB_A, tenant B dùng DB_B.

**Requirements:**

1. Tạo 2 PostgreSQL DB: `tenant_a_db`, `tenant_b_db`. Mỗi DB có table `users (id, name, tenant_id)`.
2. Cài đặt `TenantDataSourceRegistry` → map tenant_id → DataSource (HikariCP pool).
3. Extend `AbstractRoutingDataSource`, override `determineCurrentLookupKey()` → return `TenantContext.getCurrentTenant()`.
4. Spring Filter: extract tenant_id từ header `X-Tenant-ID`, set TenantContext.
5. Test: Request với `X-Tenant-ID: tenant_a` → query users table → expect data from `tenant_a_db`.
6. Test: Request với `X-Tenant-ID: tenant_b` → expect data from `tenant_b_db`.
7. Verify: Connection pool isolation — tenant_a connection không reuse cho tenant_b.

**Starter code:**

```java
@Configuration
public class DataSourceConfig {

    @Bean
    public DataSource dataSource(TenantDataSourceRegistry registry) {
        TenantRoutingDataSource routing = new TenantRoutingDataSource();

        // Default DataSource (shared DB)
        HikariDataSource defaultDs = new HikariDataSource();
        defaultDs.setJdbcUrl("jdbc:postgresql://localhost/shared_db");

        Map<Object, DataSource> targetMap = new HashMap<>();
        targetMap.put("default", defaultDs);

        routing.setTargetDataSources(targetMap);
        routing.setDefaultTargetDataSource(defaultDs);

        return routing;
    }
}

@RestController
public class UserController {

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @GetMapping("/api/users")
    public List<Map<String, Object>> getUsers() {
        UUID tenantId = TenantContext.requireCurrentTenant();
        return jdbcTemplate.queryForList("SELECT * FROM users");
        // AbstractRoutingDataSource tự động route tới đúng DB
    }
}
```

**Acceptance criteria:**

1. AC1: Request với tenant_a header chỉ query tenant_a_db.
2. AC2: Request với tenant_b header chỉ query tenant_b_db.
3. AC3: Connection pool per tenant (verify bằng HikariCP metrics).

**Bonus:** Implement lazy DataSource initialization — chỉ create pool khi tenant first access.

---

## PART 11 — Staff Engineer Perspective

**Case Study: Migration từ Shared DB sang DB-per-tenant tại Enterprise SaaS**

Công ty SaaS B2B (project management tool) có 5,000 customer. 90% SMB (10–100 users), 10% enterprise (1,000+ users). Enterprise customer yêu cầu dedicated DB cho compliance (SOC 2, HIPAA). Kiến trúc hiện tại: Shared PostgreSQL DB, row-level isolation (tenant_id column).

**Problem:**

1. Enterprise customer churn vì không có dedicated DB.
2. Noisy neighbor: 1 enterprise customer chạy bulk report → ảnh hưởng 4,999 customer khác.
3. Backup/restore toàn bộ DB mất 6h, không thể restore riêng 1 customer.
4. GDPR data export chậm (phải filter 5,000 tenant trong 1 DB).

**Solution:**

**Phase 1:** Identify enterprise customer (>500 users hoặc trả >$5k/month) → 500 customer. Migrate họ sang DB-per-tenant. Giữ 4,500 SMB trên shared DB.

**Phase 2:** Cài đặt TenantRouter → resolve customer_id → DB endpoint (shared_db hoặc dedicated_db_{customer_id}). Cache mapping trong Redis.

**Phase 3:** Data migration tool: Export customer data từ shared DB (`pg_dump` với `WHERE tenant_id = ?`), import sang dedicated DB. Dual-write period 1 tuần (write cả 2 DB, read từ dedicated DB).

**Phase 4:** Monitoring: Per-customer metrics (query latency, error rate, DB size). Alert khi dedicated DB > 80% CPU. Auto-scale dedicated DB (vertical scale: increase instance size).

**Outcome:**

1. Enterprise churn giảm 50% (có dedicated DB).
2. Noisy neighbor eliminated cho enterprise (isolated DB).
3. Backup time giảm từ 6h → 15 phút (per-customer DB).
4. GDPR export tăng tốc 10x (không cần filter).
5. Infra cost tăng 3x (500 dedicated DB), nhưng revenue tăng 20% (enterprise customer retention + new enterprise sale).

**Lessons learned:**

1. **Migration tooling quan trọng hơn kiến trúc ban đầu.** Đầu tư sớm vào data export/import tool.
2. **Hybrid approach (shared + dedicated) phù hợp cho most SaaS.** Không cần all-or-nothing.
3. **TenantRouter là critical component** — phải có circuit breaker, fallback, cache. Router failure → toàn bộ system down.
4. **Monitoring per-tenant metrics là must-have.** Không thể optimize gì không đo được.
5. **Communication với customer quan trọng.** Inform enterprise customer trước 3 tháng về migration. Provide rollback plan.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. Mô hình isolation nào phù hợp nhất cho SaaS early-stage (<1000 tenant, cost-sensitive)?
   - A) DB-per-tenant
   - B) Schema-per-tenant
   - C) Shared DB (row-level isolation)
   - D) Hybrid (shared + dedicated)

2. Nguyên nhân chính của Noisy Neighbor trong multi-tenant system là gì?
   - A) Thiếu encryption
   - B) Shared resource không có per-tenant quota
   - C) Database quá cũ
   - D) Network latency cao

3. Row-Level Security (RLS) trong PostgreSQL hoạt động ở layer nào?
   - A) Application layer
   - B) Network layer
   - C) Database engine layer
   - D) OS layer

4. Khi migrate từ Shared DB sang DB-per-tenant, chiến lược nào giảm risk nhất?
   - A) Big Bang migration (migrate tất cả 1 lần)
   - B) Dual-write period (write cả 2 DB, read từ new DB)
   - C) Không migrate, giữ shared DB
   - D) Migrate chỉ data, không migrate schema

5. Cache key nào ĐÚNG cho multi-tenant system?
   - A) `user:{user_id}`
   - B) `{tenant_id}:user:{user_id}`
   - C) `user:{user_id}:{timestamp}`
   - D) `{session_id}:user`

### 3 câu ngắn (trả lời 3–5 câu)

6. So sánh 3 mô hình isolation (Shared DB, Schema-per-tenant, DB-per-tenant) theo 3 tiêu chí: cost, isolation level, operational complexity. Cho ví dụ use-case phù hợp cho mỗi mô hình.

7. Giải thích tại sao `ThreadLocal<TenantContext>` không tự động propagate sang @Async worker thread trong Spring. Đề xuất 2 cách fix.

8. Bạn phát hiện 1 tenant đang consume 80% DB connection pool. Đề xuất 3 giải pháp ngắn hạn (ngay lập tức) và 3 giải pháp dài hạn (kiến trúc).

### 2 câu mở (phân tích)

9. Thiết kế kiến trúc multi-tenant cho SaaS có 50,000 customer: 45,000 SMB (free tier), 4,500 pro ($50/month), 500 enterprise ($10k/month). Yêu cầu: (1) Enterprise có dedicated DB, (2) Pro có schema riêng, (3) SMB dùng shared DB. Vẽ architecture diagram, mô tả TenantRouter, và giải thích migration strategy.

10. Thiết kế hệ thống tenant-aware rate limiting cho API gateway. Yêu cầu: (1) Per-tenant quota (free: 100 req/min, pro: 1000 req/min, enterprise: 10,000 req/min), (2) Distributed rate limit (multi-node API gateway), (3) Graceful degradation (khi Redis down, fallback to local rate limit). Mô tả data structure, algorithm, và failure handling.

### 1 câu essay (phân tích sâu)

11. Phân tích trade-off giữa 'start simple (Shared DB) và migrate later' vs 'start complex (DB-per-tenant) from day 1'. Với kinh nghiệm Staff Engineer, bạn sẽ khuyên startup 10-person team chọn chiến lược nào? Argument với 3 lý do cụ thể, kèm ví dụ thực tế từ công ty SaaS nổi tiếng (Slack, Salesforce, Atlassian).

---

## PART 13 — Flashcards (≥5)

1. **Q:** 3 mô hình isolation trong multi-tenancy?
   **A:** (1) Shared DB, Shared Schema (row-level isolation) — cheapest, least isolation. (2) Shared DB, Schema-per-tenant — balanced. (3) DB-per-tenant — most expensive, strongest isolation.

2. **Q:** Noisy Neighbor là gì?
   **A:** Hiện tượng 1 tenant consume quá mức shared resource (CPU, DB connection, bandwidth) → ảnh hưởng performance của tenant khác. Giải pháp: per-tenant quota, rate limit, priority queue, dedicated resource.

3. **Q:** Row-Level Security (RLS) trong PostgreSQL hoạt động thế nào?
   **A:** RLS tự động filter row dựa trên policy (ví dụ: `WHERE tenant_id = current_setting('app.current_tenant')`). App set session variable trước mỗi query, DB engine enforce isolation. Defense-in-depth: app bug không gây data leak.

4. **Q:** TenantRouter là gì?
   **A:** Component resolve tenant_id → data source (DB endpoint, schema, shard). Cache mapping trong Redis. Critical path: router failure → toàn bộ system down. Must have: circuit breaker, fallback, health check.

5. **Q:** Tại sao ThreadLocal không propagate sang @Async thread?
   **A:** ThreadLocal bind to specific thread. @Async chạy trên worker thread (khác caller thread). Fix: (1) TaskDecorator copy TenantContext từ caller → worker. (2) TransmittableThreadLocal (Alibaba TTL library). (3) Java 21 ScopedValue (structured concurrency).

6. **Q:** Cache key design cho multi-tenant?
   **A:** Phải include tenant_id: `{tenant_id}:{entity}:{id}`. Ví dụ: `tenant_abc:user:123`. Prevent cache poisoning — tenant A không đọc được cached data của tenant B. Redis namespace per tenant: `tenant:{tenant_id}:*`.

7. **Q:** Khi nào nên dùng DB-per-tenant?
   **A:** (1) Enterprise customer trả >$10k/month. (2) Regulated industry (healthcare, finance) yêu cầu physical isolation. (3) Customer yêu cầu dedicated backup/restore. (4) Custom schema per tenant. Trade-off: 10–100x infra cost.

8. **Q:** Migration strategy từ Shared DB sang DB-per-tenant?
   **A:** (1) Identify target tenant (enterprise). (2) Export data (`pg_dump WHERE tenant_id = ?`). (3) Import sang dedicated DB. (4) Dual-write period 1 tuần (write cả 2 DB, read từ new DB). (5) Cutover (read + write từ new DB). (6) Monitor 1 tuần. (7) Rollback plan: revert to shared DB nếu có lỗi.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

Multi-tenancy có **3 mô hình isolation**: Shared DB (row-level, rẻ nhất, least isolation), Schema-per-tenant (balanced), DB-per-tenant (đắt nhất, strongest isolation). **Không có mô hình 'tốt nhất'**, chỉ có mô hình 'phù hợp nhất' cho stage và risk profile. **Noisy Neighbor** là hệ quả tất yếu của shared resource — giải pháp: per-tenant quota, rate limit, priority queue, dedicated resource cho enterprise. **Row-Level Security (RLS)** ở DB layer an toàn hơn app-level filter (WHERE clause) — defense-in-depth. **TenantContext** phải propagate qua mọi layer: API gateway → service → DB → cache → queue → log. Missing ở đâu → bug hoặc data leak. **Start simple (Shared DB), migrate up (DB-per-tenant)** khi cần. Migration tooling đầu tư sớm. **Hybrid approach (shared + dedicated)** phù hợp cho most SaaS. **Monitoring per-tenant metrics** là must-have — không thể optimize gì không đo được.

### Completion checklist (localStorage)

- [ ] Phân biệt được 3 mô hình isolation và khi nào dùng mô hình nào (trả lời không nhìn tài liệu).
- [ ] Cài đặt được TenantContext propagation qua ThreadLocal + TaskDecorator (PART 3 Code 1).
- [ ] Triển khai được RLS trong PostgreSQL, verify cross-tenant query return 0 rows (Lab 1).
- [ ] Cài đặt được tenant-aware rate limiting với token bucket, verify throttling (Lab 2).
- [ ] Thiết kế được TenantRouter với cache, circuit breaker, fallback (PART 5.3).
- [ ] Implement được AbstractRoutingDataSource cho DB-per-tenant (Lab 3).
- [ ] Trả lời được 5+3+2+1 câu assessment (tự chấm, không đáp án).
- [ ] Kể lại được case study migration Shared DB → DB-per-tenant kèm 4 phases và outcome (PART 11).

**Bài tiếp theo:** Lesson 76 — FinOps & Capacity Planning: Right-sizing, Reserved Instance, Spot Instance, Cost Allocation per Tenant.
