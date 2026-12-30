# Answer Key — Lesson 17: Database Transactions & ACID Properties

> **Stage 03 | Database Engineering | Bài 17**
> Nguồn: `lessons/stage-03/lesson_17.html`
> Mục đích: đáp án PART 12, gợi ý/rubric lab PART 10, thời gian làm lab, đáp án nhanh self-check (PART 13–14).
> **KHÔNG** sửa HTML — file này chỉ để đối chiếu sau khi tự làm.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### A. Câu hiểu biết (5)

**1. Giải thích đầy đủ 4 tính chất ACID. Cho ví dụ banking + cơ chế implementation trong PostgreSQL.**

| Tính chất | Ý nghĩa | Ví dụ banking | Cơ chế PostgreSQL |
|---|---|---|---|
| **Atomicity** | All-or-nothing: hoặc mọi operation thành công (COMMIT), hoặc tất cả bị undo (ROLLBACK) | Chuyển 100k: trừ A + cộng B hoặc cả 2 rollback, không có chuyện A mất tiền mà B không nhận | **Undo log / rollback segment** — ghi giá trị cũ trước khi ghi mới; crash recovery replay undo để rollback transaction chưa commit |
| **Consistency** | Transaction đưa DB từ state hợp lệ sang state hợp lệ; mọi constraint (PK, FK, UNIQUE, CHECK) + business rule đều thỏa | `CHECK (balance >= 0)` đảm bảo không rút quá số dư; FK đảm bảo `to_user` tồn tại | **Constraints + triggers + stored procedures** — DB enforce; application layer chỉ bổ sung |
| **Isolation** | Concurrent transactions không ảnh hưởng lẫn nhau — kết quả giống chạy tuần tự (serializable) | 10 request rút 150k từ balance 1000k đồng thời → chỉ 6 request thành công, 4 từ chối, balance cuối = 100k (không âm) | **Locking (pessimistic: `SELECT ... FOR UPDATE`) hoặc MVCC (optimistic)** — reader/writer không block nhau ở mức phù hợp |
| **Durability** | Sau COMMIT, data tồn tại vĩnh viễn kể cả crash/power loss | Sau `COMMIT` chuyển khoản, mất điện → restart xong balance vẫn đúng | **WAL (Write-Ahead Log) + fsync** — ghi log trước, data file sau; `synchronous_commit = on` đảm bảo fsync trước khi trả COMMIT OK |

**2. So sánh Read Committed và Repeatable Read: anomaly cho phép, khi nào dùng, default của PostgreSQL/MySQL?**

| | Read Committed | Repeatable Read |
|---|---|---|
| **Dirty read** | Không | Không |
| **Non-repeatable read** | **Có** (statement mới thấy commit của transaction khác) | Không |
| **Phantom read** | **Có** | SQL-92: có; thực tế PostgreSQL (MVCC snapshot) + MySQL InnoDB (gap lock) đều ngăn được |
| **Cơ chế** | Mỗi *statement* thấy snapshot tại thời điểm bắt đầu statement | Mỗi *transaction* thấy snapshot tại thời điểm bắt đầu transaction (PostgreSQL) |
| **Default** | **PostgreSQL** | **MySQL InnoDB** |
| **Khi nào dùng** | Đa phần ứng dụng web — cân bằng tốt performance/consistency | Business transactions cần đọc cùng data nhiều lần (report, reconciliation); banking khi cần snapshot ổn định |
| **Nhược điểm** | Non-repeatable read → application phải tự retry nếu đọc 2 lần ra 2 giá trị khác nhau | PostgreSQL: serialization failure `SQLSTATE 40001` → application phải retry; MySQL: gap lock → deadlock risk |

**3. MVCC hoạt động như thế nào? Cách giải quyết conflict reader/writer, và tại sao long-running transaction gây bloat/vacuum?**

- **MVCC (Multi-Version Concurrency Control)**: mỗi row có *nhiều version* theo chain `v1 → v2 → v3`.
  - Mỗi tuple có `xmin` (transaction ID tạo version) và `xmax` (transaction ID xóa version, NULL = chưa xóa).
  - Transaction thấy các tuple có `xmin < transaction_id` VÀ (`xmax = NULL` HOẶC `xmax > transaction_id`).
- **Reader không block writer, writer không block reader**:
  - Reader đọc version cũ (snapshot tại thời điểm BEGIN) — không cần lock.
  - Writer tạo version mới, giữ version cũ — không chặn reader khác.
  - → Concurrency cao hơn locking truyền thống.
- **Long-running transaction gây bloat**:
  - Transaction dài giữ snapshot cũ → các version đã bị "xóa" (xmax set) vẫn không thể garbage collect vì transaction này còn thấy chúng.
  - → Table bloat (nhiều dead tuple), disk tăng, query chậm.
  - **Giải pháp**: `VACUUM` (autovacuum mặc định) xóa dead tuple khi không còn transaction nào thấy; **giữ transaction ngắn** (< 1s lý tưởng); monitor `pg_stat_activity` tìm transaction chạy lâu.

**4. Deadlock là gì? 3 cách phòng tránh/xử lý kèm ví dụ code.**

**Deadlock**: 2+ transaction giữ lock của nhau và chờ nhau, không ai tiến được.

