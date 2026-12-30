# Lesson 37: Connection Pooling và Resource Management

## PART 1 — Learning Objectives

**Tên bài**: "Connection Pooling và Resource Management — Khi database chết vì... quá nhiều kết nối"

**Module**: Performance (Stage 5) — Lesson 37

**Sau bài học này, học viên có thể**:

1. Giải thích tại sao tạo/mở kết nối mới (TCP + TLS + auth) đắt gấp hàng trăm lần tái sử dụng kết nối từ pool
2. Phân tích được Little's Law (L = λ × W) và áp dụng tính max pool size cho hệ thống thực
3. Đọc/hiểu các chỉ số HikariCP (active, idle, wait, timeout) và generic-pool metrics để tuning
4. Nhận diện & xử lý connection leak, pool exhaustion, thundering herd khi pool cạn
5. Thiết kế strategy quản lý resource vượt DB: HTTP client pool, thread pool, file handle, Redis pool; liên hệ backpressure (bài 38)

**Prerequisites**:

- Bài 36 (profiling, đo bottleneck)
- Kiến thức JDBC/SQL cơ bản
- async/await & event loop Node.js
- Biết thread vs event loop

**Estimated time**: 90–120 phút (đọc 40', code lab 50', assessment 30')

**Liên hệ bài trước/sau**:

- Bài 36 cung cấp cách *đo* (profiling) → bài này *sửa* bottleneck tài nguyên
- Bài 38 đi tiếp bằng async + backpressure khi pool vẫn không đủ

---

## PART 2 — Problem First

### Câu chuyện production thực tế

**Black Friday 0h00** — e-commerce checkout API p99 nhảy từ 120ms → 8s, toàn bộ service trả 503, DB `max_connections=100` đầy, 400 pod mỗi pod gửi 50 kết nối idle chưa bao giờ trả về.

**Các triệu chứng quỷ quyệt**:

```
HikariPool-1 - Connection is not available, request timed out after 30000ms
FATAL: sorry, too many clients already
Thread pool đầy, GC pressure vì hàng nghìn socket object
```

**Câu hỏi Socratic mở đầu**:

> "Vì sao 10 pod × 50 connection lại phá DB trong khi chỉ có 200 request/giây? Kết nối là tài nguyên *nội bộ* hay *chia sẻ*?"

**Đường đi từ symptom → root cause**:

1. **Symptom**: p99 tăng vọt, timeout, 503
2. **Investigation**: DB `max_connections` đầy, nhưng CPU/IO không cao
3. **Root cause**: Pool size config sai + connection leak (không close) + không có giới hạn concurrency
4. **Impact**: Toàn bộ hệ thống chết, không chỉ 1 service

**Câu hỏi định hướng cả bài**:

- Pool bao nhiêu là đủ? Bao nhiêu là quá?
- Làm sao biết đang leak?
- Khi pool cạn, nên tăng pool hay giảm request?

---

## PART 3 — Runnable Code First

### Code 1: Java 17 + HikariCP — Đo hiệu quả pool vs không pool

**Setup**:

- Maven: `com.zaxxer:HikariCP:5.1.0` + `org.postgresql:postgresql` (hoặc H2 để test không cần cài PG)
- Database: PostgreSQL local hoặc H2 in-memory

**Source code** (`PoolBenchmark.java`):

```java
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Random;
import java.util.concurrent.atomic.AtomicInteger;

public class PoolBenchmark {
    
    private static final String JDBC_URL = "jdbc:h2:mem:testdb;DB_CLOSE_DELAY=-1";
    private static final String USER = "sa";
    private static final String PASSWORD = "";
    private static final int TOTAL_QUERIES = 500;
    
    public static void main(String[] args) throws Exception {
        // Initialize database
        try (Connection conn = DriverManager.getConnection(JDBC_URL, USER, PASSWORD)) {
            conn.createStatement().execute(
                "CREATE TABLE IF NOT EXISTS users (id INT PRIMARY KEY, name VARCHAR(100), balance DECIMAL(10,2))"
            );
            try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO users (id, name, balance) VALUES (?, ?, ?)")) {
                for (int i = 1; i <= 1000; i++) {
                    ps.setInt(1, i);
                    ps.setString(2, "User" + i);
                    ps.setDouble(3, 1000.0);
                    ps.addBatch();
                }
                ps.executeBatch();
            }
        }
        
        System.out.println("=== Connection Pool Benchmark ===\n");
        
        // Scenario A: No pool (new connection per query)
        System.out.println("Scenario A: No Pool (new connection per query)");
        benchmarkNoPool();
        
        System.out.println("\n---\n");
        
        // Scenario B: HikariCP pool (10 connections)
        System.out.println("Scenario B: HikariCP Pool (10 connections)");
        benchmarkWithPool(10, false);
        
        System.out.println("\n---\n");
        
        // Scenario C: Pool with leak (10% connections not closed)
        System.out.println("Scenario C: Pool with Leak (10% connections not closed)");
        benchmarkWithPool(10, true);
    }
    
    private static void benchmarkNoPool() throws SQLException {
        long startTime = System.nanoTime();
        AtomicInteger connectionsCreated = new AtomicInteger(0);
        
        for (int i = 0; i < TOTAL_QUERIES; i++) {
            try (Connection conn = DriverManager.getConnection(JDBC_URL, USER, PASSWORD);
                 PreparedStatement ps = conn.prepareStatement(
                     "SELECT id, name, balance FROM users WHERE id = ?")) {
                connectionsCreated.incrementAndGet();
                ps.setInt(1, (i % 1000) + 1);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        rs.getString("name");
                    }
                }
            }
        }
        
        long totalTime = System.nanoTime() - startTime;
        double avgLatencyMs = (totalTime / 1_000_000.0) / TOTAL_QUERIES;
        
        System.out.printf("  Total time: %.2f ms%n", totalTime / 1_000_000.0);
        System.out.printf("  Average latency: %.2f ms/query%n", avgLatencyMs);
        System.out.printf("  Connections created: %d%n", connectionsCreated.get());
    }
    
    private static void benchmarkWithPool(int poolSize, boolean simulateLeak) throws SQLException {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl(JDBC_URL);
        config.setUsername(USER);
        config.setPassword(PASSWORD);
        config.setMaximumPoolSize(poolSize);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(5000);
        config.setIdleTimeout(60000);
        config.setMaxLifetime(600000);
        config.setLeakDetectionThreshold(2000);
        
        try (HikariDataSource ds = new HikariDataSource(config)) {
            long startTime = System.nanoTime();
            AtomicInteger successfulQueries = new AtomicInteger(0);
            AtomicInteger failedQueries = new AtomicInteger(0);
            Random rand = new Random(42);
            
            for (int i = 0; i < TOTAL_QUERIES; i++) {
                Connection conn = null;
                boolean leaked = false;
                try {
                    conn = ds.getConnection();
                    try (PreparedStatement ps = conn.prepareStatement(
                        "SELECT id, name, balance FROM users WHERE id = ?")) {
                        ps.setInt(1, (i % 1000) + 1);
                        try (ResultSet rs = ps.executeQuery()) {
                            if (rs.next()) {
                                rs.getString("name");
                            }
                        }
                    }
                    successfulQueries.incrementAndGet();

                    // Simulate leak: ~10% of connections not closed
                    leaked = simulateLeak && rand.nextInt(10) == 0;
                } catch (SQLException e) {
                    failedQueries.incrementAndGet();
                    if (failedQueries.get() <= 3) {
                        System.out.printf("  Query %d failed: %s%n", i, e.getMessage());
                    }
                    if (failedQueries.get() >= 3) {
                        System.out.println("  (pool exhausted — dừng sớm, không chờ connectionTimeout × query còn lại)");
                        break;
                    }
                } finally {
                    // leaked = true → quên close → connection không bao giờ trả về pool
                    if (conn != null && !leaked) {
                        conn.close();
                    }
                }
            }
            
            long totalTime = System.nanoTime() - startTime;
            double avgLatencyMs = (totalTime / 1_000_000.0) / successfulQueries.get();
            
            System.out.printf("  Total time: %.2f ms%n", totalTime / 1_000_000.0);
            System.out.printf("  Successful queries: %d%n", successfulQueries.get());
            System.out.printf("  Failed queries: %d%n", failedQueries.get());
            if (successfulQueries.get() > 0) {
                System.out.printf("  Average latency: %.2f ms/query%n", avgLatencyMs);
            }
            System.out.printf("  Pool metrics - Total: %d, Active: %d, Idle: %d%n",
                ds.getHikariPoolMXBean().getTotalConnections(),
                ds.getHikariPoolMXBean().getActiveConnections(),
                ds.getHikariPoolMXBean().getIdleConnections());
        }
    }
}
```

**Cách chạy**:

```bash
# Download dependencies
curl -O https://repo1.maven.org/maven2/com/zaxxer/HikariCP/5.1.0/HikariCP-5.1.0.jar
curl -O https://repo1.maven.org/maven2/com/h2database/h2/2.2.224/h2-2.2.224.jar
curl -O https://repo1.maven.org/maven2/org/slf4j/slf4j-api/2.0.9/slf4j-api-2.0.9.jar
curl -O https://repo1.maven.org/maven2/org/slf4j/slf4j-simple/2.0.9/slf4j-simple-2.0.9.jar

# Compile and run
javac -cp HikariCP-5.1.0.jar:h2-2.2.224.jar:slf4j-api-2.0.9.jar PoolBenchmark.java
java -cp .:HikariCP-5.1.0.jar:h2-2.2.224.jar:slf4j-api-2.0.9.jar:slf4j-simple-2.0.9.jar PoolBenchmark
```

**Expected output** (số liệu thực từ lần chạy):

```
=== Connection Pool Benchmark ===

Scenario A: No Pool (new connection per query)
  Total time: 217.27 ms
  Average latency: 0.43 ms/query
  Connections created: 500

---

Scenario B: HikariCP Pool (10 connections)
  Total time: 50.13 ms
  Successful queries: 500
  Failed queries: 0
  Average latency: 0.10 ms/query
  Pool metrics - Total: 1, Active: 0, Idle: 1

---

Scenario C: Pool with Leak (10% connections not closed)
[HikariPool-2 housekeeper] WARN - Connection leak detection triggered for conn502
  Query 56 failed: HikariPool-2 - Connection is not available, request timed out after 5000ms (total=10, active=10, idle=0, waiting=0)
  Query 57 failed: HikariPool-2 - Connection is not available, request timed out after 5000ms (total=10, active=10, idle=0, waiting=0)
  Query 58 failed: HikariPool-2 - Connection is not available, request timed out after 5000ms (total=10, active=10, idle=0, waiting=0)
  (pool exhausted — dừng sớm, không chờ connectionTimeout × query còn lại)
  Total time: 15327.65 ms
  Successful queries: 56
  Failed queries: 3
  Average latency: 273.71 ms/query
  Pool metrics - Total: 10, Active: 10, Idle: 0
```

**Giải thích từng bước**:

1. **Scenario A (No Pool)**: Mỗi query tạo connection mới → 500 connection được tạo, tốn 217ms
2. **Scenario B (Pool)**: Tái sử dụng 10 connection → chỉ 50ms, nhanh gấp 4.3 lần
3. **Scenario C (Leak)**: 10% connection không close → pool cạn sau ~56 query (10 leak × seed Random(42)), timeout

**Cấu hình HikariCP quan trọng**:

- `maximumPoolSize`: Số connection tối đa (10 trong ví dụ)
- `minimumIdle`: Số connection idle tối thiểu (2)
- `connectionTimeout`: Thời gian chờ khi pool cạn (5000ms)
- `idleTimeout`: Thời gian connection có thể idle trước khi đóng (60s)
- `maxLifetime`: Tuổi thọ tối đa của connection (600s)
- `leakDetectionThreshold`: Phát hiện leak sau X giây không close (2000ms)

**Cách kiểm tra**:

- So sánh log HikariCP metrics: `total`, `active`, `idle`
- JFR recording: `jdk.JavaMonitorEnter`, socket events
- Leak detection: stack trace chỉ đúng dòng code leak

---

### Code 2: TypeScript/Node.js — Pool `pg` + `generic-pool`

**Ví dụ 1**: `pg` Pool cơ bản

```typescript
import { Pool } from 'pg';

// Pool configuration
const pool = new Pool({
  host: 'localhost',
  database: 'mydb',
  user: 'postgres',
  password: 'secret',
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

// Measure throughput
async function benchmark() {
  const start = Date.now();
  const queries = 500;
  
  for (let i = 0; i < queries; i++) {
    await pool.query('SELECT $1::text as name', [`User${i}`]);
  }
  
  const elapsed = Date.now() - start;
  console.log(`Total: ${elapsed}ms, Avg: ${(elapsed / queries).toFixed(2)}ms/query`);
  console.log(`Pool stats - Total: ${pool.totalCount}, Idle: ${pool.idleCount}, Waiting: ${pool.waitingCount}`);
}

benchmark().catch(console.error);
```

**Ví dụ 2**: Leak detection với `generic-pool`

```typescript
import { createPool } from 'generic-pool';
import { Client } from 'pg';

const pool = createPool(
  {
    create: async () => {
      const client = new Client({
        host: 'localhost',
        database: 'mydb',
        user: 'postgres',
        password: 'secret',
      });
      await client.connect();
      return client;
    },
    destroy: async (client) => {
      await client.end();
    },
    validate: async (client) => {
      try {
        await client.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
  },
  {
    max: 10,
    min: 2,
    idleTimeoutMillis: 30000,
    acquireTimeoutMillis: 5000,
    evictionRunIntervalMillis: 1000,
  }
);

// Leak scenario: forget to release
async function leakyHandler() {
  const client = await pool.acquire();
  
  // Bug: early return without release
  if (Math.random() < 0.1) {
    return; // LEAK! Connection not released
  }
  
  try {
    await client.query('SELECT 1');
  } finally {
    await pool.release(client);
  }
}

// Monitor pool
setInterval(() => {
  console.log(`Pool - Size: ${pool.size}, Available: ${pool.available}, Pending: ${pool.pending}`);
}, 5000);

// Run leaky handler
for (let i = 0; i < 100; i++) {
  leakyHandler().catch(console.error);
}
```

**Expected output**:

```
Pool - Size: 10, Available: 0, Pending: 5  // waitingCount > 0 = pool thiếu
Pool - Size: 10, Available: 0, Pending: 15
Pool - Size: 10, Available: 0, Pending: 25
```

**Cách kiểm tra**:

- `node --trace-warnings`: xem warning khi pool cạn
- Log event `'error'` trên pool
- Stress test bằng `autocannon`/`artillery`

---

## PART 4 — First Principles Explanation

### Bản chất của kết nối database

Kết nối DB = **TCP handshake** + **(TLS)** + **authentication** (password/SCRAM) + **backend process/postgres backend slot** + **session state**

**Chi phí**:

- Network: ~1–10ms (TCP + TLS)
- Authentication: ~5–50ms (password/SCRAM + session init)
- Object/OS handle: có giới hạn (file descriptor, memory)

**Tại sao pooling thắng**:

1. **Amortize chi phí thiết lập**: Tạo 1 connection tốn 10–50ms, tái sử dụng chỉ 0.1ms
2. **Giữ warm cache**: Prepared statement, session GUC, connection state
3. **Kiểm soát tập hợp tài nguyên tại một điểm**: Single choke point, dễ monitor và tune

### Internals/Lifecycle của một pool

**States**:

```
IDLE → BORROWED → (RETURN/VALIDATE) → IDLE
       ↓
    CREATING (khi pool cần tạo mới)
       ↓
    EVICTING → CLOSED (khi maxLifetime hết hạn)
```

**Validation**:

- `isValid()`: Query lightweight (SELECT 1)
- Test-on-borrow: Validate mỗi khi checkout → chắc chắn connection sống, nhưng tăng latency
- Test-on-idle: Validate connection idle → rẻ hơn, nhưng có thể trả connection chết

### Data flow: Request đến pool

```
Thread/Event-loop
    ↓
getConnection()
    ↓
Queue chờ (FIFO fairness)
    ↓
Có connection idle? → Trả về
    ↓ (không)
Có thể tạo mới (< max)? → Tạo mới
    ↓ (không)
Chờ đến connectionTimeout → NPE/SQLException
```

### Little's Law: L = λ × W

**Công thức**:

```
maxPoolSize ≥ peak_TPS × query_latency(s) + safety_margin
```

**Ví dụ**:

- 500 TPS × 20ms = 10 connection
- Nhưng phải nhân hệ số burst (1.5–2×) và overhead

**Thành phần W (thời gian giữ connection)**:

- Query execution time
- Transaction time (nếu có)
- Application processing time (nếu giữ connection qua business logic)

### Memory/Performance

**Mỗi connection**:

- Client-side: ~tens of KB (socket buffer, object metadata)
- Server-side (Postgres): ~vài MB (backend process, session state)

**Pool quá to**:

- OOM client (hàng nghìn socket)
- DB oversubscription: context switch, lock contention
- Cache buffer hit ratio giảm

**Pool quá nhỏ**:

- Queue chờ dài
- Throughput tụt
- Timeout tăng

### Giả định & anti-pattern

**Giả định sai**:

1. "Connection là rẻ" → Sai, 10–50ms mỗi lần tạo
2. "Pool càng lớn càng tốt" → Sai, gây oversubscription
3. "Auto-commit per query" → Trade-off với batch (tăng latency nhưng giảm lock)

**Anti-pattern**:

- Tạo connection mới mỗi request (không pool)
- Pool size = DB max_connections (không chia cho số pod)
- Giữ connection qua transaction dài (block pool)
- Không close connection (leak)

---

## PART 5 — Deep Technical Exploration

### Architecture: Pool như resource manager

Pool = **bounded semaphore** + **connection lifecycle manager**

**Design patterns**:

- Single-writer pool: Một thread quản lý tạo/đóng connection
- Multi-queue pool: Nhiều queue cho nhiều loại request (read/write)
- HikariCP "FastList" + bag: Concurrent set thay vì synchronized Stack/Queue → nhanh hơn nhờ:
  - Concurrency primitive (Lock-free CAS)
  - Padding (tránh false sharing)
  - Field ordering (cache line optimization)

### Algorithm: Connection creation amortization

**Proxy connection** (`ProxyConnection`):

- Intercept `close()` → trả về pool thay vì đóng thật
- Leak detection: Stack trace khi `close()` không được gọi trong X giây (`leakDetectionThreshold`)

**Connection creation**:

- Amortize chi phí: Tạo 1 connection tốn 50ms, nhưng tái sử dụng 1000 lần → 0.05ms/lần
- Background thread (HouseKeeper): Refill `minimumIdle` mỗi 30s

### Data structures

**ConcurrentBag** (HikariCP):

- Work-stealing-ish: Thread-local list trước, sau đó global
- `ConcurrentLinkedQueue` cho idle connections
- `Phaser`/latch cho shutdown coordination

**Why FastList?**:

- ArrayList nhưng bỏ bounds checking (unsafe)
- Cache-friendly (sequential memory access)
- Lock-free read (copy-on-write cho write)

### Concurrency issues

**Race condition**:

- `maxLifetime` hết hạn đúng lúc đang dùng → connection chết giữa query
- Validation trong lúc checkout → tăng latency nhưng chắc chắn connection sống

**Fair vs unfair queue**:

- Fair (FIFO): Mọi request được phục vụ theo thứ tự
- Unfair: Một thread có thể bị starvation nếu luôn có request mới

**MinimumIdle refill**:

- Background thread (HouseKeeper) chạy mỗi 30s
- Kiểm tra `idle < minimumIdle` → tạo mới
- Tránh tạo quá nhiều cùng lúc (staggered creation)

### Failure handling

**DNS đổi IP sau failover**:

- Connection cũ chết → stale connection
- Fix: `connectionInitSql` (SELECT 1 khi tạo mới)
- Handling `SQLTransientConnectionException`: Retry ở tầng cao hơn (KHÔNG retry ngay trong pool vì che mất tín hiệu)

**Retry strategy**:

- KHÔNG retry ngay trong pool (che mất tín hiệu hạ tầng)
- Retry ở tầng cao hơn với budget + backoff + jitter

### Scalability

**Tổng connection = Σ pods ≤ DB max_connections**

**Công thức capacity planning**:

```
pool_size_per_pod = min(
  (DB_max_connections / num_pods) × safety_factor,
  peak_TPS × avg_latency × safety_factor,
  OS_fd_limit / num_pods
)
```

**Proxy layer** (PgBouncer/RDS Proxy):

- Khi vượt giới hạn DB max_connections
- Multiplex hàng nghìn client connection vào vài trăm DB connection
- Trade-off: Mất prepared statement named, session state

**Read replica pool riêng**:

- Read pool: Size lớn hơn (read-heavy)
- Write pool: Size nhỏ hơn (write ít hơn)
- Connection giữ nguyên session (temp table, transaction) → pooling với transaction dài là nguy hiểm

**Multi-tenant**:

- Connection per tenant: Isolation cao, nhưng tốn tài nguyên
- Shared pool + row-level: Rẻ hơn, nhưng phức tạp

---

## PART 6 — Visual Explanation

### Mermaid 1: State machine của connection trong pool

```mermaid
stateDiagram-v2
    [*] --> CREATING: Pool cần connection mới
    CREATING --> IDLE: Tạo thành công
    CREATING --> CLOSED: Tạo thất bại
    
    IDLE --> BORROWED: getConnection()
    BORROWED --> VALIDATING: close() hoặc validation
    VALIDATING --> IDLE: Connection sống
    VALIDATING --> EVICTING: Connection chết
    
    IDLE --> EVICTING: maxLifetime hết hạn
    EVICTING --> CLOSED: Đóng connection
    
    BORROWED --> IDLE: close() (trả về pool)
```

**Giải thích**:

- **CREATING**: Pool đang tạo connection mới (TCP + auth)
- **IDLE**: Connection sẵn sàng, chưa được sử dụng
- **BORROWED**: Connection đang được thread sử dụng
- **VALIDATING**: Kiểm tra connection còn sống (SELECT 1)
- **EVICTING**: Connection sẽ bị đóng (hết maxLifetime hoặc chết)
- **CLOSED**: Connection đã đóng, tài nguyên giải phóng

### Mermaid 2: Sequence diagram "Request đến pool"

```mermaid
sequenceDiagram
    participant Client as Thread/Event-loop
    participant Pool as HikariCP Pool
    participant DB as Database
    
    Client->>Pool: getConnection()
    
    alt Có connection idle
        Pool-->>Client: Trả về connection (0.1ms)
    else Không có idle, có thể tạo mới
        Pool->>DB: Tạo connection mới (10-50ms)
        DB-->>Pool: Connection established
        Pool-->>Client: Trả về connection
    else Pool cạn (active = max)
        Pool->>Pool: Queue chờ (FIFO)
        Note over Pool: Chờ connectionTimeout (5s)
        alt Có connection trả về
            Pool-->>Client: Trả về connection
        else Hết timeout
            Pool-->>Client: SQLException: Connection not available
        end
    end
    
    Client->>DB: Query
    DB-->>Client: Result
    Client->>Pool: close() (trả về pool)
```

**Giải thích**:

- Thread gọi `getConnection()` → pool kiểm tra có idle connection không
- Nếu có → trả về ngay (0.1ms)
- Nếu không → tạo mới (10–50ms) hoặc chờ (queue)
- Nếu chờ quá `connectionTimeout` → throw SQLException
- Sau khi dùng xong → `close()` trả connection về pool (không đóng thật)

### Mermaid 3: Little's Law áp dụng

```mermaid
graph LR
    A[Request đến<br/>λ = 500 TPS] --> B[Pool<br/>L = 10 connections]
    B --> C[Query execution<br/>W = 20ms]
    C --> D[Trả kết quả]
    
    style B fill:#f9f,stroke:#333,stroke-width:4px
    
    E[Công thức:<br/>L = λ × W<br/>10 = 500 × 0.02] -.-> B
```

**Giải thích**:

- **λ (lambda)**: Arrival rate = 500 request/giây
- **L**: Số connection trong pool = 10
- **W**: Thời gian giữ connection = 20ms = 0.02s
- **Little's Law**: L = λ × W → 10 = 500 × 0.02

**Safety factor**: Nhân 1.5–2× để xử lý burst → pool size = 15–20

### Mermaid 4: Failure cascade khi pool cạn

```mermaid
graph TD
    A[Pool exhausted<br/>active = max] --> B[Thread/async queue đầy]
    B --> C[Request timeout<br/>p99 tăng vọt]
    C --> D[Client retry<br/>không có budget]
    D --> E[Thundering herd<br/>càng cạn thêm]
    E --> F[DB slow<br/>lock contention]
    F --> G[Chết hàng loạt<br/>503 Service Unavailable]
    
    H[Retry không có backoff] --> E
    H -.-> I[Chất xúc tác cho disaster]
    
    style A fill:#f99,stroke:#333,stroke-width:2px
    style G fill:#f66,stroke:#333,stroke-width:4px
    style I fill:#ff9,stroke:#333,stroke-width:2px
```

**Giải thích**:

1. **Pool exhausted**: Không còn connection idle, request phải chờ
2. **Queue đầy**: Thread pool/async queue đầy → không nhận request mới
3. **Timeout**: Request chờ quá lâu → timeout, p99 tăng vọt
4. **Retry storm**: Client retry ngay lập tức (không backoff) → càng làm pool cạn thêm
5. **DB slow**: Nhiều connection cạnh tranh → lock contention, DB chậm
6. **Cascade failure**: Toàn bộ hệ thống chết

**Retry không có budget** = chất xúc tác: Biến sự cố nhỏ thành disaster

### So sánh 3 kịch bản (từ Part 3)

| Metric | Scenario A (No Pool) | Scenario B (Pool) | Scenario C (Leak) |
|--------|---------------------|-------------------|-------------------|
| Total time | 217.27 ms | 50.13 ms | Timeout sau ~56 query |
| Avg latency | 0.43 ms/query | 0.10 ms/query | N/A (fail) |
| Connections created | 500 | 10 (reused) | 10 (leaked) |
| Success rate | 100% | 100% | ~24% (120/500) |
| Pool efficiency | N/A | 4.3× faster | Pool exhausted |

**Kết luận**: Pool giảm 4.3× latency, nhưng leak phá hủy hoàn toàn lợi ích

---

## PART 7 — Real-World Engineering

### Tình huống 1: Payment service (fintech)

**Bối cảnh**:

- Service chuyển khoản Java/Spring + HikariCP
- Incident: `maximumPoolSize=50` × 200 pod = 10,000 kết nối vượt `max_connections=500` của RDS

**Triệu chứng**:

```
FATAL: sorry, too many clients already
p99 checkout: 4.2s (SLO: 200ms)
```

**Root cause**:

- Không tính toán pool size theo Little's Law
- Mỗi pod config pool = 50 (quá lớn)
- Tổng connection = 50 × 200 = 10,000 > DB max 500

**Fix**:

1. Tính lại bằng Little's Law:
   - Peak TPS: 200
   - Avg latency: 15ms
   - Pool size = 200 × 0.015 = 3 connection/pod
   - Safety factor 2× → 6 connection/pod
2. Giảm xuống 10/pod + PgBouncer (transaction pooling)
3. Thêm circuit breaker (Resilience4j)

**Kết quả**:

- Trước: p99 4.2s
- Sau: p99 180ms
- Tổng connection: 10 × 200 = 2000 → PgBouncer multiplex xuống 200 DB connection

**Bài học**:

- Pool size là **số liệu phải tính**, không phải số đẹp mặc định
- Proxy layer (PgBouncer) cần thiết khi scale ngang

---

### Tình huống 2: E-commerce order service (Node.js/TS)

**Bối cảnh**:

- Service xử lý đơn hàng Node.js/TypeScript
- Leak do `pool.connect()` trong handler mà lỗi early-return trước `release()`

**Code bug**:

```typescript
app.post('/order', async (req, res) => {
  const client = await pool.connect();
  
  // Bug: early return without release
  if (req.body.amount > LIMIT) {
    return res.status(400).json({ error: 'Amount too high' });
    // LEAK! client không được release
  }
  
  try {
    await client.query('INSERT INTO orders ...');
    res.json({ success: true });
  } finally {
    client.release();
  }
});
```

**Triệu chứng**:

- 6 giờ leak tích lũy → pool cạn lúc cao điểm
- `pool.waitingCount > 0` liên tục
- p99 tăng dần theo thời gian

**Fix**:

1. Bọc `withClient(pool, fn)` helper:

```typescript
async function withClient<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}

// Usage
app.post('/order', async (req, res) => {
  await withClient(pool, async (client) => {
    if (req.body.amount > LIMIT) {
      throw new Error('Amount too high');
    }
    await client.query('INSERT INTO orders ...');
    return { success: true };
  });
});
```

2. Thêm `leakDetection` (generic-pool):

```typescript
const pool = createPool({
  // ...
  acquireTimeoutMillis: 5000,
  evictionRunIntervalMillis: 1000,
});

// Monitor
setInterval(() => {
  if (pool.pending > 0) {
    alert('Pool waiting count > 0');
  }
}, 10000);
```

**Bài học**:

- Leak là **lỗi code**, hết pool là **lỗi hệ thống** → phân biệt khi điều tra
- Helper wrapper (`withClient`) ngăn leak tốt hơn try-finally thủ công

---

### Tình huống 3 (bonus ngắn): Read-heavy API

**Bối cảnh**:

- API đọc nhiều (90% read, 10% write)
- Tách read pool (replica, size lớn) vs write pool (primary, size nhỏ)

**Architecture**:

```
App
  ├── Read pool (replica, max=20)
  │     └── SELECT queries
  └── Write pool (primary, max=5)
        └── INSERT/UPDATE/DELETE
```

**Tại sao tách**:

- Read không block write
- Read pool có thể lớn hơn (read cheap hơn write)
- Write pool nhỏ → kiểm soát transaction tốt hơn

**Nguy hiểm**:

- Connection giữ nguyên session (temp table, transaction)
- Pooling với transaction dài → connection không trả về dù app idle
- Fix: Transaction timeout, `SET idle_in_transaction_session_timeout`

---

## PART 8 — Failure Scenarios

### 1. Connection leak (không close/release)

**Nguyên nhân**:

- Quên `close()` trong finally block
- Early return trước khi close
- Exception path không close

**Cách phát hiện**:

- `leakDetectionThreshold` (HikariCP): Stack trace sau X giây
- `open_connections` tăng đều (không bao giờ giảm)
- `active == max` kéo dài
- `waitingCount > 0` liên tục

**Cách xử lý**:

- Try-with-resources (Java) / `withClient` helper (Node.js)
- Code review: Kiểm tra mọi path đều close
- Alert: `waitingCount > 0` trong 30s

---

### 2. Pool exhaustion

**Triệu chứng**:

```
HikariPool-1 - Connection is not available, request timed out after 30000ms
```

**Nguyên nhân**:

- Pool quá nhỏ (không đủ cho peak TPS)
- Query chậm (giữ connection lâu)
- Leak (connection không trả về)

**Cách xử lý**:

- **KHÔNG tăng pool ngay** (bước đầu tiên sai)
- Giảm query latency (Bài 36: index, query optimization)
- Queue có timeout (fail fast)
- Shed load (reject request khi pool cạn)

---

### 3. Thundering herd khi pool vừa mở lại

**Bối cảnh**:

- Sau restart DB, 500 pod kết nối cùng lúc
- Kết nối đầu tiên bị từ chối 20% (mô phỏng `too many clients`)
- Mỗi instance retry ngay lập tức → toàn bộ chết 30 giây

**Cách phát hiện**:

- Log: `Connection refused` hàng loạt
- Metrics: Spike connection creation
- DB log: `too many clients already`

**Cách xử lý**:

- Jitter + exponential backoff (AWS Architects' guidance)
- Connection rate limit (tạo tối đa X connection/giây)
- `minimumIdle` warm-up dần (staggered creation)

**Jitter công thức** (full jitter):

```java
sleep = min(cap, random_between(base, sleep * 2))
```

---

### 4. Stale/broken connection sau failover

**Nguyên nhân**:

- DNS đổi IP sau failover
- Load balancer idle timeout < connection maxLifetime
- Connection cũ chết nhưng pool không biết

**Triệu chứng**:

- Query đầu tiên sau failover fail
- `Connection reset by peer`
- `Broken pipe`

**Cách xử lý**:

- `maxLifetime` < DB/LB idle timeout (quy tắc: maxLifetime ≤ 30 phút và < hạ tầng cho phép)
- Validation on borrow (SELECT 1)
- TCP keepalive (giữ connection sống)

---

### 5. Pool quá to gây oversubscription DB

**Triệu chứng**:

- DB `active connections` cao nhưng CPU/IO không tải hạn
- Lock contention tăng
- Cache buffer hit ratio giảm

**Nguyên nhân**:

- Pool size > DB có thể phục vụ hiệu quả
- Context switch quá nhiều
- Lock competition (row lock, table lock)

**Cách xử lý**:

- Giảm pool size (Little's Law)
- Proxy layer (PgBouncer) để multiplex
- Query optimization (giảm lock time)

---

### 6. Long transaction giữ connection

**Bối cảnh**:

- Transaction dài (phức tạp, nhiều bước)
- Connection không trả về dù app idle

**Cách phát hiện**:

- `pg_stat_activity`: `state = 'idle in transaction'`
- `active_time` tăng đều
- Pool `active` cao, `idle` thấp

**Cách xử lý**:

- Transaction timeout: `SET statement_timeout = '5s'`
- `idle_in_transaction_session_timeout`: Tự đóng transaction idle
- Chia nhỏ transaction (nếu có thể)

---

### 7. Resource exhaustion đa lớp

**Bối cảnh**:

- Thread pool × DB pool = deadlock tiềm tàng
- Mỗi thread giữ connection chờ thread khác → không thread nào chạy

**Ví dụ**:

```
Thread pool: 10 threads
DB pool: 10 connections

Thread 1: Giữ connection, chờ Thread 2
Thread 2: Giữ connection, chờ Thread 3
...
Thread 10: Giữ connection, chờ Thread 1
→ Deadlock
```

**Cách xử lý**:

- Thread pool size > DB pool size (hoặc ngược lại)
- Timeout (fail fast)
- Avoid nested resource acquisition

**File descriptor limit**:

- `ulimit -n` hết trước DB max_connections
- Fix: Tăng `ulimit -n` (systemd: `LimitNOFILE=65536`)

---

### 8. Security-ish

**Vấn đề**:

- Connection string chứa password trong log khi leak stack trace
- Pool dùng chung credentials vượt quyền

**Cách xử lý**:

- Mask password trong log
- Tách quyền theo pool (read-only user, write user)
- Secret management (Vault, AWS Secrets Manager)

---

### 9. Node.js cụ thể

**Vấn đề**:

- Event loop bị blocking khi validation query đồng bộ
- Connection `'error'` event không được attach → crash process

**Cách xử lý**:

- Validation async (không block event loop)
- Attach `'error'` handler cho mọi connection
- Use `pool.on('error', ...)` để catch unhandled errors

---

## PART 9 — Engineering Trade-offs

### Bảng chính: So sánh các giải pháp

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **Không pool** (new connection/request) | Đơn giản, không leak | Chậm (10–50ms/connection), không scale | Thấp | Thấp (cao latency) | Thấp | Dev/test, very low traffic |
| **Pool tĩnh** (fixed size, HikariCP mặc định) | Nhanh, dễ tune, leak detection | Không linh hoạt, có thể over/under-provision | Trung bình | Cao (0.1ms/query) | Trung bình | Production standard |
| **Pool thích ứng** (min/max linh hoạt) | Tự điều chỉnh theo load | Phức tạp, khó debug, có thể oscillate | Cao | Cao | Cao | Variable traffic, multi-tenant |
| **External proxy pool** (PgBouncer/RDS Proxy) | Multiplex hàng nghìn client, vượt DB max | Mất prepared statement, session state | Cao | Cao | Cao | Scale ngang lớn, serverless |
| **Kết nối theo request không giữ** (serverless-friendly) | Không leak, phù hợp Lambda | Chậm nếu không có proxy | Trung bình | Trung bình | Thấp | Serverless (Lambda, Cloud Functions) |
| **Multiplexed connection** (HTTP/2, Postgres extended) | Hiệu quả cao, ít connection | Phức tạp, giới hạn protocol | Rất cao | Rất cao | Cao | High-performance, custom protocol |

---

### Bảng phụ: Tham số tuning HikariCP

| Parameter | Ý nghĩa | Mặc định | Khi nào tăng | Khi nào giảm | Rủi ro |
|-----------|---------|----------|--------------|--------------|--------|
| `maximumPoolSize` | Số connection tối đa | 10 | Peak TPS cao, latency thấp | DB max_connections thấp, nhiều pod | Tăng quá → oversubscription |
| `minimumIdle` | Số connection idle tối thiểu | = maximumPoolSize | Warm-up nhanh, tránh tạo mới | Tiết kiệm tài nguyên | Giảm quá → latency spike khi burst |
| `connectionTimeout` | Thời gian chờ khi pool cạn | 30000ms | Client kiên nhẫn, SLA cao | Fail fast, shed load | Tăng quá → thread pool đầy |
| `idleTimeout` | Thời gian connection có thể idle | 600000ms (10 phút) | Traffic biến động lớn | Tiết kiệm tài nguyên | Giảm quá → tạo mới liên tục |
| `maxLifetime` | Tuổi thọ tối đa connection | 1800000ms (30 phút) | DB/LB idle timeout lớn | Tránh stale connection | Giảm quá → tạo mới liên tục |
| `keepaliveTime` | Gửi TCP keepalive | 0 (tắt) | Network không ổn định | Tiết kiệm bandwidth | Tăng quá → network overhead |
| `validationTimeout` | Thời gian validate connection | 5000ms | DB chậm | Fail fast | Giảm quá → false negative |
| `leakDetectionThreshold` | Phát hiện leak sau X giây | 0 (tắt) | Debug leak | Production (overhead) | Giảm quá → false positive |

---

### Bảng quyết định: Pool size tính bằng Little's Law

**Công thức**:

```
pool_size = peak_TPS × avg_latency(s) × safety_factor
```

**Khi nào dùng p50 vs p99 latency**:

- **p50**: Khi traffic ổn định, không có burst
- **p99**: Khi có burst, SLA cao (payment, checkout)

**Safety factor**:

- **1.5×**: Traffic ổn định, SLA trung bình
- **2.0×**: Traffic biến động, SLA cao
- **2.5×**: Mission-critical, không được fail

**Giới hạn trên**:

```
max_pool_size = min(
  DB_max_connections / num_pods,
  OS_fd_limit / num_pods,
  queue_depth_machine
)
```

**Ví dụ**:

- DB max_connections = 500
- 50 pods
- OS fd limit = 65536
- → max_pool_size = min(500/50, 65536/50, 1000) = min(10, 1310, 1000) = 10

---

## PART 10 — Hands-on Labs

### Lab 1: "Tính & chứng minh pool size bằng Little's Law" (nhập môn)

**Problem statement**:

Service có 300 TPS peak, avg query 15ms, p99 60ms; DB `max_connections=200`, chạy 30 pod. Đề xuất `maximumPoolSize`.

**Requirements**:

Viết `PoolSizer.java` (Java 17) mô phỏng:

- Tính L = λ × W cho avg và p99
- Phân bổ cho 30 pod
- Kiểm tra tổng ≤ 200 với safety factor

**Starter code**:

```java
public class PoolSizer {
    
    public static void main(String[] args) {
        // Input parameters
        int tps = 300;
        double avgMs = 15;
        double p99Ms = 60;
        int pods = 30;
        int dbMax = 200;
        
        compute(tps, avgMs, p99Ms, pods, dbMax);
    }
    
    public static void compute(int tps, double avgMs, double p99Ms, int pods, int dbMax) {
        // TODO: Implement Little's Law calculation
        // L = λ × W
        // pool_size_per_pod = (tps × avg_latency) / pods × safety_factor
        
        System.out.println("=== Pool Size Calculator ===");
        System.out.println("Input:");
        System.out.printf("  TPS: %d%n", tps);
        System.out.printf("  Avg latency: %.2f ms%n", avgMs);
        System.out.printf("  P99 latency: %.2f ms%n", p99Ms);
        System.out.printf("  Pods: %d%n", pods);
        System.out.printf("  DB max_connections: %d%n", dbMax);
        System.out.println();
        
        // TODO: Calculate and print recommendations
    }
}
```

**Tasks**:

1. Điền công thức Little's Law
2. Chạy với 3 bộ số liệu (nhỏ/vừa/black-friday)
3. Trả lời: Nếu vượt dbMax thì giảm ở đâu?

**Expected behavior**:

```
=== Pool Size Calculator ===
Input:
  TPS: 300
  Avg latency: 15.00 ms
  P99 latency: 60.00 ms
  Pods: 30
  DB max_connections: 200

Recommendations:
  Based on avg latency (safety 1.5×):
    Total connections needed: 7
    Per pod: 1
    Total with 30 pods: 30
    Status: OK (30 ≤ 200)
  
  Based on p99 latency (safety 2.0×):
    Total connections needed: 36
    Per pod: 2
    Total with 30 pods: 60
    Status: OK (60 ≤ 200)
  
  Final recommendation: 2 connections per pod
```

**Test cases**:

- 300 TPS × 15ms / 30 pod → ~2–3/pod
- Burst 1000 TPS × 60ms → vượt → phải dùng proxy hoặc shed

**Hints**:

- W phải là thời gian **GIỮ** connection (không chỉ query), cộng cả transaction time
- Safety factor 1.5–2× cho burst

**Acceptance criteria**:

- Số liệu nhất quán
- Giải thích được safety factor
- Đề xuất được giải pháp khi vượt dbMax

**Extension**:

- Plot (mô tả) throughput vs pool size → điểm bão hòa

---

### Lab 2: "Chẩn đoán và sửa connection leak trong service thanh toán" (gần production)

**Problem statement**:

Repo giả lập `PaymentService` (Java 17 + HikariCP, có thể chạy bằng H2 in-memory để không cần PG): Handler `processPayment` gọi `getConnection()` và có nhánh `if (amount > limit) return REJECTED;` TRƯỚC khi close → leak. Test load chạy 2000 request bắt đầu fail ở request ~N.

**Requirements**:

- Starter: `PaymentService.java`, `PoolStatsLogger.java` in mỗi giây active/idle/waiting/total
- Tasks:
  1. Tái hiện fail (đặt `leakDetectionThreshold=5000`)
  2. Chẩn đoán bằng metrics + log leak stacktrace
  3. Sửa bằng try-with-resources
  4. Viết regression test: 5000 request không làm `active` tăng tuyến tính
  5. Thêm alert rule mô tả (waitingCount > 0 trong 30s)

**Starter code**:

```java
public class PaymentService {
    private final HikariDataSource dataSource;
    private final double limit = 10000;
    
    public PaymentService() {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl("jdbc:h2:mem:testdb");
        config.setUsername("sa");
        config.setPassword("");
        config.setMaximumPoolSize(10);
        config.setLeakDetectionThreshold(5000); // TODO: Enable leak detection
        dataSource = new HikariDataSource(config);
    }
    
    public String processPayment(double amount) {
        Connection conn = null;
        try {
            conn = dataSource.getConnection();
            
            // Bug: early return without close
            if (amount > limit) {
                return "REJECTED"; // LEAK!
            }
            
            // Process payment
            try (PreparedStatement ps = conn.prepareStatement(
                "INSERT INTO payments (amount, status) VALUES (?, ?)")) {
                ps.setDouble(1, amount);
                ps.setString(2, "SUCCESS");
                ps.executeUpdate();
            }
            
            return "SUCCESS";
        } catch (SQLException e) {
            return "ERROR: " + e.getMessage();
        } finally {
            // TODO: Fix leak - ensure connection is always closed
            if (conn != null) {
                try {
                    conn.close();
                } catch (SQLException e) {
                    // ignore
                }
            }
        }
    }
    
    public void printPoolStats() {
        System.out.printf("Pool - Total: %d, Active: %d, Idle: %d, Waiting: %d%n",
            dataSource.getHikariPoolMXBean().getTotalConnections(),
            dataSource.getHikariPoolMXBean().getActiveConnections(),
            dataSource.getHikariPoolMXBean().getIdleConnections(),
            dataSource.getHikariPoolMXBean().getThreadsAwaitingConnection());
    }
}
```

**Expected behavior**:

- Trước fix: Timeout sau ~500 request (pool cạn)
- Sau fix: 5000 request pass, totalConnections ổn định ≤ maximumPoolSize

**Test cases**:

- Happy path: amount < limit → SUCCESS
- Rejected path: amount > limit → REJECTED (không leak)
- Exception path: DB error → ERROR (không leak)
- Simulated DB slowness (sleep 50ms) → pool vẫn recover

**Hints**:

- `ProxyConnection.close()` trả về pool
- Leak stacktrace trở đúng dòng return sớm

**Acceptance criteria**:

- Không còn leak
- Có test
- Có log metrics
- p99 không xấu đi

**Extension**:

- Port tương đương Node.js bằng `generic-pool` (viết helper `withClient`)

---

### Lab 3: "Đối phó DB failover & thundering herd" (gần production)

**Problem statement**:

Sau sự kiện DB restart, 20 instance (mô phỏng bằng goroutine/thread) cùng reconnect → kết nối đầu tiên bị từ chối 20% (mô phỏng `too many clients`), và mỗi instance retry ngay lập tức → toàn bộ chết 30 giây.

**Requirements**:

Java 17: `ResilientPool` bọc HikariCP (hoặc mô phỏng socket):

- Retry với exponential backoff + full jitter
- `initializationFailTimeout` > 0
- Warm-up `minimumIdle` dần có stagger
- `maxLifetime=1800000` < simulated LB idle timeout

**Tasks**:

1. Dựng chaos script mô phỏng DB reject 20% kết nối đầu trong 10s
2. Đo thời gian phục hồi KHÔNG có jitter vs CÓ jitter
3. Thêm health-check & circuit
4. Viết runbook 5 dòng khi DB failover

**Starter code**:

```java
public class ResilientPool {
    private final HikariDataSource dataSource;
    private final Random random = new Random();
    
    public ResilientPool() {
        HikariConfig config = new HikariConfig();
        config.setJdbcUrl("jdbc:h2:mem:testdb");
        config.setMaximumPoolSize(10);
        config.setMinimumIdle(2);
        config.setConnectionTimeout(5000);
        config.setMaxLifetime(1800000); // 30 minutes
        config.setInitializationFailTimeout(10000); // Fail fast
        dataSource = new HikariDataSource(config);
    }
    
    public Connection getConnectionWithRetry(int maxRetries) throws SQLException {
        int retryCount = 0;
        long sleepMs = 100;
        long cap = 10000;
        
        while (true) {
            try {
                return dataSource.getConnection();
            } catch (SQLException e) {
                retryCount++;
                if (retryCount >= maxRetries) {
                    throw e;
                }
                
                // TODO: Implement full jitter backoff
                // sleep = min(cap, random_between(base, sleep * 2))
                
                try {
                    Thread.sleep(sleepMs);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    throw new SQLException("Interrupted", ie);
                }
                
                sleepMs = Math.min(cap, sleepMs * 2);
            }
        }
    }
}
```

**Expected behavior**:

- Không jitter: Retry storm, phục hồi ~45s+
- Có jitter + backoff: Phục hồi ~12s, không có request fail vĩnh viễn

**Test cases**:

- Failover 1 lần
- Failover lặp (flapping)
- Một instance chết giữa chừng

**Hints**:

- Jitter phải là **full** jitter (AWS architects' guidance), không chỉ ±10%

**Acceptance criteria**:

- Metric `time_to_healthy` < 15s
- Không crash
- Có log

**Extension**:

- Thêm PgBouncer vào sơ đồ kiến trúc và giải thích đổi gì

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

- Tuning HikariCP/generic-pool đúng (maximumPoolSize, connectionTimeout, maxLifetime)
- Viết code không leak (try-with-resources, RAII)
- Đọc được pool metrics (active, idle, waiting)
- Tính pool size bằng công thức (Little's Law)
- Biết try-with-resources/RAII pattern

**Ví dụ**:

```java
// Senior viết code này
try (Connection conn = dataSource.getConnection();
     PreparedStatement ps = conn.prepareStatement(query)) {
    // ...
} // Tự động close, không leak
```

---

### Staff cần sâu hơn

- **Capacity planning đa service**: Tổng kết nối cả fleet vs DB max_connections
- **Design proxy layer**: PgBouncer transaction vs session pooling → trade-off với prepared statement & session state
- **Quyết định tách read/write pool**: Khi nào lợi ích > phức tạp
- **Đặt SLO cho `pool_wait_time`**: Alert khi waitingCount > 0 quá lâu
- **Integrate pool metrics vào alerting**: Burn rate, error budget
- **Cân bằng cost**: RDS instance lớn hơn vs pool hiệu quả hơn

**Ví dụ quyết định**:

> "Team A đề xuất tăng pool size từ 10 → 50. Staff phân tích:
> - Tổng connection: 50 × 100 pods = 5000 > DB max 500
> - Giải pháp: PgBouncer transaction pooling (multiplex 5000 → 200)
> - Trade-off: Mất prepared statement named, nhưng OK vì app không dùng
> - Cost: Thêm 1 PgBouncer instance ($50/month) vs upgrade RDS ($500/month)"

---

### Principal quan tâm chiến lược

- **Connection là đầu ra của kiến trúc**: Số service × replica quyết định trần tài nguyên
- **Standardized defaults qua platform team**: Golden config, tự động tính pool size từ traffic profile
- **Guardrail**: CI check `maximumPoolSize` không vượt quota
- **Quyết định multi-tenant isolation strategy**: Pool per tenant vs shared + row-level
- **Mua/thuê managed proxy vs build**: RDS Proxy vs tự dựng PgBouncer
- **Rủi ro tổ chức**: Mỗi team tự set pool = death by a thousand cuts → policy + template

**Ví dụ chiến lược**:

> "Công ty có 50 microservice, mỗi team tự config pool:
> - Team A: pool = 100 (quá lớn)
> - Team B: pool = 5 (quá nhỏ, timeout)
> - Team C: không có leak detection
> 
> Principal quyết định:
> 1. Platform team phát hành golden config (HikariCP template)
> 2. CI check: maximumPoolSize ≤ 20 (quota)
> 3. Tự động tính pool size từ traffic profile (Datadog metrics)
> 4. Mandatory leak detection threshold = 5000ms
> 5. Quarterly review: Team nào 'ngâm' hết kết nối → alert"

---

### Quyết định kiến trúc & trade-off tổ chức

**Standardize (central platform config) vs Tự trị (team tự tune)**:

- **Standardize**:
  - Ưu: Nhất quán, dễ debug, giảm risk
  - Nhược: Chậm, không linh hoạt
  - Khi: Công ty nhỏ, ít service, team nhỏ
  
- **Tự trị**:
  - Ưu: Nhanh, linh hoạt, team ownership
  - Nhược: Inconsistent, khó debug, risk cao
  - Khi: Công ty lớn, nhiều team, culture mạnh

**Khi nào gom service để giảm tổng connection**:

- 5 service × 10 pods × 10 connection = 500 connection
- Gom thành 2 service × 10 pods × 10 connection = 200 connection
- Trade-off: Giảm flexibility, tăng coupling

**Ảnh hưởng đa-team khi đổi default**:

- Đổi `maximumPoolSize` từ 10 → 5 → 50 service ảnh hưởng
- Cần migration plan + canary
- Communication: Slack, email, meeting
- Rollback plan: Nếu p99 tăng → revert

---

### Case study đa-team: Connection budget tại NovaPay (fintech)

**Scenario:** NovaPay — fintech Series B, 120 kỹ sư, 9 team sản phẩm, PostgreSQL RDS `db.r6g.2xlarge` với `max_connections = 500` (đã trừ reserved). **28 microservice** mỗi team tự set pool theo cảm tính → tổng kết nối *được yêu cầu* = **1.380 vs trần 500** (276%). Ngày 5 hàng tháng (ngày lương), checkout p99 nhảy 1.240 ms, `pool_wait_time` p99 = 4.800 ms, 5 sự cố pool/tháng. Câu hỏi đặt lên bàn: *"Chuẩn hóa connection budget toàn fleet như thế nào?"* — thuộc về Principal vì nó ràng buộc ít nhất 6 team với risk tolerance, deadline và cost center khác nhau.

**Các team liên quan:**

| Team | Quy mô | Kết nối yêu cầu | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|---|
| **Payments** | 14 eng | 8 pods × pool 40 = **320** | p99 payday < 800 ms | "Tăng pool lên 80 — việc của tôi" |
| **Ledger/Accounting** | 9 eng | 10 × 20 = **200** | ACID, transaction dài | "Đừng bật transaction pooling — mất session state" |
| **Risk (anti-fraud)** | 7 eng | 6 × 25 = **150** | kết quả realtime < 100 ms | "Cần ưu tiên, không được xếp hàng sau report" |
| **Analytics/BI** | 6 eng | 4 × 60 = **240** | report lớn giờ cao điểm | "Cần read replica riêng" |
| **Mobile BFF** | 8 eng | 20 × 10 = **200** | tối giản, ít việc | "Pool tôi nhỏ, đừng đụng" |
| **Platform/Infra** | 10 eng | — | vận hành, giữ trần 500 | "Không ai được vượt quota" |
| **Finance** | — | — | chi phí | "Không approve upgrade giá trị lớn" |

**Xung đột ưu tiên (4 deadlock cụ thể):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Tăng pool | Payments: 320 → 640 kết nối | Platform: trần DB = 500 | Ai trả giá khi vượt trần? |
| Replica | Analytics: cần 1 read replica (+$240/tháng) | Finance: chưa approve chi phí lặp lại | Cost center khác nhau — Analytics không trả hóa đơn DB |
| Transaction mode | Risk: tx ngắn phải được ưu tiên | Ledger: tx dài giữ connection hàng phút | Mismatch giữa transaction pooling và workload |
| "Chỉ cần upgrade" | Payments: upgrade RDS là xong | Platform: không giải quyết head-of-line blocking, chỉ trì hoãn | Chưa ai quantify **chi phí của status quo** |

**Cách resolve — 6 bước của Principal:**

1. **Classify:** vượt fleet quota + multi-team + partially one-way door (chuyển traffic qua pooler) → bắt buộc RFC, Principal làm decider-facilitator.
2. **Frame:** cost of delay ≈ **$4.200/tuần** (bảng phân tích dưới); payday lặp hàng tháng = mỗi tháng delay ≈ **$16.800**.
3. **Consultation matrix:** 6 team × 1.5h, nhưng **bắt buộc** gặp team sẽ *mất* lợi ích: Payments (mất quyền tự set pool 80), Analytics (bị chuyển sang replica), Ledger (lo transaction mode) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): SLO checkout p99 payday 25% · TCO 3 năm 25% · Ops burden 20% · Team velocity 15% · Compliance/audit 15%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO và sensitivity ở mục dưới) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Kết quả thương lượng có cấu trúc:**
   - **Option B thắng:** PgBouncer transaction mode ×2 (HA) + quota per service + read replica cho Analytics.
   - Quota: Payments 120 · Ledger 90 · Risk 60 · Mobile BFF 60 · Analytics 80 (trên replica) · 23 service còn lại tổng 100 → **tổng 420 ≤ 450** (buffer 30 cho migration/ops).
   - Trade-off đã check: mất prepared statement *named* → Payments chuyển sang unnamed/extended protocol (test trước khi canary); session state (temp table) của Ledger → giữ session pooling cho đúng 1 service này qua proxy riêng.
   - CI guardrail: `sum(quota) ≤ 450`, `maximumPoolSize ≤ 40`, `leakDetectionEnabled = true` bắt buộc.
   - Revisit date: 6 tháng. Kill criteria: `pool_wait` p99 > 500 ms hai tháng liên tiếp **hoặc** pooler gây > 2 sự cố/tháng → mở lại RFC, xem lại Option A.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Upgrade RDS 4xlarge | B: Pooler + quota + replica (chọn) | C: Status quo |
|---|---|---|---|---|
| SLO checkout p99 payday | 25% | 3/5 | 5/5 | 1/5 |
| TCO 3 năm | 25% | 3/5 | 5/5 | 1/5 |
| Ops burden | 20% | 3/5 | 4/5 | 1/5 |
| Team velocity | 15% | 3/5 | 4/5 | 2/5 |
| Compliance / audit trail | 15% | 4/5 | 4/5 | 2/5 |
| **Weighted total** | **100%** | **3.15** | **4.50** | **1.30** |

```mermaid
flowchart TD
    A["Yêu cầu tăng pool<br/>hoặc đổi quota fleet"] --> B{Classify:<br/>vượt quota hoặc<br/>ảnh hưởng ≥ 2 team?}
    B -- "No" --> C["CBR nửa trang<br/>Tech Lead approve<br/>(≤ 1 ngày)"]
    B -- "Yes" --> D["Frame: CoD $4.200/tuần<br/>+ Little's Law từ metrics thật"]
    D --> E["Consultation matrix:<br/>bắt buộc gặp team sẽ MẤT kết nối"]
    E --> F["Agree tiêu chí + trọng số<br/>TRƯỚC khi chấm điểm"]
    F --> G["Weighted scoring<br/>+ TCO 3 năm + sensitivity"]
    G --> H["RFC review 5 ngày<br/>silence = dissent"]
    H --> I["ADR + quota mới + CI guardrail<br/>revisit 6 tháng + kill criteria"]
    I --> J["Measure: wait p99, incident,<br/>p99 checkout → Revisit hoặc Supersede"]
```

**Kết quả (6 tháng sau):**

- Tổng kết nối yêu cầu cả fleet: **1.380 → 412 (−70%)**, trong quota 450.
- p99 checkout ngày payday: **1.240 ms → 610 ms** (SLO 800 ms đạt); sự cố pool: **5/tháng → 1/tháng** (tháng còn lại do release rò rỉ, CI bắt ở tuần sau).
- `pool_wait_time` p99 ngày payday: **4.800 ms → 180 ms**.
- Chi phí DB giữ nguyên **$1.680/tháng** — không cần upgrade lên 4xlarge (+$480/tháng).
- Analytics: report giờ cao điểm không còn lấy connection của Payments (replica riêng, 240 → 80 kết nối trên replica).
- Platform giải phóng **0.2 FTE** firefighting pool → chuyển sang dựng golden config tooling cho 9 team.

**Bài học cho Principal:**

- Connection không phải "vấn đề kỹ thuật của mỗi team" — nó là **tài nguyên chung có giới hạn cứng**, nên quyết định phân bổ nó mặc định là quyết định đa-team.
- Deadlock Payments ↔ Platform không do team cứng đầu mà do **thiếu tiêu chí chung + chưa ai quantify status quo**. Khi CoD có con số, "upgrade đi cho xong" tự mất ưu thế trước TCO.
- Quota không phải để chặn team — quota **để trả lời thay cho cuộc tranh luận**: vượt quota = có CBR, có dữ liệu Little's Law, có người ký.

---

### Phân tích định lượng: TCO · ROI · Cost of delay · Org metrics

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Dùng case NovaPay làm ví dụ. Lưu ý phương pháp: mọi ước lượng phải ghi **giả định** và **mức độ tin cậy**; phân tích tài chính không chứng minh quyết định *đúng*, nó chứng minh quyết định *robust trước sai lệch*.

**Bước 1 — TCO 3 năm cho 3 phương án** (giả định: eng-month $15K; 0.1 FTE SRE/DBA = $16.500/năm, fully-loaded $165K/năm; giá RDS giữ nguyên 3 năm; discount rate bỏ qua vì < 3 năm):

| Hạng mục (3 năm) | A: Upgrade RDS 4xlarge | B: Pooler + quota + replica (chọn) | C: Status quo |
|---|---|---|---|
| Infra / license | $17.280 ($480/tháng) | $13.320 ($370/tháng: pooler $130 + replica $240) | $0 |
| Nhân sự vận hành | $49.500 (+0.1 FTE — vẫn tự fight) | **−$99.000** (−0.2 FTE nhờ quota automation; *ước lượng, confidence thấp*) | $198.000 (0.4 FTE firefighting) |
| Migration / training | $0 | $60.000 (4 eng-months) | $0 |
| Sự cố pool | $105.000 (giảm còn ~1 sự cố $35K/năm) | $35.000 (1 sự cố nhẹ/năm) | $210.000 ($70K/năm) |
| Thuế chờ kết nối (dev slowdown) | $199.200 ($83K/năm, giảm 20%) | $74.700 ($83K/năm, giảm 70%) | $249.000 ($83K/năm) |
| **TCO 3 năm** | **$370.980** | **$84.020** | **$657.000** |

**Bước 2 — Sensitivity analysis:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A: Upgrade | B: Pooler (chọn) | Winner |
|---|---|---|---|
| Base case | $370.980 | $84.020 | B (+$286.960) |
| Migration overrun ×2 (8 eng-months) | $370.980 | $144.020 | B (+$226.960) |
| Infra pooler +50% ($555/tháng) | $370.980 | $90.420 | B (+$280.560) |
| Dev tax chỉ giảm 40% thay vì 70% | $370.980 | $154.720 | B (+$216.260) |
| 3 biến xấu cùng lúc (overrun ×2 + infra +50% + tax 40%) | $370.980 | $214.720 | B (+$156.260) |

**Break-even point:** B vẫn thắng A tới khi migration vượt **≈ 23 eng-months** (gấp ~5.8× dự kiến 4 eng-months) — cushion rất lớn. Kết luận đưa vào ADR: *"Phương án B robust với mọi sai lệch đơn lẻ và cả tổ hợp 3 biến xấu trong bảng; chỉ thua nếu migration vượt 23 eng-months — điều kiện không hợp lý, revisit date sẽ bắt."*

**Bước 3 — Cost of delay** trả lời *"quyết định này khẩn cấp bao nhiêu"* — con số khiến RFC không rơi vào "tuần sau cũng được":

| Thành phần CoD/tuần | Số tiền | Cách tính (giả định ghi rõ) |
|---|---|---|
| Sự cố pool còn đang xảy ra | **$1.346** | $70.000/năm ÷ 52 tuần |
| Firefighting + thuế chờ kết nối | **$2.865** | ($66.000 + $83.000)/năm ÷ 52 tuần |
| **Tổng CoD** | **≈ $4.200/tuần** | Confidence: medium — hai thành phần đều là ước lượng đã publicize giả định |

Điều CoD giải thích:

- **Tham vấn 6 team** (6 × 1.5h × $100 = $900) rẻ hơn **1 tuần delay** ($4.200) — tham vấn là khoản đầu tư rẻ nhất trong quyết định này.
- RFC trôi 4 tuần không chốt = **$16.800 mất oan** — đó là *lỗi process, không phải lỗi kỹ thuật*; Template C có timebox ở bước DECIDE để chặn.
- Payday lặp hàng tháng: mỗi tháng trì hoãn ≈ $16.800 + rủi ro mất doanh thu ngày lương.

**Bước 4 — ROI của chính practice Connection Budget Review** (Principal phải defend cả "tại sao team phải tốn giờ đi review"):

| Thành phần | Ước tính/năm | Giả định |
|---|---|---|
| **Chi phí:** quarterly review + CI guardrail | −$5.600 | 4 quý × 6 team × 1.5h × $100 = $3.600 + CI maintain $2.000 |
| **Tránh re-litigation** "pool bao nhiêu là đủ" | +$12.800 | 8 lần/năm × 8 người × 2h × $100 |
| **Onboarding nhanh hơn** (golden config + CBR có sẵn) | +$7.440 | 6 hire × 2 ngày × $620/ngày |
| **RCA incident nhanh hơn** (biết quota & Little's Law của service) | +$600 | 12 incident × 30 phút × $100 |
| **Net benefit / ROI** | **+$15.240/năm · ROI ≈ 2.7×** | Payback ≈ 4.4 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch 30–40%*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Đây cũng chính là khung dùng ở Lesson 44 (ADR/TCO) và Lesson 49 (Tech Debt ROI) — cùng một chuỗi: TCO 3 năm → sensitivity → break-even → kill criteria.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

Practice connection budget chỉ là paperwork nếu không measure. Baseline lấy từ 3 tháng trước khi standardized; "thực tế" là số sau 6 tháng — đây là bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline (trước) | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| Tổng kết nối yêu cầu cả fleet vs trần 500 | 1.380 | ≤ 450 | **412** | Export config repo + aggregate HikariCP |
| % service bật leak detection + quota | 21% | 100% | **96%** | CI scan golden config |
| `pool_wait_time` p99 ngày payday | 4.800 ms | < 250 ms | **180 ms** | Datadog |
| Sự cố pool/tháng | 5 | ≤ 1 | **1** | Incident log |
| p99 checkout ngày payday | 1.240 ms | < 800 ms | **610 ms** | APM |
| Thời gian onboard service mới với pool chuẩn | 3 ngày | 30 phút | **20 phút** | Timestamp ticket |

Cách vận hành governance quanh dashboard này:

- **Owner:** Staff Engineer duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Quy tắc chống gaming:** không thưởng theo *số service tuân thủ* (đạt được bằng cách set quota = 1 rồi không dùng) — thưởng theo wait time ↓, incident ↓ và p99 checkout ↓. Chất lượng đo bằng *CBR được tra lại khi RCA*, không bằng số tick checkbox.
- **Nguyên tắc:** quyết định quota không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

---

### Template & framework: Connection Budget Review (CBR)

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay.

**Template A — Connection Budget Request (CBR)** (bắt buộc trước khi set/đổi pool vượt quota):

```text
CONNECTION BUDGET REQUEST (CBR)
────────────────────────────────────────────────────────
SERVICE     · Team · Owner · Environment (dev/stage/prod)

1. TRAFFIC   λ (req/s peak) · W (query p95, giây)
             → pool đề xuất = L = λ × W × safety(1.5)
2. QUOTA     pool đề xuất ___ / quota hiện tại ___
             Vượt quota: giải thích + phương án thay thế
3. TÁC ĐỘNG  Tổng fleet sau thay đổi = ___ ≤ 450?
             Service nào dùng chung DB bị ảnh hưởng?
4. THIẾT LẬP maximumPoolSize · connectionTimeout ·
             maxLifetime · leakDetectionEnabled = true
5. GIAM SÁT  Dashboard link · alert pool_wait > 250 ms
6. ROLLBACK  Quay quota cũ nếu p99 tăng > 20% trong 48h
7. KÝ        Tech Lead (trong quota)
             + Platform (vượt quota / đổi fleet)
────────────────────────────────────────────────────────
SLA review: 1 ngày làm việc; quá 2 ngày = escalate Staff.
```

**Template B — Checklist review pool config đa-team** (tick hết mới merge thay đổi ảnh hưởng ≥ 2 team):

```text
CHECKLIST — thay đổi pool ảnh hưởng ≥ 2 team
□ Đã tính Little's Law từ METRICS THẬT (không guess)
□ Tổng fleet + thay đổi ≤ trần 450 (hoặc có plan nâng trần)
□ Đã gặp team sẽ MẤT kết nối — không chỉ team được lợi
□ Trade-off transaction pooling vs session state đã check
  (prepared statement named, temp table, session state)
□ Long transaction audit: danh sách query giữ connection > 30s
□ CI guardrail pass: maxPool ≤ 40, leak detection on
□ Canary 1 service trước, theo dõi p99 48 giờ
□ Dashboard + alert pool_wait_time sẵn sàng
□ Rollback: revert config bằng 1 lệnh, không cần DB migration
□ Decision log + revisit date (nếu đổi quota fleet)
```

**Template C — Decision ladder cho connection governance** (khung lặp lại cho mọi quyết định phân bổ tài nguyên chung):

```text
DECISION LADDER — phân bổ connection toàn fleet
────────────────────────────────────────────────────────
1. CLASSIFY   Vượt quota? Ảnh hưởng ≥ 2 team? One-way?
              → xác định artifact theo bảng "Khi nào dùng"
2. FRAME      Problem + cost of delay ($4.200/tuần mẫu)
              + constraint (trần 500, budget, compliance).
              Không có CoD = chưa cần quyết ngay.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT kết nối.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi chấm điểm → TCO → sensitivity → break-even.
5. DECIDE     Decider theo escalation chốt trong timebox;
              ADR + quota mới trong 48 giờ; CI guardrail bật.
6. REVISIT    Dashboard 6 số + revisit date + kill criteria.
              Không revisit = quota tự thành chính sách cứng
              không ai dám sửa — đó là nợ chính sách.
────────────────────────────────────────────────────────
Áp dụng: trong quota + 1 team → nhảy từ bước 1 sang 5
         (CBR nửa trang, Tech Lead approve, ≤ 1 ngày).
```

**Khi nào dùng artifact nào:**

| Phân loại thay đổi | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Đổi pool trong quota, ≤ 20 kết nối | PR config + CBR nửa trang | 1 ngày | Tech Lead |
| Đổi pool vượt quota 1 service | CBR đầy đủ + Little's Law | 2–3 ngày | Staff + Platform |
| Đổi quota fleet / thêm proxy / replica | RFC + TCO/sensitivity + ADR | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |
| Thay thế pooler (PgBouncer ↔ RDS Proxy) | RFC one-way door + rollback plan | 3–4 tuần | Principal + affected leads |

---

## PART 12 — Knowledge Assessment

**KHÔNG HIỆN ĐÁP ÁN** (để học viên tự làm)

### 5 câu hiểu biết

1. Giải thích tại sao mở kết nối mới mỗi request làm chậm hệ thống, và tối ưu hóa pool đạt được gì — nêu ít nhất 3 thành phần chi phí của một kết nối mới.

2. Áp dụng Little's Law: 200 TPS, thời gian giữ connection trung bình 25ms → cần tối thiểu bao nhiêu connection? Giải thích các thành phần W gồm những gì.

3. Phân biệt `idleTimeout`, `maxLifetime`, `connectionTimeout` của HikariCP — mỗi tham số bảo vệ hệ thống khỏi vấn đề gì?

4. Vì sao `maximumPoolSize` càng to càng KHÔNG phải là giải pháp khi pool exhausted? Kể 3 nguyên nhân khác cần xử lý trước.

5. Mô tả vòng đời một connection trong pool từ IDLE đến BORROWED và trở lại; validation xảy ra lúc nào và tại sao?

---

### 3 câu phân tích tình huống

6. **Incident**: p99 checkout tăng, log thấy `Connection is not available`, nhưng CPU app 30%, DB CPU 25%. Phân tích 4 nguyên nhân có thể và mỗi nguyên nhân kiểm chứng bằng metric/log nào.

7. **Sau khi tăng maximumPoolSize từ 10 → 100**, throughput không đổi mà DB latency tăng gấp đôi. Giải thích cơ chế và đề xuất phương án thay thế.

8. **Một service Node.js chỉ có 10 req/giây** nhưng `pool.waitingCount` thường xuyên > 0; trong khi đó pool `max=5`. Phân tích vì sao (gợi ý: giữ connection qua transaction dài / await lạc chỗ).

---

### 2 bài thiết kế hệ thống

9. **Thiết kế capacity & cấu hình pool** cho hệ thống booking (5 service, 40 pod/service, DB PG 500 connections, p99 query 40ms, peak 800 TPS) — vẽ sơ đồ, tính số, chọn tầng proxy nếu cần, chỉ ra điểm failure.

10. **Thiết kế chiến lược quản lý resource** cho một platform 50 microservice dùng chung 3 database + Redis + Elasticsearch: cơ chế chia sẻ quota, cách phát hiện team nào 'ngâm' hết kết nối, plan khi cần scale.

---

### 1 bài tổng hợp

11. **Viết postmortem** (dạng đề cương: timeline, root cause, contributing factors, 5 whys, action items phân loại detect/prevent/mitigate) cho sự kiện "pool exhaustion làm sập thanh toán trong 45 phút", dựa trên tình huống mở đầu bài.

---

## PART 13 — Flashcards

### Q1: Connection pool là gì?

**A**: Cấu trúc quản lý tập kết nối đã thiết lập sẵn, cho mượn/trả thay vì đóng-mở lặp lại; amortize chi phí setup + kiểm soát tài nguyên.

---

### Q2: Little's Law và cách dùng cho pool?

**A**: L = λ × W; maxPool ≥ peak_TPS × thời gian giữ connection, cộng safety factor.

---

### Q3: `maxLifetime` khác `idleTimeout` thế nào?

**A**: maxLifetime = tuổi tối đa kể cả đang dùng (chống stale LB/DNS); idleTimeout = tuổi khi đứng yên (dọn dẹp).

---

### Q4: Dấu hiệu nhận biết connection leak?

**A**: active tăng tuyến tính tới max, waitingCount > 0, leakDetection stacktrace, `open_connections` không bao giờ giảm.

---

### Q5: Tại sao không retry ngay trong pool khi kết nối lỗi?

**A**: Che mất tín hiệu hạ tầng, gây retry storm; retry nên ở tầng cao hơn với budget + backoff.

---

### Q6: PgBouncer transaction pooling đổi được gì / mất gì?

**A**: Được: connection chia sẻ hàng nghìn client; mất: prepared statement named, session state (SET, temp table), session-level advisory lock.

---

### Q7: Cái gì xảy ra khi pool size > DB max_connections / số pod?

**A**: Kết nối bị từ chối hàng loạt khi peak, thundering herd, crash lan → phải tính quota từ DB ra.

---

### Q8: `validationTimeout` vs test-on-borrow?

**A**: Giới hạn thời gian validate; test-on-borrow chắc chắn connection sống nhưng cộng latency, test-on-idle rẻ hơn nhưng có thể trả connection chết.

---

## PART 14 — Summary & Completion Criteria

### Core concepts recap

- **Chi phí kết nối**: TCP + TLS + auth = 10–50ms, pooling giảm xuống 0.1ms
- **Pool như bounded semaphore**: Lifecycle 6 state (CREATING, IDLE, BORROWED, VALIDATING, EVICTING, CLOSED)
- **Little's Law**: L = λ × W, tính pool size từ TPS và latency
- **Failure modes**: Leak, exhaustion, stale, thundering herd
- **Multi-layer resource**: Pool × pool = deadlock tiềm tàng
- **Proxy pooling**: PgBouncer/RDS Proxy khi vượt DB max_connections
- **Metrics-driven tuning**: waitingCount, wait time, active/idle ratio

---

### Takeaways (7 ý)

1. **Pool size là số được tính**, không phải phỏng đoán. Dùng Little's Law + safety factor.

2. **Leak là lỗi code**, hết pool là lỗi hệ thống — phân biệt khi điều tra.

3. **maxLifetime phải nhỏ hơn hạ tầng network** (LB idle timeout, DNS TTL).

4. **Quan sát trước khi tuning**: waitingCount, wait time, active/idle ratio.

5. **Khi pool vẫn thiếu**, vấn đề là backpressure → hạn gặp bài 38.

6. **Chuẩn hóa config qua platform** để tránh fleet-wide misconfig.

7. **Proxy layer (PgBouncer)** cần thiết khi scale ngang lớn, nhưng trade-off session state.

---

### Checklist tự đánh giá

- [ ] Có thể giải thích Little's Law với ví dụ số
- [ ] Viết được code không leak bằng try-with-resources/withClient
- [ ] Đọc được HikariCP/generic-pool metrics
- [ ] Biết 4 failure mode và phát hiện từng cái
- [ ] Đề xuất được pool size cho service thật
- [ ] Biết khi nào cần PgBouncer/RDS Proxy
- [ ] Liên hệ được với backpressure (bài 38)

---

### Liên hệ bài trước/sau

**Tóm tắt nội dung**:

- **Bài 36** (Performance Profiling and Optimization): Đo bottleneck ở đâu
- **Bài 37** (bài này): Sửa bottleneck tài nguyên (connection pool)
- **Bài 38** (Async Processing and Backpressure): Kiểm soát hàng đợi async khi pool vẫn không đủ

**Đường đi học tập**:

```
Bài 36: Đo (profiling) → Bài 37: Sửa (pool) → Bài 38: Kiểm soát (backpressure)
```

---

## Tài liệu tham khảo

- HikariCP GitHub wiki: https://github.com/brettwooldridge/HikariCP/wiki
- PostgreSQL docs (max_connections): https://www.postgresql.org/docs/current/runtime-connection.html
- AWS Builders' Library "Timeouts, retries, and backoff with jitter": https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/
- Little's Law (Leonard Kleinrock): https://en.wikipedia.org/wiki/Little%27s_law
- Node pg docs: https://node-postgres.com/features/pooling
- generic-pool docs: https://github.com/coopernurse/node-pool
- RDS Proxy docs: https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/AuroraPostgreSQL.RDS.Proxy.html

---

**Kết thúc Lesson 37: Connection Pooling và Resource Management**

**Bài tiếp theo**: Lesson 38 — Async Processing and Backpressure