```sql
-- T1: lock row 1, chờ row 2
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
UPDATE accounts SET balance = balance + 100 WHERE id = 2;

-- T2: lock row 2, chờ row 1
UPDATE accounts SET balance = balance - 100 WHERE id = 2;
UPDATE accounts SET balance = balance + 100 WHERE id = 1;
-- → deadlock
```

**3 cách xử lý:**

1. **Lock ordering (phòng ngừa)**: luôn lock theo id tăng dần → không có cycle.
   ```java
   int firstId = Math.min(fromAccountId, toAccountId);
   int secondId = Math.max(fromAccountId, toAccountId);
   // Lock firstId trước, rồi secondId → không deadlock
   ```

2. **Timeout + retry với exponential backoff (xử lý)**:
   ```java
   int maxRetries = 3;
   for (int i = 0; i < maxRetries; i++) {
       try {
           transfer(from, to, amount);
           break;
       } catch (RetryableException e) {
           if (i == maxRetries - 1) throw e;
           Thread.sleep((long) Math.pow(2, i) * 100); // 100ms, 200ms, 400ms
       }
   }
   ```

3. **Thu nhỏ phạm vi transaction + lock_timeout**:
   ```sql
   SET lock_timeout = '5s';  -- Kill wait lock quá 5s
   -- Giữ transaction ngắn: chỉ lock khi cần, commit sớm
   ```

**5. Two-phase commit (2PC) hoạt động thế nào? Vì sao blocking, coordinator crash thì sao?**

- **Phase 1 (Prepare)**: Coordinator hỏi các participant "Bạn có thể commit không?". Participant check constraint, ghi undo/redo log, trả lời YES/NO.
- **Phase 2 (Commit/Rollback)**: Nếu tất cả YES → coordinator gửi COMMIT. Nếu có NO → ROLLBACK toàn bộ.
- **Blocking**: sau Phase 1, participant đã vote YES nhưng chưa commit. Nếu coordinator crash lúc này, participant **không biết commit hay rollback** → *in-doubt transaction*, phải chờ coordinator recovery. Đây là lý do 2PC gọi là blocking protocol.
- **Single point of failure**: coordinator là điểm hỏng duy nhất. Recovery phức tạp (manual intervention hoặc coordinator có persistent log).
- **Thực tế**: hiếm dùng cho microservices mới — thay bằng **Saga pattern** (compensating transactions, eventual consistency, không blocking).

### B. Phân tích tình huống (3)

**1. E-commerce oversells dưới high traffic. Phân tích nguyên nhân + 3 giải pháp kèm trade-off.**

**Nguyên nhân có thể:**
- **Race condition (lost update)**: 2 request cùng đọc `quantity = 1`, cả 2 đều thấy đủ → cả 2 trừ → `quantity = -1`.
- **Thiếu constraint**: không có `CHECK (quantity >= 0)` → DB không chặn.
- **Isolation level thấp**: Read Uncommitted hoặc Read Committed mà không dùng `FOR UPDATE` / atomic UPDATE → dirty read / non-repeatable read.
- **Application logic sai**: check `if (quantity >= 1)` rồi mới `UPDATE` → khoảng hở giữa check và update (TOCTOU).

**3 giải pháp:**

| Giải pháp | Cách hoạt động | Trade-off |
|---|---|---|
| **Atomic conditional UPDATE** | `UPDATE inventory SET quantity = quantity - 1 WHERE product_id = ? AND quantity >= 1;` check affected rows | Đơn giản nhất, không cần lock; nhưng nếu conflict cao → nhiều retry |
| **Pessimistic: `SELECT ... FOR UPDATE`** | Lock row trước khi check/update, transaction khác chờ | An toàn, dự đoán được; nhưng giảm concurrency, risk deadlock nếu lock nhiều row |
| **Optimistic locking (version column)** | `UPDATE ... WHERE version = 5 AND quantity >= 1`; 0 rows → retry | Concurrency cao, không deadlock; nhưng code phức tạp hơn, cần retry logic, conflict cao → throughput giảm |

**Khuyến nghị**: Atomic conditional UPDATE + `CHECK (quantity >= 0)` làm safety net. Chỉ nâng lên FOR UPDATE nếu conflict rate > 5%.

**2. Microservices: PaymentService commit trừ tiền, OrderService fail → khách mất tiền không có order. Root cause + pattern.**

**Root cause**: **Distributed transaction failure** — 2 service độc lập, không có coordination. Payment commit trước, Order fail sau → inconsistent state. Đây là vấn đề cơ bản của microservices: không có ACID xuyên service.

**Các pattern:**

| Pattern | Cách hoạt động | Ưu | Nhược |
|---|---|---|---|
| **Saga (compensating transactions)** | Mỗi step có undo step. Payment fail → gọi `cancelReservation()` của Inventory. Orchestration (coordinator) hoặc Choreography (event) | Mở rộng được, không blocking, không SPOF | Eventual consistency (không strong), compensation logic phức tạp, cần idempotency |
| **Outbox pattern** | Ghi event vào bảng `outbox` trong **cùng transaction** với business operation. Background job publish event ra Kafka/RabbitMQ | Đảm bảo "at-least-once" delivery, không mất event, đơn giản hơn 2PC | Cần background job, delay nhỏ giữa commit và publish, outbox table tăng size |
| **Idempotency key** | Mỗi request có unique key. Service check key trước khi xử lý → tránh duplicate khi retry | Chống duplicate khi retry/network issue; bắt buộc cho payment | Cần storage cho key (Redis/DB), TTL quản lý, key collision risk |

**Khuyến nghị production**: **Saga + Outbox + Idempotency** kết hợp. Saga điều phối flow, Outbox đảm bảo event không mất, Idempotency chống duplicate. Chấp nhận eventual consistency (khách thấy "pending" vài giây, không instant).

**3. Transaction production chạy 8 giây, gây lock waits lan, pool sắp cạn. Quy trình debug từ observability đến fix.**

**Nguyên nhân có thể:**
- Query chậm (thiếu index, full table scan, JOIN lớn).
- Transaction giữ lock quá lâu (quên COMMIT, logic phức tạp, gọi external service trong transaction).
- Lock contention (nhiều transaction cùng UPDATE hot row).
- Network latency (DB xa application, hoặc connection pool nhỏ).

**Quy trình debug:**

1. **Observability — xác định transaction nào chậm**:
   ```sql
   -- Tìm transaction đang active lâu
   SELECT pid, now() - xact_start AS duration, state, query
   FROM pg_stat_activity
   WHERE state = 'active' AND now() - xact_start > interval '5 seconds'
   ORDER BY duration DESC;

   -- Tìm lock waits
   SELECT * FROM pg_locks WHERE NOT granted;

   -- Tìm query đang chờ lock
   SELECT pid, query, wait_event_type, wait_event
   FROM pg_stat_activity
   WHERE wait_event_type = 'Lock';
   ```

2. **Slow query log**:
   ```sql
   -- postgresql.conf
   log_min_duration_statement = 1000  -- Log query > 1s
   ```
   Phân tích query plan: `EXPLAIN (ANALYZE, BUFFERS) SELECT ...` → tìm seq scan, missing index.

3. **Fix theo root cause**:
   - **Query chậm**: thêm index, rewrite query, giảm JOIN.
   - **Transaction dài**: chia nhỏ transaction, **không gọi external service trong transaction** (HTTP call, message queue publish → làm ngoài transaction, dùng outbox).
   - **Lock contention**: giảm scope lock (chỉ lock row cần UPDATE), dùng atomic UPDATE thay vì SELECT FOR UPDATE + UPDATE.
   - **Pool cạn**: tăng `maximumPoolSize` (HikariCP), nhưng ưu tiên **giữ transaction ngắn** hơn là tăng pool.

4. **Prevention**:
   ```sql
   SET statement_timeout = '10s';      -- Kill query > 10s
   SET lock_timeout = '5s';            -- Kill wait lock > 5s
   SET idle_in_transaction_session_timeout = '60s';  -- Kill idle > 60s
   ```

5. **Monitoring dài hạn**: metric `transaction_duration_p99`, `lock_waits_per_minute`, `pool_active_connections` → alert khi vượt ngưỡng.

### C. Thiết kế hệ thống (2)

**1. Banking transfer: 10,000 transfers/giây, không mất tiền, audit, chịu 1 node crash.**

**Database schema**:
```sql
CREATE TABLE accounts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(50) UNIQUE NOT NULL,
    balance NUMERIC(15, 2) CHECK (balance >= 0),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE transactions (
    id SERIAL PRIMARY KEY,
    from_user VARCHAR(50) NOT NULL,
    to_user VARCHAR(50) NOT NULL,
    amount NUMERIC(15, 2) NOT NULL,
    idempotency_key VARCHAR(100) UNIQUE NOT NULL,
    status VARCHAR(20) DEFAULT 'completed',
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX idx_transactions_from ON transactions(from_user, created_at);
CREATE INDEX idx_transactions_to ON transactions(to_user, created_at);
```

**Isolation level + concurrency control**:
- **Read Committed** (PostgreSQL default) + **atomic conditional UPDATE**:
  ```sql
  UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?;
  -- Check affected rows: 0 = insufficient funds
  ```
- Không dùng Serializable (chậm, retry nhiều). Không dùng `SELECT ... FOR UPDATE` trừ khi conflict rate cao (> 5%).
- **Lock ordering**: nếu transfer 2 chiều (A→B và B→A đồng thời), luôn lock user_id alphabetically → tránh deadlock.

**Idempotency strategy**:
- Client gửi `idempotency_key` (UUID) với mỗi transfer request.
- DB có `UNIQUE(idempotency_key)` → duplicate INSERT fail → return "already processed".
- TTL 24h cho idempotency key (cleanup job).

**Failure/retry handling**:
- **Deadlock**: retry 3 lần với exponential backoff (100ms, 200ms, 400ms).
- **Serialization failure** (nếu dùng Serializable): retry.
- **Network timeout**: client retry với cùng idempotency_key → không duplicate.
- **Node crash**: WAL đảm bảo durability (`synchronous_commit = on`). Streaming replication (1 primary + 2 replicas) cho HA. Automatic failover (Patroni/HAProxy).

**Monitoring metrics**:
- `transfer_latency_p50/p95/p99` (target: p99 < 100ms).
- `transfer_success_rate` (target: > 99.9%).
- `deadlock_rate_per_minute` (target: < 1).
- `lock_wait_time_p99` (target: < 50ms).
- `pool_active_connections` (target: < 80% max).
- `sum(balance)` toàn hệ thống (invariant: không đổi sau mỗi transfer, chỉ thay đổi khi deposit/withdraw).

**10,000 transfers/giây**: cần sharding theo `user_id` (hash partition) nếu 1 node không đủ. Hoặc dùng connection pooling mạnh (PgBouncer) + read replicas cho audit query.

**2. Booking vé máy bay: không double-booking, 50,000 concurrent users flash sale, p99 < 200ms.**

**Architecture**:
- **Frontend**: CDN cache trang tĩnh, queue system (Redis/Kafka) cho checkout request → tránh DB overload.
- **API layer**: rate-limit per user (10 req/s), idempotency key cho booking.
- **Database**: PostgreSQL với **partitioned table** theo flight_date. Read replicas cho search query.

**Transaction/locking strategy**:
- **Atomic conditional UPDATE** cho seat booking:
  ```sql
  UPDATE seats
  SET status = 'booked', user_id = ?, version = version + 1
  WHERE flight_id = ? AND seat_number = ? AND status = 'available' AND version = ?;
  -- 0 rows = seat already booked → return 409
  ```
- **Optimistic locking** (version column) — conflict rate cao trong flash sale nhưng retry nhanh.
- **Không dùng `SELECT ... FOR UPDATE`** — 50k concurrent → lock contention cực cao, deadlock risk.
- **Timeout ngắn**: `lock_timeout = '2s'`, `statement_timeout = '5s'`.

**Scale ngang**:
- **Sharding theo flight_id** (hash partition) → mỗi shard chịu 1 phần traffic.
- **Redis cache** cho seat availability (cache-aside pattern): đọc Redis trước, miss → query DB, update cache.
- **Queue system**: checkout request vào Kafka → worker process theo batch → giảm DB connection.

**Safety net (constraints)**:
```sql
CREATE TABLE bookings (
    id SERIAL PRIMARY KEY,
    flight_id INT NOT NULL,
    seat_number VARCHAR(10) NOT NULL,
    user_id INT NOT NULL,
    UNIQUE(flight_id, seat_number)  -- Không cho 2 booking cùng seat
);
```

**Xử lý conflict**:
- 409 Conflict → client retry với seat khác (UI gợi ý seat gần đó).
- Exponential backoff cho retry (100ms, 200ms, 400ms, max 3 lần).
- Nếu retry hết → "Sold out, please try later".

**p99 < 200ms**:
- Atomic UPDATE không cần lock dài → nhanh.
- Redis cache cho search query (không lock).
- Connection pooling (HikariCP max 50 connections per instance, 10 API instances → 500 connections).
- Partitioned table → query chỉ scan 1 partition.

### D. Bài tổng hợp (1)

**E-commerce có vấn đề: overselling, mất đơn, checkout chậm 10s, dữ liệu không nhất quán. Phân tích + giải pháp.**

**Phân tích root cause:**

| Vấn đề | Root cause (liên hệ ACID/isolation/locking) |
|---|---|
| **Overselling** | Race condition (lost update): 2 request cùng đọc `quantity = 1`, cả 2 trừ → `quantity = -1`. Thiếu `CHECK (quantity >= 0)` hoặc atomic UPDATE. Isolation level Read Committed mà không có concurrency control. |
| **Mất đơn hàng** | Transaction dài (checkout 10s) → timeout → connection pool cạn → request mới fail. Hoặc application crash giữa transaction → ROLLBACK nhưng client đã thấy "success" (durability violation). |
| **Checkout chậm 10s** | Transaction quá dài: gọi external service (payment gateway, email) **trong transaction** → giữ lock 10s. Hoặc query chậm (thiếu index, full scan). Hoặc lock contention (nhiều request cùng UPDATE hot row). |
| **Đơn đã tạo nhưng tồn kho không trừ** | Distributed transaction failure: OrderService commit, InventoryService fail → inconsistent. Hoặc application logic sai: INSERT order trước, UPDATE inventory sau, nhưng UPDATE fail mà không rollback order. |

**Giải pháp cho từng vấn đề:**

| Vấn đề | Giải pháp | Trade-off |
|---|---|---|
| **Overselling** | Atomic conditional UPDATE: `UPDATE inventory SET quantity = quantity - ? WHERE product_id = ? AND quantity >= ?` + `CHECK (quantity >= 0)` | Đơn giản, nhanh; nhưng conflict cao → nhiều retry |
| **Mất đơn** | Outbox pattern: INSERT order + INSERT outbox trong **cùng transaction**. Background job publish event. Idempotency key chống duplicate | Đảm bảo "at-least-once", không mất; nhưng cần background job, delay nhỏ |
| **Checkout chậm** | **Tách external service ra khỏi transaction**: payment call, email send → làm sau khi COMMIT, dùng outbox/event. Giảm transaction xuống < 500ms. Thêm index cho slow query | Nhanh hơn 10x; nhưng eventual consistency (order "pending" vài giây) |
| **Dữ liệu không nhất quán** | Saga pattern cho cross-service: OrderService → InventoryService → PaymentService. Mỗi step có compensation. Hoặc monolith (nếu có thể) để dùng local transaction | Saga: mở rộng được, nhưng phức tạp. Monolith: đơn giản, nhưng khó scale |

**Transaction strategy mới:**

- **Boundary**: mỗi transaction < 500ms. **Không gọi external service trong transaction**.
- **Isolation level**: Read Committed (default) + atomic UPDATE. Không dùng Serializable (chậm).
- **Concurrency control**: Atomic conditional UPDATE cho inventory. Optimistic locking (version column) cho order status update.
- **Timeout**: `statement_timeout = '5s'`, `lock_timeout = '2s'`, `idle_in_transaction_session_timeout = '30s'`.

**Code skeleton cho checkout:**

```typescript
async function checkout(userId: number, items: Item[], idempotencyKey: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Check idempotency
    const existing = await client.query(
      'SELECT id FROM orders WHERE idempotency_key = $1', [idempotencyKey]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return { status: 'already_processed', orderId: existing.rows[0].id };
    }

    // 2. Atomic inventory check + update cho mỗi item
    for (const item of items) {
      const res = await client.query(
        `UPDATE inventory SET quantity = quantity - $1, version = version + 1
         WHERE product_id = $2 AND quantity >= $1 AND version = $3
         RETURNING quantity`,
        [item.quantity, item.productId, item.version]
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        throw new Error(`Out of stock: product ${item.productId}`);
      }
    }

    // 3. Insert order
    const orderRes = await client.query(
      `INSERT INTO orders (user_id, total_amount, status, idempotency_key, created_at)
       VALUES ($1, $2, 'pending', $3, NOW()) RETURNING id`,
      [userId, totalAmount, idempotencyKey]
    );
    const orderId = orderRes.rows[0].id;

    // 4. Insert outbox event (cùng transaction)
    await client.query(
      `INSERT INTO outbox (event_type, payload, created_at)
       VALUES ('order.created', $1, NOW())`,
      [JSON.stringify({ orderId, userId, items })]
    );

    await client.query('COMMIT');

    // 5. External service SAU commit (không trong transaction)
    // PaymentService.charge() — async, retry với idempotency
    // EmailService.sendConfirmation() — async

    return { status: 'success', orderId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
```

**Monitoring + alerting:**

| Metric | Ngưỡng alert | Ý nghĩa |
|---|---|---|
| `checkout_latency_p99` | > 500ms | Transaction dài, cần optimize |
| `deadlock_rate_per_minute` | > 5 | Lock ordering sai, cần fix |
| `lock_wait_time_p99` | > 100ms | Contention cao, cần giảm scope lock |
| `transaction_duration_p99` | > 1s | External service trong transaction, cần tách |
| `oversell_rate` | > 0 | Atomic UPDATE fail, cần check constraint |
| `outbox_lag` | > 10s | Background job chậm, event không publish |
| `pool_active_connections` | > 80% max | Pool cạn, cần tăng size hoặc giảm transaction duration |

---

## 2. Lab PART 10 — Gợi ý / Đáp án chi tiết + Rubric

### Lab 1 — Banking Transaction System (Java 17 / JDBC hoặc TypeScript / pg)

**Ước lượng thời gian: 60–90 phút** (nếu đã chạy Code 2 trước: 45–60 phút)

**Mục tiêu**: TransferService với ACID compliance, concurrency control, idempotency, retry khi deadlock.

**Gợi ý từng task:**

1. **Schema** (đã có trong đề bài): `accounts` với `CHECK (balance >= 0)`, `transactions` với `UNIQUE(idempotency_key)`.

2. **Transfer logic**:
   ```java
   // 1. Check idempotency
   SELECT id FROM transactions WHERE idempotency_key = ?;
   // Nếu tồn tại → rollback, throw DuplicateTransactionException

   // 2. Lock source account (FOR UPDATE) — hoặc atomic UPDATE
   SELECT balance FROM accounts WHERE user_id = ? FOR UPDATE;
   // Hoặc: UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?

   // 3. Check balance
   if (balance < amount) → rollback, throw InsufficientFundsException

   // 4. Debit source
   UPDATE accounts SET balance = balance - ? WHERE user_id = ?;

   // 5. Credit destination
   UPDATE accounts SET balance = balance + ? WHERE user_id = ?;

   // 6. Insert audit log
   INSERT INTO transactions (from_user, to_user, amount, idempotency_key) VALUES (?, ?, ?, ?);

   // 7. Commit
   conn.commit();
   ```

3. **Concurrency control**: dùng `SELECT ... FOR UPDATE` (pessimistic) hoặc atomic UPDATE (optimistic). Nếu dùng FOR UPDATE, thêm retry khi deadlock.

4. **Xử lý lỗi**:
   - Insufficient funds → rollback, throw `InsufficientFundsException`.
   - Account not found → rollback, throw `AccountNotFoundException`.
   - Deadlock (SQLSTATE 40P01) → retry 3 lần với exponential backoff.
   - Duplicate idempotency key → rollback, throw `DuplicateTransactionException`.

5. **Test cases**:
   - Transfer 100 từ A (1000) sang B → A = 900, B = 1100.
   - 10 transfer đồng thời 100 từ A → balance cuối chính xác, `SUM(balance)` không đổi.
   - Transfer 2000 từ balance 1000 → rollback, balance không đổi.

**Test cases (bắt buộc pass):**
- Transfer bình thường → balance cập nhật đúng.
- Concurrent transfers → không lost update, không overdraft, `SUM(balance)` bất biến.
- Overdraft → rollback, balance không đổi.
- Duplicate idempotency key → "already processed".

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | 100% test pass; concurrent transfers không lost update; overdraft bị chặn; idempotency hoạt động; deadlock retry thành công |
| **Performance** | 2/6 | Transfer latency < 100ms; concurrent 10 transfers hoàn tất < 1s; không timeout |
| **Code quality** | 2/6 | Try-with-resources cho Connection; rollback trong catch; idempotency check trước khi lock; retry logic tách riêng; không giữ lock quá lâu |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc** — concurrent test phải pass, `SUM(balance)` bất biến.

---

### Lab 2 — E-commerce Order Processing (TypeScript / pg)

**Ước lượng thời gian: 50–70 phút** (nếu đã làm Lab 1: 40–60 phút)

**Mục tiêu**: CreateOrder với multi-table transaction, chống overselling, xử lý concurrent orders cho cùng product.

**Gợi ý từng task:**

1. **Schema** (đã có): `products`, `inventory` với `CHECK (quantity >= 0)` và `version`, `orders`, `order_items`.

2. **Order creation logic**:
   ```typescript
   await client.query('BEGIN');

   // 1. Calculate total amount
   const totalAmount = items.reduce((sum, item) => sum + item.price * item.quantity, 0);

   // 2. Insert order (status = 'pending')
   const orderRes = await client.query(
     `INSERT INTO orders (user_id, total_amount, status, created_at)
      VALUES ($1, $2, 'pending', NOW()) RETURNING id`,
     [userId, totalAmount]
   );
   const orderId = orderRes.rows[0].id;

   // 3. Atomic inventory check + update cho mỗi item
   for (const item of items) {
     const res = await client.query(
       `UPDATE inventory SET quantity = quantity - $1, version = version + 1
        WHERE product_id = $2 AND quantity >= $1
        RETURNING quantity`,
       [item.quantity, item.productId]
     );
     if (res.rowCount === 0) {
       await client.query('ROLLBACK');
       throw new Error(`Out of stock: product ${item.productId}`);
     }
   }

   // 4. Insert order items
   for (const item of items) {
     await client.query(
       `INSERT INTO order_items (order_id, product_id, quantity, price)
        VALUES ($1, $2, $3, $4)`,
       [orderId, item.productId, item.quantity, item.price]
     );
   }

   // 5. Update order status
   await client.query(
     `UPDATE orders SET status = 'confirmed' WHERE id = $1`,
     [orderId]
   );

   await client.query('COMMIT');
   ```

3. **Concurrent orders cho cùng product (hàng cuối cùng)**:
   - Atomic UPDATE `WHERE quantity >= 1` → chỉ 1 request thành công, 4 request fail (0 rows affected).
   - Không cần `SELECT ... FOR UPDATE` — atomic UPDATE đủ.

4. **Optimistic locking retry** (nếu dùng version column):
   ```typescript
   // Nếu 0 rows affected → version conflict → retry (max 3 lần)
   for (let retry = 0; retry < 3; retry++) {
     const res = await client.query(
       `UPDATE inventory SET quantity = quantity - $1, version = version + 1
        WHERE product_id = $2 AND version = $3 AND quantity >= $1`,
       [item.quantity, item.productId, item.version]
     );
     if (res.rowCount > 0) break;
     // Fetch new version và retry
   }
   ```

**Test cases (bắt buộc):**
- Tạo đơn khi tồn kho đủ → 201, quantity giảm.
- Tạo đơn khi tồn kho thiếu → 409, quantity giữ nguyên.
- 5 đơn đồng thời cho item còn 1 → đúng 1 thành công, 4 bị từ chối, quantity = 0.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | 100% test pass; concurrent test: đúng 1 thành công, 4 fail; quantity luôn >= 0; không double selling |
| **Performance** | 2/6 | Order creation < 100ms; concurrent 5 orders hoàn tất < 500ms; không timeout |
| **Code quality** | 2/6 | Atomic UPDATE (không SELECT + UPDATE riêng); try-catch-rollback; version column cho optimistic locking; error message rõ ràng |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc** — concurrent test phải pass, không overselling.

---

### Lab 3 — Deadlock Detection và Prevention (TypeScript / pg)

**Ước lượng thời gian: 40–55 phút**

**Mục tiêu**: Mô phỏng deadlock, quan sát error, sửa bằng lock ordering + retry.

**Gợi ý từng task:**

1. **Schema**: `accounts_a`, `accounts_b` (đã có).

2. **Tạo deadlock**:
   ```typescript
   // T1: lock accounts_a[1], delay, lock accounts_b[1]
   // T2: lock accounts_b[1], delay, lock accounts_a[1]
   // → deadlock
   ```

3. **Quan sát error**:
   ```
   ERROR: deadlock detected
   Detail: Process 123 waits for ShareLock on transaction 456; blocked by process 456.
   SQLSTATE: 40P01
   ```

4. **Sửa: lock ordering**:
   ```typescript
   // Luôn lock theo id tăng dần
   const firstId = Math.min(id1, id2);
   const secondId = Math.max(id1, id2);

   await client.query('BEGIN');
   await client.query('UPDATE accounts_a SET balance = balance - 100 WHERE id = $1', [firstId]);
   await client.query('UPDATE accounts_b SET balance = balance + 100 WHERE id = $1', [secondId]);
   await client.query('COMMIT');
   ```

5. **Retry với exponential backoff**:
   ```typescript
   async function transferWithRetry() {
     for (let i = 0; i < 3; i++) {
       try {
         await transfer();
         return;
       } catch (e) {
         if (e.code === '40P01') { // deadlock
           await sleep(Math.pow(2, i) * 100);
           continue;
         }
         throw e;
       }
     }
   }
   ```

6. **Test**: chạy 100 cặp transaction đồng thời → 0 deadlock sau khi sửa.

**Test cases:**
- Chạy 100 cặp T1/T2 đồng thời → 0 lỗi deadlock.
- Tất cả transaction hoàn tất, dữ liệu nhất quán.
- Số lần retry < 5 cho mỗi transaction.

**Rubric:**

| Tiêu chí | Điểm | Đạt khi… |
|---|---|---|
| **Functional** | 6/6 | 100 cặp transaction: 0 deadlock sau khi sửa; tất cả hoàn tất; dữ liệu nhất quán; retry < 5 lần |
| **Performance** | 2/6 | 100 cặp hoàn tất < 10s; không timeout; retry delay hợp lý (100ms, 200ms, 400ms) |
| **Code quality** | 2/6 | Lock ordering nhất quán; retry logic tách riêng; error handling rõ ràng; không giữ lock quá lâu |

**Tổng đạt**: ≥ 8/10. **Functional bắt buộc** — 100 cặp transaction: 0 deadlock.

---

## 3. Bảng tổng hợp thời gian lab

| Lab | Stack | Ước lượng | Phụ thuộc |
|---|---|---|---|
| Lab 1 — Banking Transaction | Java 17 / JDBC hoặc TypeScript / pg | **60–90 phút** | Đã chạy Code 2 → 45–60 phút |
| Lab 2 — E-commerce Order | TypeScript / pg | **50–70 phút** | Làm sau Lab 1 (cùng pattern) |
| Lab 3 — Deadlock Detection | TypeScript / pg | **40–55 phút** | Nhẹ nhất, làm sau Lab 1–2 |
| **Tổng 3 lab** | | **~2.5–3.5 giờ** | Lesson ước tính 90–120 phút **chưa gồm full lab** — làm Lab 1 nền + đọc rubric Lab 2–3 nếu short on time |

**Khuyến nghị thứ tự**: Lab 1 (nền, 1–1.5 giờ) → Lab 2 (cùng pattern, nhanh hơn) → Lab 3 (deadlock, nhẹ nhất).

---

## 4. Đáp án nhanh — Self-check (PART 13–14)

### PART 13 — Flashcards (10 câu)

| # | Câu hỏi | Đáp án nhanh |
|---|---|---|
| Q1 | ACID là gì? | **Atomicity, Consistency, Isolation, Durability** — 4 tính chất đảm bảo transaction đáng tin cậy. Atomicity: all-or-nothing (undo log). Consistency: constraint thỏa (CHECK, FK). Isolation: concurrent không ảnh hưởng (locking/MVCC). Durability: committed tồn tại vĩnh viễn (WAL). |
| Q2 | Atomicity nghĩa là gì? | **All or nothing** — hoặc mọi operation thành công (COMMIT), hoặc tất cả bị undo (ROLLBACK). Triển khai bằng undo log: ghi giá trị cũ trước khi ghi mới, crash recovery replay undo để rollback transaction chưa commit. |
| Q3 | Isolation level nào chặt nhất và default PostgreSQL/MySQL? | **Serializable** chặt nhất (không cho phép bất kỳ anomaly nào). PostgreSQL default: **Read Committed**. MySQL InnoDB default: **Repeatable Read**. |
| Q4 | MVCC là gì? | **Multi-Version Concurrency Control** — mỗi row có nhiều version (xmin/xmax). Reader đọc version cũ (snapshot), writer tạo version mới → reader không block writer, writer không block reader. Long-running transaction gây bloat (dead tuple không được VACUUM). |
| Q5 | Deadlock là gì? | 2+ transaction giữ lock của nhau và chờ nhau, không ai tiến được. Database detect cycle (wait-for graph) → kill 1 victim. Phòng ngừa: lock ordering, timeout. Xử lý: retry với exponential backoff. |
| Q6 | `SELECT ... FOR UPDATE` dùng để làm gì? | Kẹp **exclusive lock** lên các row được select cho đến khi COMMIT/ROLLBACK. Dùng để serialize update trên cùng rows, tránh lost update. Transaction khác muốn UPDATE row đó phải chờ. |
| Q7 | WAL đảm bảo tính chất nào? | **Durability** — ghi log trước (WAL), data file sau. Sau COMMIT, WAL đã fsync. Crash recovery: replay WAL để khôi phục transaction đã commit. `synchronous_commit = on` đảm bảo fsync trước khi trả COMMIT OK. |
| Q8 | Khi nào dùng Saga thay vì 2PC? | Khi **microservices phân tán**, cần scale, không chịu được blocking của 2PC. Saga dùng compensating transactions, chấp nhận **eventual consistency** (không strong). 2PC: nhất quán mạnh nhưng blocking, coordinator là SPOF. |
| Q9 | Lost update là gì và cách khắc phục? | 2 transactions đọc cùng row rồi đều ghi, 1 update bị ghi đè mất. Khắc phục: **pessimistic** (`SELECT ... FOR UPDATE` — khóa row, T2 chờ T1 commit) hoặc **optimistic** (version column — T2 check version, nếu thay đổi → retry). |
| Q10 | Phantom read khác non-repeatable read thế nào? | **Non-repeatable read**: cùng row đọc 2 lần ra giá trị khác (row bị UPDATE bởi transaction khác). **Phantom read**: query range trả về số row khác (row mới INSERT bởi transaction khác). Repeatable Read ngăn non-repeatable read; Serializable ngăn cả 2. |

### PART 14 — Checklist tự đánh giá (10 mục)

| # | Checklist | Cách tự kiểm nhanh |
|---|---|---|
| 1 | Giải thích ACID với ví dụ implementation | Atomicity → undo log. Consistency → CHECK constraint. Isolation → MVCC/locking. Durability → WAL. Ví dụ banking cho mỗi tính chất. |
| 2 | Phân biệt 4 isolation levels + anomalies | Read Uncommitted (dirty read) → Read Committed (non-repeatable) → Repeatable Read (phantom) → Serializable (không anomaly). PostgreSQL default: Read Committed. MySQL: Repeatable Read. |
| 3 | Transaction code với try-catch-rollback | `conn.setAutoCommit(false)` → try { ... commit() } catch { rollback(); throw } → finally { conn.close() }. Try-with-resources cho Connection. |
| 4 | Pessimistic (FOR UPDATE) và optimistic (version) | FOR UPDATE: lock row, transaction khác chờ. Version: `UPDATE ... WHERE version = 5`, 0 rows → retry. Pessimistic: đơn giản, risk deadlock. Optimistic: concurrency cao, cần retry. |
| 5 | Phát hiện + xử lý deadlock | Log: "deadlock detected" SQLSTATE 40P01. Phòng ngừa: lock ordering (id tăng dần). Xử lý: retry 3 lần exponential backoff. Monitor: `pg_locks`, `pg_stat_activity`. |
| 6 | Transaction cho banking, e-commerce, booking | Banking: atomic UPDATE + CHECK + idempotency. E-commerce: atomic inventory UPDATE + version column. Booking: UNIQUE constraint + atomic UPDATE + retry. |
| 7 | Trade-off consistency vs performance | Read Committed: nhanh, non-repeatable read. Serializable: chậm, không anomaly. Chọn theo business requirement, không phải mặc định cao nhất. |
| 8 | MVCC và 2PC/Saga với trade-offs | MVCC: reader không block writer, concurrency cao, nhưng long transaction → bloat. 2PC: strong consistency, blocking, SPOF. Saga: eventual consistency, scale được, compensation phức tạp. |
| 9 | 3 labs đạt acceptance criteria | Lab 1: concurrent transfers, SUM(balance) bất biến. Lab 2: 5 concurrent orders, đúng 1 thành công. Lab 3: 100 cặp transaction, 0 deadlock. |
| 10 | 11 câu assessment không cần đáp án | 5 hiểu biết (ACID, isolation, MVCC, deadlock, 2PC) + 3 tình huống (overselling, distributed failure, long transaction) + 2 thiết kế (banking, booking) + 1 tổng hợp (e-commerce fix). |

---

## Quick-ref — Bảng so sánh nhanh

### Isolation levels và anomalies

| Isolation level | Dirty read | Non-repeatable read | Phantom read | Hiệu năng | Khi nào dùng |
|---|---|---|---|---|---|
| Read Uncommitted | Có | Có | Có | Cao nhất | Analytics, báo cáo xấp xỉ |
| Read Committed | Không | Có | Có | Cao | **PostgreSQL default**, đa phần ứng dụng web |
| Repeatable Read | Không | Không | Có (MySQL) / Không (PostgreSQL) | Trung bình | **MySQL default**, business transactions |
| Serializable | Không | Không | Không | Thấp nhất | Giao dịch tài chính then chốt |

### Concurrency control methods

| Phương pháp | Ưu | Nhược | Khi nào dùng |
|---|---|---|---|
| **Pessimistic (FOR UPDATE)** | Đơn giản, dự đoán được, không conflict lúc commit | Risk deadlock, giảm concurrency, giữ lock lâu | Transaction ngắn, conflict rate cao |
| **Optimistic (MVCC + version)** | Concurrency cao, không deadlock, reader không bị chặn | Conflict ghi, cần retry, code phức tạp | Đọc nhiều, ít conflict ghi |
| **Atomic conditional UPDATE** | Đơn giản nhất, không cần lock, nhanh | Conflict cao → nhiều retry | Default choice cho most cases |

### Distributed transactions

| Pattern | Ưu | Nhược | Khi nào dùng |
|---|---|---|---|
| **2PC** | Strong consistency, ACID xuyên resource | Blocking, coordinator SPOF, chậm | Monolithic DB, XA resources |
| **Saga** | Scale được, không SPOF, bền vững | Eventual consistency, compensation phức tạp | Microservices, cross-service flow |
| **Outbox** | At-least-once delivery, không mất event | Cần background job, delay nhỏ | Publish event sau commit |

---
