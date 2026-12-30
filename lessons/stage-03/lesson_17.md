# Lesson 17: Database Transactions & ACID Properties — Xây Dựng Hệ Thống Đáng Tin Cậy Từ Nguyên Lý Đến Production

**Stage 3 | Database Engineering | Lesson 17**

> *"Transaction không phải là một tính năng của database — nó là lời hứa rằng dữ liệu của bạn sẽ không bao giờ nói dối, kể cả khi server bốc cháy."*

---

## PART 1 – Learning Objectives

### Tên bài
Database Transactions & ACID Properties — Xây dựng hệ thống đáng tin cậy từ nguyên lý đến production.

### Module
Database Engineering (Stage 3) — Lesson 17.

### Objectives
Sau bài học này, bạn có thể:

1. Hiểu bản chất transaction: **atomicity, consistency, isolation, durability** — không chỉ định nghĩa, mà còn biết *tại sao* mỗi tính chất tồn tại và *cái gì vỡ* khi thiếu nó.
2. Phân tích được 4 isolation levels: **Read Uncommitted, Read Committed, Repeatable Read, Serializable** — kèm anomaly cụ thể (dirty read, non-repeatable read, phantom read).
3. Giải thích được cơ chế concurrency control: **locking (pessimistic)** với `SELECT ... FOR UPDATE`, và **MVCC (optimistic)** với version chain.
4. Thiết kế được transaction cho hệ thống production: banking, e-commerce, inventory — với idempotency, retry, và safety net.
5. Phát hiện và xử lý **deadlock, race condition, lost update** — từ log đến root cause đến fix.
6. So sánh trade-off giữa **consistency và performance** — biết khi nào chọn isolation level cao, khi nào hạ xuống.

### Prerequisites
- **Bài 16:** NoSQL Databases (MongoDB, Cassandra, Redis) — đã học eventual consistency, biết khi nào nó *không* đủ.
- Kiến thức SQL cơ bản: `SELECT, INSERT, UPDATE, DELETE`, JOIN, PRIMARY KEY, FOREIGN KEY.
- Hiểu về database indexing và query optimization (Bài 15).

### Estimated time
90–120 phút (đọc lý thuyết 40' + code lab 40' + assessment 20').

### Liên hệ bài trước / bài sau
- **Bài trước (lesson_16):** NoSQL với eventual consistency phù hợp cho feed, chat, analytics — nhưng khi chuyển tiền, bạn cần *strong consistency*. Bài này trả lời: làm sao đạt được điều đó trong relational database.
- **Bài sau (lesson_18):** Caching Patterns (Redis, Memcached, CDN) — cache là bản sao của data, và consistency giữa cache với database là một bài toán transaction mở rộng. Hiểu ACID trước, rồi mới nói cache invalidate đúng lúc.

---

## PART 2 – Problem First

### Tình huống mở đầu: Hệ thống chuyển khoản ngân hàng

Bạn là backend engineer cho một ngân hàng. Feature chuyển khoản:

```
User A chuyển 100,000 VND cho User B
```

Code ban đầu (naive):

```sql
-- Step 1: Trừ tiền A
UPDATE accounts SET balance = balance - 100000 WHERE user_id = 'A';

-- Step 2: Cộng tiền B
UPDATE accounts SET balance = balance + 100000 WHERE user_id = 'B';
```

**Kịch bản thảm họa:**

1. Step 1 chạy thành công. A mất 100k.
2. **Server crash** (OOM, network cut, power loss) trước khi Step 2 chạy.
3. Database restart. A vẫn mất 100k. B không nhận được gì.
4. **100,000 VND bốc hơi.** Khách hàng gọi hotline. Ngân hàng bồi thường. Bạn bị review.

### Vấn đề rộng hơn

Đây không phải bug hiếm. Nó xuất hiện ở mọi hệ thống có *nhiều bước phải thành công cùng nhau*:

- **E-commerce:** Đặt hàng thành công nhưng không trừ inventory → bán quá số lượng thực tế (overselling).
- **Booking system:** 2 người đặt cùng 1 phòng cuối cùng → cả 2 đều thấy "còn phòng" → double booking.
- **Inventory:** Bán quá số lượng tồn kho thực tế vì race condition giữa các request đồng thời.
- **Payment:** Trừ tiền thành công nhưng không tạo được order → khách mất tiền, không có hàng.

### Câu hỏi Socratic

- Làm sao đảm bảo **hoặc cả 2 bước đều thành công, hoặc cả 2 đều rollback**?
- Nếu 100 request cùng chuyển khoản từ A (balance 1,000,000) sang B, làm sao tránh "A rút quá số dư"?
- Nếu server crash *ngay sau khi* báo "thành công" cho client, làm sao đảm bảo dữ liệu đã được ghi vĩnh viễn?

**Câu trả lời nằm ở concept: Transaction — một đơn vị công việc không thể chia cắt.**

---

## PART 3 – Runnable Code First

### Code 1: Basic transaction trong PostgreSQL (SQL thuần)

**File:** `transfer.sql`

```sql
-- Tạo bảng test
CREATE TABLE accounts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(50) UNIQUE NOT NULL,
    balance NUMERIC(15, 2) CHECK (balance >= 0)
);

INSERT INTO accounts (user_id, balance) VALUES ('A', 1000000.00), ('B', 500000.00);

-- Transaction chuyển khoản
BEGIN;

UPDATE accounts SET balance = balance - 100000 WHERE user_id = 'A';
UPDATE accounts SET balance = balance + 100000 WHERE user_id = 'B';

COMMIT;

-- Kiểm tra
SELECT * FROM accounts;
-- Expected: A = 900000, B = 600000
```

**Cách chạy:**

```bash
psql -U postgres -d banking -f transfer.sql
```

**Nếu muốn test rollback:**

```sql
BEGIN;
UPDATE accounts SET balance = balance - 100000 WHERE user_id = 'A';
-- Giả sử phát hiện lỗi, hoặc server crash
ROLLBACK;

SELECT * FROM accounts;
-- Expected: A = 1000000 (không đổi), B = 500000 (không đổi)
```

**Giải thích từng bước:**

- `BEGIN`: đánh dấu bắt đầu transaction. Mọi thay đổi sau này chỉ *nhìn thấy được* trong transaction này, chưa ghi vĩnh viễn.
- `UPDATE ...`: thực thi thay đổi. Nếu có lỗi (ví dụ: balance < 0 vi phạm CHECK constraint), transaction tự động abort.
- `COMMIT`: ghi vĩnh viễn xuống disk. Sau lệnh này, dù server crash, dữ liệu vẫn còn (durability).
- `ROLLBACK`: hủy mọi thay đổi từ đầu transaction. Database trở về trạng thái trước `BEGIN`.

### Code 2: Transaction trong Java 17 với JDBC

**File:** `TransferService.java`

```java
import java.math.BigDecimal;
import java.sql.*;
import javax.sql.DataSource;

public class TransferService {
    private final DataSource dataSource;

    public TransferService(DataSource dataSource) {
        this.dataSource = dataSource;
    }

    public void transfer(String fromUser, String toUser, BigDecimal amount) throws SQLException {
        // Connection.setAutoCommit(false) = bắt đầu transaction
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);

            try {
                // Step 1: Trừ tiền, khóa row để tránh race condition
                String debitSql = "UPDATE accounts SET balance = balance - ? WHERE user_id = ? AND balance >= ?";
                try (PreparedStatement ps = conn.prepareStatement(debitSql)) {
                    ps.setBigDecimal(1, amount);
                    ps.setString(2, fromUser);
                    ps.setBigDecimal(3, amount);
                    int rows = ps.executeUpdate();
                    if (rows == 0) {
                        conn.rollback();
                        throw new SQLException("Insufficient funds or account not found");
                    }
                }

                // Step 2: Cộng tiền
                String creditSql = "UPDATE accounts SET balance = balance + ? WHERE user_id = ?";
                try (PreparedStatement ps = conn.prepareStatement(creditSql)) {
                    ps.setBigDecimal(1, amount);
                    ps.setString(2, toUser);
                    int rows = ps.executeUpdate();
                    if (rows == 0) {
                        conn.rollback();
                        throw new SQLException("Destination account not found");
                    }
                }

                // Step 3: Ghi audit log
                String auditSql = "INSERT INTO transactions (from_user, to_user, amount, created_at) VALUES (?, ?, ?, NOW())";
                try (PreparedStatement ps = conn.prepareStatement(auditSql)) {
                    ps.setString(1, fromUser);
                    ps.setString(2, toUser);
                    ps.setBigDecimal(3, amount);
                    ps.executeUpdate();
                }

                // Tất cả thành công -> commit
                conn.commit();
            } catch (SQLException e) {
                // Bất kỳ lỗi nào -> rollback toàn bộ
                conn.rollback();
                throw e;
            }
        }
        // try-with-resources tự đóng connection, trả về pool
    }
}
```

**Cách chạy:**

```bash
# Build với Maven/Gradle, chạy trong Spring Boot app
./mvnw spring-boot:run

# Test qua REST endpoint
curl -X POST http://localhost:8080/api/transfer \
  -H "Content-Type: application/json" \
  -d '{"from":"A","to":"B","amount":100000}'
```

**Expected output:**

```
HTTP 200 OK
{"status":"success","message":"Transfer completed"}

# Kiểm tra database:
# A: 900000, B: 600000
```

**Giải thích pattern:**

- `setAutoCommit(false)`: mặc định JDBC auto-commit mỗi statement. Tắt đi để gộp nhiều statement vào 1 transaction.
- `try-with-resources` cho `Connection`: đảm bảo connection được trả về pool, kể cả khi có exception.
- `conn.rollback()` trong catch: hủy mọi thay đổi nếu bất kỳ step nào fail.
- `conn.commit()` chỉ gọi khi *tất cả* step thành công.
- Kiểm tra `rows == 0`: nếu UPDATE không ảnh hưởng row nào (ví dụ: balance < amount), rollback ngay.

### Code 3: Demonstrate race condition (TypeScript/Node.js với pg)

**File:** `race-condition-demo.ts`

```typescript
import { Pool } from 'pg';

const pool = new Pool({
  connectionString: 'postgresql://postgres:postgres@localhost:5432/banking'
});

async function setup() {
  // Demo cố ý KHÔNG có CHECK (balance >= 0) để thấy balance thật sự xuống âm;
  // production luôn giữ constraint này làm safety net.
  await pool.query(`
    DROP TABLE IF EXISTS accounts;
    CREATE TABLE accounts (
      id SERIAL PRIMARY KEY,
      user_id VARCHAR(50) UNIQUE NOT NULL,
      balance NUMERIC(15, 2)
    );
    INSERT INTO accounts (user_id, balance) VALUES ('A', 1000.00), ('B', 0.00);
  `);
}

// Race condition: đọc balance, rồi update dựa trên giá trị đọc được
async function buggyWithdraw(userId: string, amount: number) {
  const client = await pool.connect();
  try {
    // Step 1: Đọc balance hiện tại
    const res = await client.query(
      'SELECT balance FROM accounts WHERE user_id = $1',
      [userId]
    );
    const currentBalance = parseFloat(res.rows[0].balance);

    // Giả lập delay (network, processing) — làm race condition dễ xảy ra
    await new Promise(r => setTimeout(r, 100));

    // Step 2: Kiểm tra và trừ tiền
    if (currentBalance >= amount) {
      await client.query(
        'UPDATE accounts SET balance = balance - $1 WHERE user_id = $2',
        [amount, userId]
      );
      console.log(`${userId}: Withdraw ${amount} success. New balance: ${currentBalance - amount}`);
    } else {
      console.log(`${userId}: Insufficient funds`);
    }
  } finally {
    client.release();
  }
}

async function main() {
  await setup();

  // Chạy 10 withdraw đồng thời, mỗi cái rút 150 (tổng 1500 > balance 1000)
  console.log('Starting 10 concurrent withdrawals of 150 each...');
  const promises = Array(10).fill(null).map(() => buggyWithdraw('A', 150));
  await Promise.all(promises);

  // Kiểm tra kết quả
  const res = await pool.query('SELECT balance FROM accounts WHERE user_id = $1', ['A']);
  console.log(`\nFinal balance of A: ${res.rows[0].balance}`);
  console.log('Expected: >= 0 (không được âm)');
  console.log('Actual: Có thể < 0 vì race condition!');

  await pool.end();
}

main().catch(console.error);
```

**Cách chạy:**

```bash
npx ts-node race-condition-demo.ts
```

**Expected output (race condition xảy ra):**

```
Starting 10 concurrent withdrawals of 150 each...
A: Withdraw 150 success. New balance: 850
A: Withdraw 150 success. New balance: 850
A: Withdraw 150 success. New balance: 850
... (tất cả đều thấy balance = 1000, đều thành công)

Final balance of A: -500.00
Expected: >= 0 (không được âm)
Actual: Có thể < 0 vì race condition!
```

**Giải thích lost update problem:**

- 10 request cùng đọc `balance = 1000`.
- Cả 10 đều thấy `1000 >= 150` → đều trừ 150.
- Kết quả: `1000 - 150*10 = -500` (âm!).
- Demo cố ý bỏ `CHECK (balance >= 0)` để balance thật sự xuống âm. Nếu có CHECK (như Code 1), database sẽ chặn lần trừ đẩy số dư dưới 0 — nhưng application vẫn sai: log báo "success" với giá trị stale, request nhận lỗi constraint thay vì "Insufficient funds" rõ ràng. Production: luôn đặt cả CHECK (safety net) *và* atomic UPDATE có điều kiện.

**Fix:** Dùng `SELECT ... FOR UPDATE` hoặc atomic UPDATE:

```typescript
// Fix: Atomic UPDATE với điều kiện
async function safeWithdraw(userId: string, amount: number) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `UPDATE accounts 
       SET balance = balance - $1 
       WHERE user_id = $2 AND balance >= $1 
       RETURNING balance`,
      [amount, userId]
    );
    if (res.rowCount === 0) {
      await client.query('ROLLBACK');
      console.log(`${userId}: Insufficient funds`);
      return;
    }
    await client.query('COMMIT');
    console.log(`${userId}: Withdraw ${amount} success. New balance: ${res.rows[0].balance}`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
```

**Cách kiểm tra:**

```bash
# Quan sát lock trong PostgreSQL
psql -U postgres -d banking -c "SELECT * FROM pg_locks WHERE NOT granted;"
psql -U postgres -d banking -c "SELECT * FROM pg_stat_activity WHERE state = 'active';"
```

---

## PART 4 – First Principles Explanation

### Bản chất transaction

Transaction là **logical unit of work** — một nhóm thao tác database mà hoặc *tất cả thành công*, hoặc *tất cả thất bại*. Không có "thành công một nửa".

**Analogy:** Atomic operation trong physics — không thể chia nhỏ hơn. Bạn không thể "chuyển một nửa tiền". Hoặc chuyển hết, hoặc không chuyển gì.

**Database state transition:** Database chuyển từ *consistent state* này sang *consistent state* khác. Giữa chừng (khi transaction đang chạy), state có thể *inconsistent* (ví dụ: A đã trừ nhưng B chưa cộng), nhưng khi commit, state phải consistent trở lại.

### ACID properties chi tiết

#### Atomicity — All or Nothing

**Định nghĩa:** Mọi operation trong transaction đều thành công (COMMIT), hoặc mọi operation đều bị undo (ROLLBACK).

**Implementation: Undo log (rollback segment)**

- Khi bạn UPDATE một row, database ghi *giá trị cũ* vào undo log trước khi ghi giá trị mới.
- Nếu transaction rollback, database đọc undo log và restore giá trị cũ.
- Nếu server crash giữa transaction, khi restart, database dùng undo log để rollback các transaction chưa commit.

**Ví dụ:**

```sql
BEGIN;
UPDATE accounts SET balance = 900 WHERE id = 1;  -- balance cũ: 1000
-- Server crash ở đây
-- Khi restart, database đọc undo log: "id=1, old_value=1000"
-- Restore: balance = 1000
```

#### Consistency — Database luôn đúng

**Định nghĩa:** Transaction đưa database từ state hợp lệ sang state hợp lệ. Mọi constraint (primary key, foreign key, unique, check) và business rule đều được thỏa mãn.

**Implementation:**

- **Database constraints:** `CHECK (balance >= 0)`, `UNIQUE(email)`, `FOREIGN KEY(user_id) REFERENCES users(id)`.
- **Business rules:** Thường enforce ở application layer, nhưng có thể dùng trigger hoặc stored procedure.
- **Trigger:** Tự động chạy khi INSERT/UPDATE/DELETE, enforce rule.

**Ví dụ:**

```sql
-- Constraint: balance không được âm
CREATE TABLE accounts (
    id SERIAL PRIMARY KEY,
    balance NUMERIC CHECK (balance >= 0)
);

BEGIN;
UPDATE accounts SET balance = -100 WHERE id = 1;
-- ERROR: new row for relation "accounts" violates check constraint "accounts_balance_check"
-- Transaction tự động rollback
```

#### Isolation — Concurrent transactions không ảnh hưởng lẫn nhau

**Định nghĩa:** Nhiều transaction chạy đồng thời, nhưng kết quả phải *giống như* chúng chạy tuần tự (serializable).

**Vấn đề nếu không có isolation:**

- **Dirty read:** Đọc dữ liệu chưa commit của transaction khác. Nếu transaction đó rollback, dữ liệu bạn đọc là "bẩn" — không tồn tại.
- **Non-repeatable read:** Đọc cùng 1 row 2 lần trong 1 transaction, ra 2 giá trị khác nhau (vì transaction khác đã UPDATE).
- **Phantom read:** Query cùng 1 điều kiện 2 lần, ra số row khác nhau (vì transaction khác đã INSERT).

**Implementation:** Locking hoặc MVCC (sẽ nói chi tiết ở PART 5).

#### Durability — Committed data tồn tại vĩnh viễn

**Định nghĩa:** Một khi transaction đã COMMIT, dữ liệu tồn tại vĩnh viễn, kể cả khi server crash, power loss, disk failure.

**Implementation: Write-ahead log (WAL)**

- **Nguyên lý:** Ghi log *trước*, ghi data file *sau*.
- Khi bạn COMMIT, database ghi transaction vào WAL (trên disk) trước, rồi mới ghi vào data file (có thể buffered, chưa fsync).
- Nếu server crash sau COMMIT nhưng trước khi ghi data file, khi restart, database *replay WAL* để khôi phục các transaction đã commit.

**Ví dụ:**

```
1. BEGIN
2. UPDATE accounts SET balance = 900 WHERE id = 1
3. COMMIT
   -> Ghi WAL: "T1: UPDATE id=1, old=1000, new=900"
   -> Ghi data file: (buffered, chưa fsync)
4. Server crash (power loss)
5. Restart
   -> Đọc WAL, thấy T1 đã commit
   -> Replay: UPDATE id=1, balance = 900
   -> Data file được khôi phục
```

**fsync:** Đảm bảo WAL được ghi xuống disk vật lý, không chỉ OS buffer. `synchronous_commit = on` trong PostgreSQL đảm bảo điều này.

### Transaction lifecycle

```
Active → Partially Committed → Committed
   ↓
Failed → Aborted
```

- **Active:** Transaction đang chạy, thực thi các statement.
- **Partially committed:** Statement cuối cùng đã thực thi, nhưng chưa ghi xuống disk.
- **Committed:** Transaction thành công, dữ liệu đã ghi vĩnh viễn (WAL đã fsync).
- **Failed:** Lỗi xảy ra (constraint violation, deadlock, crash). Transaction không thể tiếp tục.
- **Aborted:** Transaction bị rollback, database trở về state trước BEGIN.

### Memory & Performance

**Transaction overhead:**

- **Lock manager:** Quản lý lock trên row/page/table. Mỗi lock tốn memory.
- **Log buffer:** Buffer WAL trước khi ghi disk. Tốn memory.
- **Undo/redo log:** Ghi giá trị cũ (undo) và mới (redo). Tốn memory và disk I/O.

**Long transaction = giữ lock lâu = giảm concurrency:**

- Nếu transaction giữ lock trên 1 row trong 10 giây, các transaction khác muốn UPDATE row đó phải chờ.
- **Trade-off:** Isolation level cao (Serializable) = an toàn nhưng chậm. Isolation level thấp (Read Committed) = nhanh nhưng có thể gặp anomaly.

---

## PART 5 – Deep Technical Exploration

### Isolation levels chi tiết (SQL-92 và các extension)

#### Read Uncommitted

- **Cho phép:** Dirty read, non-repeatable read, phantom read.
- **Performance:** Cao nhất (ít lock nhất).
- **Consistency:** Thấp nhất.
- **Use case:** Analytics query, báo cáo xấp xỉ, không cần exact data.
- **Ví dụ:** `SELECT SUM(balance) FROM accounts` — không cần chính xác từng đồng, chỉ cần ước lượng.

**PostgreSQL:** Không hỗ trợ Read Uncommitted (tự động nâng lên Read Committed).

#### Read Committed (PostgreSQL default)

- **Cho phép:** Non-repeatable read, phantom read.
- **Không cho phép:** Dirty read.
- **Cơ chế:** Mỗi *statement* thấy snapshot tại thời điểm bắt đầu statement. Statement sau thấy commit của statement trước.
- **Use case:** General purpose, hầu hết ứng dụng web.

**Ví dụ non-repeatable read:**

```sql
-- Transaction 1
BEGIN;
SELECT balance FROM accounts WHERE id = 1;  -- 1000
-- (Transaction 2 UPDATE balance = 900, COMMIT)
SELECT balance FROM accounts WHERE id = 1;  -- 900 (khác lần đầu!)
```

#### Repeatable Read (MySQL default)

- **Cho phép:** Phantom read (MySQL), hoặc không cho phép (PostgreSQL).
- **Không cho phép:** Dirty read, non-repeatable read.
- **Cơ chế (PostgreSQL):** Mỗi *transaction* thấy snapshot tại thời điểm bắt đầu transaction. Mọi statement trong transaction thấy cùng 1 snapshot.
- **Use case:** Business transactions, khi cần đọc cùng 1 dữ liệu nhiều lần.

**PostgreSQL vs MySQL:**

- **PostgreSQL Repeatable Read:** Dùng MVCC snapshot, thực tế ngăn được phantom read (nhưng không guarantee serializable).
- **MySQL InnoDB Repeatable Read:** Dùng gap lock, ngăn phantom read nhưng có thể gây deadlock.

#### Serializable

- **Không cho phép:** Bất kỳ anomaly nào (dirty read, non-repeatable read, phantom read).
- **Cơ chế:** Serial execution (chạy tuần tự) hoặc predicate locking (Serializable Snapshot Isolation - SSI trong PostgreSQL).
- **Performance:** Thấp nhất.
- **Use case:** Critical financial transactions, khi cần guarantee mạnh nhất.

**PostgreSQL Serializable:**

- Dùng SSI (Serializable Snapshot Isolation) — một dạng MVCC nâng cao.
- Detect *serialization anomaly* (ví dụ: 2 transaction đọc cùng data, rồi update dựa trên giá trị đọc được).
- Khi detect, trả về error `SQLSTATE 40001` (serialization failure), application phải retry.

### Concurrency control mechanisms

#### Pessimistic locking

**`SELECT ... FOR UPDATE`:** Khóa row cho đến khi transaction COMMIT/ROLLBACK. Transaction khác muốn UPDATE row đó phải chờ.

```sql
BEGIN;
SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;
-- Row bị khóa, transaction khác không thể UPDATE
UPDATE accounts SET balance = balance - 100 WHERE id = 1;
COMMIT;
-- Row được giải phóng
```

**Lock types:**

- **Shared lock (read lock):** Nhiều transaction có thể đọc cùng row, nhưng không ai được UPDATE.
- **Exclusive lock (write lock):** Chỉ 1 transaction được đọc/UPDATE. Các transaction khác phải chờ.

**Lock escalation:** Khi số lock quá nhiều, database tự động escalate từ row lock → page lock → table lock (SQL Server). InnoDB dùng intention lock để tránh escalation.

**Deadlock detection:** Database xây dựng *wait-for graph* (đồ thị chờ). Nếu có cycle → deadlock. Kill 1 transaction (victim) và trả về error.

#### Optimistic concurrency (MVCC)

**Multi-Version Concurrency Control (MVCC):**

- Mỗi row có *nhiều version*.
- Khi UPDATE, tạo version mới, giữ version cũ.
- Reader đọc version cũ (không block writer). Writer tạo version mới (không block reader).
- **Version chain:** `v1 → v2 → v3` với `xmin` (transaction tạo version) và `xmax` (transaction xóa version).

**PostgreSQL MVCC:**

- Mỗi tuple (row) có `xmin` (transaction ID tạo) và `xmax` (transaction ID xóa).
- Transaction thấy các tuple có `xmin < transaction_id` và `xmax = NULL` hoặc `xmax > transaction_id`.
- **Garbage collection:** `VACUUM` xóa các tuple cũ không còn transaction nào thấy.

**MySQL InnoDB MVCC:**

- Dùng undo log để tạo version cũ.
- Read view: snapshot của các transaction đang active tại thời điểm đọc.
- Redo log: ghi thay đổi để recovery sau crash.

**Ưu điểm:** Reader không block writer, writer không block reader → high concurrency.

**Nhược điểm:** Transaction dài giữ version cũ → bloat (nhiều version không được garbage collect) → cần VACUUM thường xuyên.

### Deadlock

**Định nghĩa:** 2 (hoặc nhiều) transaction chờ lock của nhau, không ai có thể proceed.

**Ví dụ:**

```sql
-- Transaction 1
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 1;  -- Lock row 1
UPDATE accounts SET balance = balance + 100 WHERE id = 2;  -- Chờ lock row 2

-- Transaction 2 (chạy đồng thời)
BEGIN;
UPDATE accounts SET balance = balance - 100 WHERE id = 2;  -- Lock row 2
UPDATE accounts SET balance = balance + 100 WHERE id = 1;  -- Chờ lock row 1

-- Deadlock: T1 chờ T2, T2 chờ T1
```

**Detection:**

- **Wait-for graph:** Đồ thị có hướng, node là transaction, edge là "T1 chờ T2".
- **Cycle detection:** Nếu có cycle → deadlock.
- **PostgreSQL:** `deadlock_detector` chạy định kỳ, kill transaction trẻ nhất (youngest).
- **MySQL InnoDB:** `innodb_lock_wait_timeout` (mặc định 50 giây), kill transaction timeout.

**Prevention:**

- **Lock ordering:** Luôn lock theo thứ tự (ví dụ: id tăng dần). Nếu T1 và T2 đều lock row 1 trước row 2, không có deadlock.
- **Timeout:** `SET lock_timeout = '5s'` (PostgreSQL), `innodb_lock_wait_timeout = 10` (MySQL).

**Resolution:**

- Kill 1 transaction (victim selection: youngest, cheapest, hoặc random).
- Application retry với exponential backoff.

### Distributed transactions

#### Two-phase commit (2PC)

**Protocol:**

1. **Phase 1 (Prepare):** Coordinator hỏi các participant: "Bạn có thể commit không?". Participant check, trả lời YES/NO.
2. **Phase 2 (Commit/Rollback):** Nếu tất cả YES → coordinator gửi COMMIT. Nếu có NO → coordinator gửi ROLLBACK.

**Blocking protocol:** Nếu coordinator crash sau Phase 1, participant không biết commit hay rollback → *in-doubt transaction*, phải chờ coordinator recovery.

**Use case:** Monolithic database, XA resources (Java Transaction API).

#### Three-phase commit (3PC)

- Thêm pre-commit phase giữa Phase 1 và Phase 2.
- Non-blocking: có thể recover từ coordinator failure.
- **Rarely used in practice** vì phức tạp và vẫn có vấn đề với network partition.

#### Saga pattern

**Compensating transactions:** Mỗi step có 1 compensation step (undo).

```
T1 → T2 → T3 (failure)
C1 ← C2 ← (compensate T2, T1)
```

**Choreography vs Orchestration:**

- **Choreography:** Mỗi service tự lắng nghe event và thực thi step/compensation. Decentralized.
- **Orchestration:** Có 1 coordinator điều phối toàn bộ saga. Centralized.

**Use case:** Microservices, eventual consistency accepted.

---

## PART 6 – Visual Explanation

### Sơ đồ 1: Transaction lifecycle state machine

```mermaid
stateDiagram-v2
    [*] --> Active: BEGIN
    Active --> PartiallyCommitted: Last statement executed
    Active --> Failed: Error/Constraint violation
    PartiallyCommitted --> Committed: COMMIT (WAL fsync)
    Failed --> Aborted: ROLLBACK
    Aborted --> [*]
    Committed --> [*]
    
    note right of Active: Đang thực thi các statement
    note right of PartiallyCommitted: Chưa ghi disk
    note right of Committed: Dữ liệu vĩnh viễn
    note right of Failed: Không thể tiếp tục
    note right of Aborted: Rollback hoàn tất
```

**Giải thích:**

- Transaction bắt đầu ở state **Active** khi gặp lệnh `BEGIN`.
- Sau khi thực thi statement cuối cùng, chuyển sang **Partially Committed** (chưa ghi disk).
- Nếu `COMMIT` thành công (WAL đã fsync), chuyển sang **Committed** — dữ liệu vĩnh viễn.
- Nếu có lỗi (constraint violation, deadlock), chuyển sang **Failed**, rồi **Aborted** (rollback).

### Sơ đồ 2: ACID properties và implementation mapping

```mermaid
flowchart TB
    subgraph ACID[ACID Properties]
        A[Atomicity]
        C[Consistency]
        I[Isolation]
        D[Durability]
    end
    
    subgraph Implementation[Implementation Mechanisms]
        UL[Undo Log / Rollback Segment]
        CT[Constraints + Triggers + Business Rules]
        LK[Locking / MVCC]
        WAL[WAL + Redo Log + fsync]
    end
    
    A --> UL
    C --> CT
    I --> LK
    D --> WAL
    
    style ACID fill:#e1f5ff
    style Implementation fill:#fff4e1
```

**Giải thích:**

- **Atomicity** được đảm bảo bởi **undo log** — ghi giá trị cũ để rollback.
- **Consistency** được đảm bảo bởi **constraints** (CHECK, UNIQUE, FK) và **triggers**.
- **Isolation** được đảm bảo bởi **locking** (pessimistic) hoặc **MVCC** (optimistic).
- **Durability** được đảm bảo bởi **WAL** (ghi log trước, data file sau) và **fsync**.

### Sơ đồ 3: Isolation levels và anomalies (sequence diagram)

```mermaid
sequenceDiagram
    participant T1 as Transaction 1
    participant DB as Database
    participant T2 as Transaction 2
    
    rect rgb(255, 230, 230)
        note over T1,T2: Dirty Read (Read Uncommitted)
        T1->>DB: BEGIN
        T1->>DB: UPDATE accounts SET balance = 900 WHERE id = 1
        T2->>DB: BEGIN (Read Uncommitted)
        T2->>DB: SELECT balance FROM accounts WHERE id = 1
        DB-->>T2: 900 (chưa commit!)
        T1->>DB: ROLLBACK
        note over T2: T2 đọc dữ liệu "bẩn" — không tồn tại
    end
    
    rect rgb(255, 245, 230)
        note over T1,T2: Non-Repeatable Read (Read Committed)
        T1->>DB: BEGIN
        T1->>DB: SELECT balance FROM accounts WHERE id = 1
        DB-->>T1: 1000
        T2->>DB: BEGIN
        T2->>DB: UPDATE accounts SET balance = 900 WHERE id = 1
        T2->>DB: COMMIT
        T1->>DB: SELECT balance FROM accounts WHERE id = 1
        DB-->>T1: 900 (khác lần đầu!)
        note over T1: Non-repeatable read
    end
    
    rect rgb(230, 255, 230)
        note over T1,T2: Phantom Read (Repeatable Read - MySQL)
        T1->>DB: BEGIN (Repeatable Read)
        T1->>DB: SELECT * FROM accounts WHERE balance > 500
        DB-->>T1: 2 rows
        T2->>DB: BEGIN
        T2->>DB: INSERT INTO accounts (id, balance) VALUES (3, 600)
        T2->>DB: COMMIT
        T1->>DB: SELECT * FROM accounts WHERE balance > 500
        DB-->>T1: 3 rows (thêm 1 row mới!)
        note over T1: Phantom read
    end
```

**Giải thích:**

- **Dirty read:** T2 đọc dữ liệu chưa commit của T1. T1 rollback → T2 đọc dữ liệu "bẩn".
- **Non-repeatable read:** T1 đọc cùng row 2 lần, ra 2 giá trị khác nhau (vì T2 đã UPDATE).
- **Phantom read:** T1 query cùng điều kiện 2 lần, ra số row khác nhau (vì T2 đã INSERT).

### Sơ đồ 4: MVCC version chain

```mermaid
graph LR
    subgraph Row[Row id=1]
        v1[v1: balance=1000<br/>xmin=100, xmax=105]
        v2[v2: balance=900<br/>xmin=105, xmax=NULL]
    end
    
    T100[Transaction 100<br/>CREATE] --> v1
    T105[Transaction 105<br/>UPDATE] --> v2
    v1 -->|xmax=105| v2
    
    subgraph ReadView[Read View at T=103]
        direction TB
        RV[Visible versions:<br/>xmin < 103 AND (xmax = NULL OR xmax > 103)]
    end
    
    v1 -.->|Visible to T=103| RV
    v2 -.->|Not visible to T=103| RV
    
    style Row fill:#e1f5ff
    style ReadView fill:#fff4e1
```

**Giải thích:**

- Mỗi row có *version chain*: `v1 → v2 → v3`.
- `xmin`: transaction ID tạo version này.
- `xmax`: transaction ID xóa version này (NULL = chưa bị xóa).
- **Read view** (snapshot tại thời điểm bắt đầu transaction): thấy các version có `xmin < transaction_id` và (`xmax = NULL` hoặc `xmax > transaction_id`).
- Transaction 103 thấy `v1` (xmin=100 < 103, xmax=105 > 103), không thấy `v2` (xmin=105 > 103).
- **Garbage collection (VACUUM):** Xóa các version không còn transaction nào thấy (xmax < oldest active transaction).

### Sơ đồ 5: Deadlock wait-for graph

```mermaid
graph TD
    T1[Transaction 1<br/>Holds lock on row 1<br/>Waits for lock on row 2]
    T2[Transaction 2<br/>Holds lock on row 2<br/>Waits for lock on row 1]
    
    T1 -->|Waits for| T2
    T2 -->|Waits for| T1
    
    subgraph Cycle[Cycle Detection]
        C[Deadlock detected!<br/>Kill youngest transaction]
    end
    
    T1 -.-> C
    T2 -.-> C
    
    style T1 fill:#ffe1e1
    style T2 fill:#ffe1e1
    style Cycle fill:#fff4e1
```

**Giải thích:**

- T1 giữ lock trên row 1, chờ lock trên row 2.
- T2 giữ lock trên row 2, chờ lock trên row 1.
- **Wait-for graph:** T1 → T2 → T1 (cycle).
- Database detect cycle → deadlock → kill 1 transaction (victim).

### Sơ đồ 6: Two-phase commit protocol

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant P1 as Participant 1
    participant P2 as Participant 2
    
    rect rgb(230, 255, 230)
        note over C,P2: Phase 1: Prepare
        C->>P1: PREPARE
        C->>P2: PREPARE
        P1-->>C: YES (ready to commit)
        P2-->>C: YES (ready to commit)
    end
    
    rect rgb(230, 245, 255)
        note over C,P2: Phase 2: Commit
        C->>P1: COMMIT
        C->>P2: COMMIT
        P1-->>C: ACK
        P2-->>C: ACK
    end
    
    note over C,P2: Nếu P2 trả lời NO → C gửi ROLLBACK đến tất cả
```

**Giải thích:**

- **Phase 1 (Prepare):** Coordinator hỏi các participant: "Bạn có thể commit không?". Participant check (validate constraints, ghi undo/redo log), trả lời YES/NO.
- **Phase 2 (Commit/Rollback):** Nếu tất cả YES → coordinator gửi COMMIT. Nếu có NO → coordinator gửi ROLLBACK.
- **Blocking:** Nếu coordinator crash sau Phase 1, participant không biết commit hay rollback → chờ coordinator recovery.

### Sơ đồ 7: Saga pattern với compensating transactions

```mermaid
sequenceDiagram
    participant OS as Order Service
    participant PS as Payment Service
    participant IS as Inventory Service
    
    rect rgb(230, 255, 230)
        note over OS,IS: Forward flow
        OS->>PS: Create Payment
        PS-->>OS: Payment Created
        OS->>IS: Reserve Inventory
        IS-->>OS: Inventory Reserved
        OS->>OS: Confirm Order
    end
    
    rect rgb(255, 230, 230)
        note over OS,IS: Failure: Payment fails
        OS->>PS: Create Payment
        PS-->>OS: Payment FAILED
        OS->>IS: CANCEL Reservation (compensation)
        IS-->>OS: Reservation Cancelled
        OS->>OS: Order Cancelled
    end
    
    note over OS,IS: Mỗi step có compensation step (undo)
```

**Giải thích:**

- **Forward flow:** Order Service → Payment Service → Inventory Service → Confirm Order.
- **Failure:** Nếu Payment Service fail → Order Service gọi compensation step của Inventory Service (cancel reservation).
- **Compensating transactions:** Mỗi step có 1 undo step. Saga đảm bảo *eventual consistency* — không phải strong consistency như 2PC.

---

## PART 7 – Real-World Engineering

### Tình huống 1: Banking system — chuyển khoản (PostgreSQL + Java)

**Requirements:**

- Không mất tiền, không tạo tiền từ không khí.
- Audit mọi giao dịch.
- Chịu được concurrent transfers.

**Implementation:**

```java
// TransferService.java
public void transfer(String fromUser, String toUser, BigDecimal amount, String idempotencyKey) {
    try (Connection conn = dataSource.getConnection()) {
        conn.setAutoCommit(false);
        conn.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
        
        try {
            // Check idempotency (tránh duplicate transfer)
            String checkSql = "SELECT id FROM transactions WHERE idempotency_key = ?";
            try (PreparedStatement ps = conn.prepareStatement(checkSql)) {
                ps.setString(1, idempotencyKey);
                if (ps.executeQuery().next()) {
                    conn.rollback();
                    throw new DuplicateTransactionException("Transfer already processed");
                }
            }
            
            // Lock row A (FOR UPDATE)
            String debitSql = "SELECT balance FROM accounts WHERE user_id = ? FOR UPDATE";
            BigDecimal balance;
            try (PreparedStatement ps = conn.prepareStatement(debitSql)) {
                ps.setString(1, fromUser);
                ResultSet rs = ps.executeQuery();
                if (!rs.next()) {
                    conn.rollback();
                    throw new AccountNotFoundException("Source account not found");
                }
                balance = rs.getBigDecimal("balance");
            }
            
            // Check balance
            if (balance.compareTo(amount) < 0) {
                conn.rollback();
                throw new InsufficientFundsException("Insufficient funds");
            }
            
            // Debit A
            String updateDebitSql = "UPDATE accounts SET balance = balance - ? WHERE user_id = ?";
            try (PreparedStatement ps = conn.prepareStatement(updateDebitSql)) {
                ps.setBigDecimal(1, amount);
                ps.setString(2, fromUser);
                ps.executeUpdate();
            }
            
            // Credit B
            String updateCreditSql = "UPDATE accounts SET balance = balance + ? WHERE user_id = ?";
            try (PreparedStatement ps = conn.prepareStatement(updateCreditSql)) {
                ps.setBigDecimal(1, amount);
                ps.setString(2, toUser);
                ps.executeUpdate();
            }
            
            // Audit log
            String auditSql = "INSERT INTO transactions (from_user, to_user, amount, idempotency_key, created_at) VALUES (?, ?, ?, ?, NOW())";
            try (PreparedStatement ps = conn.prepareStatement(auditSql)) {
                ps.setString(1, fromUser);
                ps.setString(2, toUser);
                ps.setBigDecimal(3, amount);
                ps.setString(4, idempotencyKey);
                ps.executeUpdate();
            }
            
            conn.commit();
        } catch (SQLException e) {
            conn.rollback();
            if (e.getMessage().contains("deadlock detected")) {
                throw new RetryableException("Deadlock, please retry", e);
            }
            throw e;
        }
    }
}
```

**Isolation level:** Repeatable Read (banking) hoặc Read Committed + row locks (FOR UPDATE).

**Error handling:**

- Insufficient funds: rollback, trả về error rõ ràng.
- Account not found: rollback, trả về error.
- Deadlock: retry với exponential backoff.
- Duplicate idempotency key: rollback, trả về "already processed".

### Tình huống 2: E-commerce — đặt hàng

**Requirements:**

- Không bán quá inventory (overselling).
- Không mất order.
- Handle concurrent orders cho cùng 1 sản phẩm.

**Multi-table transaction:**

```sql
BEGIN;

-- Insert order
INSERT INTO orders (user_id, total_amount, status, created_at)
VALUES (1, 500000, 'pending', NOW())
RETURNING id;

-- Atomic inventory check và update
UPDATE inventory 
SET quantity = quantity - 2 
WHERE product_id = 100 AND quantity >= 2;

-- Check affected rows
-- Nếu 0 rows affected → inventory không đủ → ROLLBACK

-- Insert order items
INSERT INTO order_items (order_id, product_id, quantity, price)
VALUES (1, 100, 2, 250000);

-- Update order status
UPDATE orders SET status = 'confirmed' WHERE id = 1;

COMMIT;
```

**Concurrency:** 2 users mua cùng 1 sản phẩm cuối cùng.

**Solution 1: SELECT ... FOR UPDATE (pessimistic)**

```sql
BEGIN;
SELECT quantity FROM inventory WHERE product_id = 100 FOR UPDATE;
-- Lock row, transaction khác chờ
UPDATE inventory SET quantity = quantity - 1 WHERE product_id = 100 AND quantity >= 1;
COMMIT;
```

**Solution 2: Optimistic locking với version column**

```sql
-- Schema
CREATE TABLE inventory (
    product_id INT PRIMARY KEY,
    quantity INT,
    version INT DEFAULT 0
);

-- Update với version check
UPDATE inventory 
SET quantity = quantity - 1, version = version + 1 
WHERE product_id = 100 AND version = 5 AND quantity >= 1;

-- Nếu 0 rows affected → version conflict → retry
```

**Solution 3: Atomic conditional UPDATE (đơn giản nhất)**

```sql
UPDATE inventory 
SET quantity = quantity - 1 
WHERE product_id = 100 AND quantity >= 1;

-- Check affected rows: 1 = success, 0 = out of stock
```

### Tình huống 3: Booking system — đặt phòng/flight

**Requirements:**

- Không double booking.
- 2 users check availability cùng lúc, cả 2 thấy phòng trống → chỉ 1 người được đặt.

**Race condition:**

```sql
-- User 1 và User 2 cùng chạy:
SELECT * FROM rooms WHERE id = 100 AND status = 'available';
-- Cả 2 đều thấy room available
INSERT INTO bookings (room_id, user_id) VALUES (100, 1);
INSERT INTO bookings (room_id, user_id) VALUES (100, 2);
-- Double booking!
```

**Solution 1: Pessimistic (SELECT ... FOR UPDATE)**

```sql
BEGIN;
SELECT * FROM rooms WHERE id = 100 FOR UPDATE;
-- Lock row, User 2 chờ
UPDATE rooms SET status = 'booked' WHERE id = 100 AND status = 'available';
INSERT INTO bookings (room_id, user_id) VALUES (100, 1);
COMMIT;
```

**Solution 2: Optimistic (version column)**

```sql
-- Schema
CREATE TABLE rooms (
    id INT PRIMARY KEY,
    status VARCHAR(20),
    version INT DEFAULT 0
);

-- Update với version check
UPDATE rooms 
SET status = 'booked', version = version + 1 
WHERE id = 100 AND version = 5 AND status = 'available';

-- Nếu 0 rows affected → conflict → retry hoặc return "room already booked"
```

**Solution 3: Unique constraint (safety net cuối cùng)**

```sql
CREATE TABLE bookings (
    id SERIAL PRIMARY KEY,
    room_id INT,
    user_id INT,
    check_in_date DATE,
    UNIQUE(room_id, check_in_date)  -- Không cho phép 2 booking cùng phòng cùng ngày
);

-- Nếu double booking xảy ra, INSERT sẽ fail với unique constraint violation
```

### Tình huống 4: High-traffic API — rate limiting / inventory counter

**Requirements:**

- Đếm chính xác request count, không vượt quota.
- Concurrent requests đọc cùng counter.

**Problem:**

```sql
-- Race condition: 100 requests cùng đọc count = 99
SELECT count FROM rate_limits WHERE user_id = 1;  -- 99
-- Cả 100 đều thấy 99 < 100 → đều increment
UPDATE rate_limits SET count = count + 1 WHERE user_id = 1;
-- Final count: 199 (vượt quota 100!)
```

**Solution 1: Atomic increment**

```sql
UPDATE rate_limits 
SET count = count + 1 
WHERE user_id = 1 AND count < 100;

-- Check affected rows: 1 = success, 0 = quota exceeded
```

**Solution 2: Distributed lock (Redis)**

```typescript
// Redis INCR (atomic)
const newCount = await redis.incr(`rate_limit:${userId}`);
if (newCount > 100) {
  throw new Error('Quota exceeded');
}
```

**Solution 3: Redis INCR với TTL**

```typescript
// Increment với TTL 1 giờ
const newCount = await redis.incr(`rate_limit:${userId}`);
if (newCount === 1) {
  await redis.expire(`rate_limit:${userId}`, 3600);  // Set TTL chỉ lần đầu
}
if (newCount > 100) {
  throw new Error('Quota exceeded');
}
```

---

## PART 8 – Failure Scenarios

### Lỗi 1: Lost update

**Scenario:**

- 2 transactions đọc cùng data (balance = 1000).
- Cả 2 đều update: T1 trừ 100, T2 trừ 200.
- T1 commit: balance = 900.
- T2 commit: balance = 800 (dựa trên giá trị đọc được 1000, không phải 900).
- **Kết quả:** T1's update bị mất. Final balance = 800 thay vì 700.

**Detection:**

- So sánh expected vs actual value.
- Audit log: kiểm tra tổng tiền trước và sau.

**Solution:**

- **Pessimistic:** `SELECT ... FOR UPDATE` — khóa row, T2 chờ T1 commit.
- **Optimistic:** Version column — T2 check version, nếu version thay đổi → retry.

```sql
-- Optimistic locking
UPDATE accounts 
SET balance = balance - 200, version = version + 1 
WHERE id = 1 AND version = 5;

-- Nếu 0 rows affected → version conflict → retry
```

### Lỗi 2: Deadlock

**Scenario:**

- T1: lock row 1, chờ lock row 2.
- T2: lock row 2, chờ lock row 1.
- Cả 2 chờ nhau vô hạn.

**Detection:**

- Database timeout: `ERROR: deadlock detected` (PostgreSQL SQLSTATE 40P01).
- Log: `Process 123 waits for ShareLock on transaction 456; blocked by process 456.`

**Solution:**

- **Retry logic với exponential backoff:**

```java
int maxRetries = 3;
for (int i = 0; i < maxRetries; i++) {
    try {
        transfer(fromUser, toUser, amount);
        break;  // Success
    } catch (RetryableException e) {
        if (i == maxRetries - 1) throw e;
        Thread.sleep((long) Math.pow(2, i) * 100);  // 100ms, 200ms, 400ms
    }
}
```

- **Lock ordering:** Luôn lock theo id tăng dần.

```java
// Lock row có id nhỏ hơn trước
int firstId = Math.min(fromAccountId, toAccountId);
int secondId = Math.max(fromAccountId, toAccountId);

// Lock firstId, rồi secondId → không có deadlock
```

- **Reduce transaction scope:** Giữ lock trong thời gian ngắn nhất.

### Lỗi 3: Long-running transaction

**Scenario:**

- Transaction giữ lock quá lâu (quên commit, query chậm).
- Các transaction khác block, connection pool cạn.

**Detection:**

- Monitoring lock wait time:

```sql
SELECT * FROM pg_stat_activity WHERE state = 'active' AND wait_event_type = 'Lock';
SELECT * FROM pg_locks WHERE NOT granted;
```

- Slow query log.
- `idle_in_transaction_session_timeout` (PostgreSQL).

**Solution:**

- **Break into smaller transactions:** Tách transaction dài thành nhiều transaction ngắn.
- **Optimize query:** Add index, rewrite query.
- **Set timeouts:**

```sql
SET statement_timeout = '10s';  -- Kill query chạy quá 10s
SET lock_timeout = '5s';        -- Kill wait lock quá 5s
SET idle_in_transaction_session_timeout = '60s';  -- Kill session idle quá 60s
```

### Lỗi 4: Connection pool exhaustion

**Scenario:**

- Quá nhiều concurrent transactions, hết connection.
- Connection leak: không đóng connection sau khi dùng.

**Detection:**

- Connection pool metrics (HikariCP):

```java
HikariPoolMXBean pool = hikariDataSource.getHikariPoolMXBean();
System.out.println("Active connections: " + pool.getActiveConnections());
System.out.println("Idle connections: " + pool.getIdleConnections());
System.out.println("Total connections: " + pool.getTotalConnections());
```

- Timeout errors: `Connection is not available, request timed out after 30000ms.`

**Solution:**

- **Increase pool size với giới hạn:** `maximumPoolSize = 20` (HikariCP default).
- **Optimize transaction duration:** Giữ transaction ngắn, trả connection về pool nhanh.
- **Leak detection:**

```java
HikariConfig config = new HikariConfig();
config.setLeakDetectionThreshold(60000);  // Log warning nếu connection held quá 60s
```

- **Try-with-resources:** Luôn đóng connection.

```java
try (Connection conn = dataSource.getConnection()) {
    // Use connection
}  // Tự động đóng
```

### Lỗi 5: Distributed transaction failure (microservices)

**Scenario:**

- Service A commit (trừ tiền).
- Service B fail (không tạo order).
- **Kết quả:** Khách trừ tiền nhưng không có order.

**Detection:**

- Inconsistent state across services.
- Missing events.

**Solution:**

- **Saga pattern với compensating transactions:**

```typescript
// OrderService.ts
async function createOrder(userId: string, items: Item[]) {
  const sagaId = uuid();
  
  try {
    // Step 1: Reserve inventory
    await inventoryService.reserve(items, sagaId);
    
    // Step 2: Create payment
    const payment = await paymentService.createPayment(userId, items, sagaId);
    
    // Step 3: Confirm order
    const order = await orderRepository.create({ userId, items, paymentId: payment.id });
    
    return order;
  } catch (error) {
    // Compensation: cancel reservation
    await inventoryService.cancelReservation(sagaId);
    throw error;
  }
}
```

- **Outbox pattern:** Ghi event vào outbox table trong cùng transaction, background job publish event.

```sql
BEGIN;
INSERT INTO orders (user_id, total) VALUES (1, 500000);
INSERT INTO outbox (event_type, payload, created_at) 
VALUES ('order.created', '{"orderId": 1}', NOW());
COMMIT;

-- Background job: đọc outbox, publish event, delete row
```

- **Idempotency keys:** Tránh duplicate processing.

```typescript
async function createPayment(idempotencyKey: string, userId: string, amount: number) {
  // Check if already processed
  const existing = await paymentRepository.findByIdempotencyKey(idempotencyKey);
  if (existing) return existing;
  
  // Create payment
  const payment = await paymentRepository.create({ userId, amount, idempotencyKey });
  return payment;
}
```

### Lỗi 6: Crash sau COMMIT nhưng trước khi ghi disk

**Scenario:**

- Power loss ngay sau COMMIT.
- WAL chưa fsync.
- **Kết quả:** Data loss sau recovery.

**Detection:**

- Data loss sau recovery.
- Log: `checkpoint complete, wrote X buffers` nhưng data không còn.

**Solution:**

- **WAL ensure durability:** `synchronous_commit = on` (PostgreSQL default).
- **fsync configuration:**

```conf
# postgresql.conf
synchronous_commit = on  # Wait for fsync before returning COMMIT success
fsync = on               # Enable fsync (never turn off in production!)
```

- **Battery-backed disk cache:** Nếu dùng RAID controller với battery-backed cache, có thể dùng `synchronous_commit = off` (nhưng risky).

---

## PART 9 – Engineering Trade-offs

### Bảng so sánh isolation levels

| Isolation Level | Dirty Read | Non-Repeatable Read | Phantom Read | Performance | Use Case |
|-----------------|------------|---------------------|--------------|-------------|----------|
| **Read Uncommitted** | Yes | Yes | Yes | Highest | Analytics, reporting approximate data |
| **Read Committed** | No | Yes | Yes | High | General purpose (PostgreSQL default) |
| **Repeatable Read** | No | No | Yes (MySQL) / No (PostgreSQL) | Medium | MySQL default, business transactions |
| **Serializable** | No | No | No | Lowest | Critical financial transactions |

**Giải thích:**

- **Read Uncommitted:** Nhanh nhất nhưng không an toàn. Chỉ dùng cho analytics, không dùng cho business logic.
- **Read Committed:** Cân bằng tốt giữa performance và consistency. Phù hợp hầu hết ứng dụng web.
- **Repeatable Read:** An toàn hơn Read Committed, nhưng có thể gặp serialization failure (PostgreSQL) hoặc deadlock (MySQL).
- **Serializable:** An toàn nhất nhưng chậm nhất. Chỉ dùng cho critical transactions (banking, payment).

### Bảng so sánh concurrency control

| Approach | Advantages | Disadvantages | Complexity | Performance | When to use |
|----------|------------|---------------|------------|-------------|-------------|
| **Pessimistic Locking (SELECT FOR UPDATE)** | Simple, predictable, no conflict at commit | Deadlock risk, lower concurrency, held locks | Low | Low contention OK | Short transactions, high conflict rate |
| **Optimistic (MVCC + version check)** | High concurrency, no deadlock, readers never blocked | Write conflict, retry logic, higher code complexity | Medium | High contention | Read-heavy, low write conflict |
| **Serializable (SSI)** | Strongest consistency | Lowest throughput, serialization failures (40001) | High | Very low | Critical financial data |

**Giải thích:**

- **Pessimistic:** Đơn giản, dễ hiểu, nhưng giữ lock lâu → giảm concurrency. Dùng khi conflict rate cao (nhiều transaction cùng update 1 row).
- **Optimistic:** Không giữ lock → high concurrency. Nhưng nếu conflict → phải retry. Dùng khi conflict rate thấp (read-heavy, write ít).
- **Serializable:** Strongest consistency nhưng lowest throughput. Chỉ dùng khi cần guarantee mạnh nhất.

### Bảng so sánh distributed transactions

| Pattern | Advantages | Disadvantages | Complexity | Operational Cost | When to use |
|---------|------------|---------------|------------|------------------|-------------|
| **2PC** | Strong consistency, ACID across resources | Blocking, coordinator SPOF, slow | Medium | High | Monolithic DB, XA resources |
| **3PC** | Non-blocking recovery | Complex, rare real implementation, network partition issues | High | Very high | Theoretical/legacy |
| **Saga** | Scalable, no SPOF, resilient | Eventual consistency, complex compensation, business-level logic | Very High | Medium | Microservices, cross-service workflows |

**Giải thích:**

- **2PC:** Strong consistency nhưng blocking. Coordinator là single point of failure. Dùng cho monolithic database hoặc XA resources (Java JTA).
- **3PC:** Non-blocking nhưng phức tạp, ít dùng trong thực tế.
- **Saga:** Scalable, resilient, nhưng eventual consistency. Compensation logic phức tạp. Dùng cho microservices.

---

## PART 10 – Hands-on Labs

### Lab 1: Banking Transaction System (Production-like)

**Problem:** Xây dựng hệ thống chuyển khoản với ACID compliance.

**Requirements:**

- PostgreSQL database với bảng `accounts`, `transactions`.
- Java 17 (JDBC) hoặc TypeScript (pg) API với endpoint `/transfer`.
- Handle concurrent transfers, prevent overdraft, idempotency.

**Starter code:**

**Schema:**

```sql
CREATE TABLE accounts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(50) UNIQUE NOT NULL,
    balance NUMERIC(15, 2) CHECK (balance >= 0)
);

CREATE TABLE transactions (
    id SERIAL PRIMARY KEY,
    from_user VARCHAR(50) NOT NULL,
    to_user VARCHAR(50) NOT NULL,
    amount NUMERIC(15, 2) NOT NULL,
    idempotency_key VARCHAR(100) UNIQUE NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

INSERT INTO accounts (user_id, balance) VALUES ('A', 10000.00), ('B', 5000.00);
```

**Transaction service skeleton (Java):**

```java
public class TransferService {
    private final DataSource dataSource;
    
    public void transfer(String fromUser, String toUser, BigDecimal amount, String idempotencyKey) throws SQLException {
        try (Connection conn = dataSource.getConnection()) {
            conn.setAutoCommit(false);
            
            try {
                // TODO: Implement transfer logic
                // 1. Check idempotency
                // 2. Lock source account (FOR UPDATE)
                // 3. Check balance
                // 4. Debit source
                // 5. Credit destination
                // 6. Insert audit log
                // 7. Commit
                
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            }
        }
    }
}
```

**Tasks:**

1. Implement transfer logic với explicit transaction (BEGIN/COMMIT/ROLLBACK).
2. Add concurrency control (SELECT ... FOR UPDATE) + retry on deadlock.
3. Handle errors: insufficient funds, account not found, duplicate idempotency key.
4. Viết test cases: normal transfer, concurrent transfers, overdraft attempt.

**Expected behavior:**

- **Normal:** Both balances update correctly.
- **Concurrent:** No lost update, no overdraft, sum of balances invariant.
- **Error:** Full rollback, clear error message.

**Test cases:**

- Transfer 100 từ A (balance 1000) sang B → check balances 900/1100.
- 10 concurrent transfers 100 từ cùng account → final balance chính xác, invariant tổng tiền giữ nguyên.
- Transfer 2000 từ balance 1000 → rollback, balance không đổi.

**Acceptance criteria:**

- All test cases pass.
- No data inconsistency under concurrency (so sánh SUM(balance) trước/sau).
- Response time < 100ms.

**Extension:** Thêm audit log table, implement idempotency key chống retry trùng.

---

### Lab 2: E-commerce Order Processing

**Problem:** Xử lý đơn hàng với inventory management.

**Requirements:**

- Multi-table transaction: `orders`, `order_items`, `inventory`.
- Prevent overselling, handle partial failures.

**Starter code:**

**Schema:**

```sql
CREATE TABLE products (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    price NUMERIC(15, 2) NOT NULL
);

CREATE TABLE inventory (
    product_id INT PRIMARY KEY REFERENCES products(id),
    quantity INT CHECK (quantity >= 0),
    version INT DEFAULT 0
);

CREATE TABLE orders (
    id SERIAL PRIMARY KEY,
    user_id INT NOT NULL,
    total_amount NUMERIC(15, 2) NOT NULL,
    status VARCHAR(20) DEFAULT 'pending',
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE order_items (
    id SERIAL PRIMARY KEY,
    order_id INT REFERENCES orders(id),
    product_id INT REFERENCES products(id),
    quantity INT NOT NULL,
    price NUMERIC(15, 2) NOT NULL
);

INSERT INTO products (name, price) VALUES ('Laptop', 1000.00), ('Phone', 500.00);
INSERT INTO inventory (product_id, quantity) VALUES (1, 10), (2, 20);
```

**Order service skeleton (TypeScript):**

```typescript
import { Pool } from 'pg';

const pool = new Pool({ connectionString: 'postgresql://localhost:5432/ecommerce' });

async function createOrder(userId: number, items: Array<{ productId: number; quantity: number }>) {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    
    // TODO: Implement order creation
    // 1. Calculate total amount
    // 2. Insert order
    // 3. For each item: atomic inventory check và update
    // 4. Insert order items
    // 5. Update order status
    // 6. Commit
    
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
```

**Tasks:**

1. Implement order creation với transaction.
2. Atomic inventory check: `UPDATE inventory SET quantity = quantity - ? WHERE product_id = ? AND quantity >= ?` (check affected rows).
3. Handle concurrent orders cho cùng product (last item).
4. Implement retry logic cho write conflicts (optimistic version check).

**Expected behavior:**

- Order created thành công nếu inventory đủ.
- Reject order nếu inventory không đủ (HTTP 409).
- Không overselling dưới concurrent load.

**Test cases:**

- Create order với sufficient inventory → 201, inventory giảm.
- Create order insufficient inventory → 409, inventory giữ nguyên.
- 5 concurrent orders cho item còn 1 → đúng 1 success, 4 reject, quantity = 0.

**Acceptance criteria:**

- Inventory count luôn >= 0.
- No double selling.
- Clear error messages.

**Extension:** Reservation system (hold inventory 10 phút với TTL, background release job).

---

### Lab 3: Deadlock Detection và Prevention

**Problem:** Simulate, detect và resolve deadlock.

**Requirements:**

- Tạo deadlock scenario cố ý.
- Implement detection + prevention.

**Starter code:**

**Schema:**

```sql
CREATE TABLE accounts_a (
    id SERIAL PRIMARY KEY,
    balance NUMERIC(15, 2)
);

CREATE TABLE accounts_b (
    id SERIAL PRIMARY KEY,
    balance NUMERIC(15, 2)
);

INSERT INTO accounts_a (balance) VALUES (1000), (2000);
INSERT INTO accounts_b (balance) VALUES (1500), (2500);
```

**Deadlock scenario:**

```typescript
// Transaction 1: Lock accounts_a[1], rồi accounts_b[1]
async function transaction1() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE accounts_a SET balance = balance - 100 WHERE id = 1');
    await new Promise(r => setTimeout(r, 100));  // Delay để T2 lock accounts_b
    await client.query('UPDATE accounts_b SET balance = balance + 100 WHERE id = 1');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Transaction 2: Lock accounts_b[1], rồi accounts_a[1]
async function transaction2() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('UPDATE accounts_b SET balance = balance - 100 WHERE id = 1');
    await new Promise(r => setTimeout(r, 100));  // Delay để T1 lock accounts_a
    await client.query('UPDATE accounts_a SET balance = balance + 100 WHERE id = 1');
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Chạy đồng thời → deadlock
Promise.all([transaction1(), transaction2()]).catch(console.error);
```

**Tasks:**

1. Tạo deadlock: T1 lock row 1 then row 2; T2 lock row 2 then row 1.
2. Quan sát deadlock error (PostgreSQL: "deadlock detected", SQLSTATE 40P01).
3. Fix: consistent lock ordering (luôn lock theo id tăng dần).
4. Implement retry logic với exponential backoff.

**Expected behavior:**

- Deadlock detected bởi database, 1 transaction bị kill.
- Sau fix: không còn deadlock, cả 2 transaction thành công.

**Test cases:**

- Chạy 100 concurrent paired transactions, verify 0 deadlock errors sau fix.
- Verify tất cả transactions complete, data consistent.

**Acceptance criteria:**

- No deadlock errors sau fix.
- All transactions complete.
- Retry count < 5 cho mỗi transaction.

**Extension:** Visualization wait-for graph (đọc `pg_locks` / `pg_stat_activity`), đặt `lock_timeout`.

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer cần:

- Hiểu ACID properties và 4 isolation levels.
- Viết transaction code correct: begin/commit/rollback, try-catch, connection close.
- Detect và fix common issues: lost update, deadlock, connection leak.
- Chọn isolation level phù hợp cho từng use case.

### Staff Engineer cần sâu hơn:

- **Design transaction strategy** cho complex business logic nhiều bước.
- **Optimize transaction performance:** minimize lock duration, tách transaction, batch operations.
- **Design for failure:** retry logic, idempotency, compensation, poison message.
- **Mentor team:** code review transaction patterns, best practices, common pitfalls (transaction inside loop, transaction trong HTTP layer quá dài).
- **Trade-off analysis:** consistency vs performance, synchronous vs asynchronous.

### Principal Engineer quan tâm chiến lược:

- **Architecture decisions:** Monolith vs microservices — impact lên transaction model (local transaction vs distributed).
- **Database selection:** PostgreSQL vs MySQL vs CockroachDB/NewSQL vs DynamoDB (tùy consistency requirement).
- **Distributed transaction strategy:** 2PC vs Saga, khi nào chấp nhận eventual consistency.
- **Organizational impact:** Team topology, data ownership theo bounded context, service boundaries quyết định transaction scope.
- **Long-term evolution:** Migration path, backward compatibility, strangler pattern.
- **Cost analysis:** Infrastructure cost (lock contention → throughput), operational complexity, developer productivity.

### Quyết định kiến trúc (framework suy nghĩ, không checklist cứng):

- **Khi nào cần strong consistency** (tài chính, inventory) vs **eventual consistency** (feed, analytics).
- **Khi nào tách service** (đóng transaction boundary theo aggregate domain).
- **Khi nào dùng outbox pattern + event bus** thay vì distributed transaction.

### Ảnh hưởng đa-team:

- **Data ownership:** Team nào sở hữu data nào, không cross-team UPDATE trực tiếp.
- **API contracts:** Synchronous call giữ transaction ngắn, async message cho consistency eventual.
- **Failure handling:** Team nào chịu compensation logic.
- **Monitoring:** Cross-team visibility vào transaction health (lock waits, deadlock rate, p99 latency).

---

## PART 12 – Knowledge Assessment (KHÔNG hiện đáp án)

### 5 câu hiểu biết

1. Giải thích đầy đủ 4 tính chất ACID. Cho ví dụ cụ thể trong hệ thống banking cho mỗi tính chất và chỉ ra cơ chế implementation tương ứng trong PostgreSQL.

2. So sánh Read Committed và Repeatable Read: mỗi loại cho phép anomaly nào? Khi nào nên dùng từng loại? PostgreSQL và MySQL mặc định là gì?

3. MVCC hoạt động như thế nào? Giải thích cách MVCC giải quyết xung đột giữa reader và writer, và tại sao long-running transaction trong MVCC lại gây vấn đề (bloat, vacuum).

4. Deadlock là gì? Trình bày 3 cách phòng tránh/xử lý deadlock với ví dụ code.

5. Two-phase commit (2PC) hoạt động theo 2 phase như thế nào? Vì sao nó là blocking protocol và điều gì xảy ra khi coordinator crash giữa chừng?

### 3 câu phân tích tình huống

1. Hệ thống e-commerce oversells dưới high traffic (bán hết hàng nhưng quantity vẫn còn hoặc bán vượt quantity). Phân tích các nguyên nhân có thể (race condition, thiếu constraint, isolation level thấp), và đề xuất 3 giải pháp kèm trade-offs.

2. Microservices: PaymentService commit thành công trừ tiền, nhưng OrderService fail trước khi tạo order — khách trừ tiền nhưng không có order. Phân tích root cause và đề xuất các pattern (Saga, outbox, idempotency) với so sánh.

3. Một transaction trong production chạy 8 giây, gây lock waits lan sang các transaction khác (pool sắp cạn). Phân tích các nguyên nhân có thể và đề xuất quy trình debug từ observability (pg_stat_activity, pg_locks, slow query log) đến fix.

### 2 câu thiết kế hệ thống

1. Thiết kế hệ thống banking transfer với yêu cầu: 10,000 transfers/giây, không bao giờ mất tiền, audit mọi giao dịch, chịu được 1 node crash. Trình bày: database schema, isolation level và concurrency control, idempotency strategy, failure/retry handling, monitoring metrics.

2. Thiết kế hệ thống booking vé máy bay với yêu cầu: không double-booking seat, 50,000 concurrent users trong flash sale, p99 < 200ms. Trình bày: architecture, transaction/locking strategy, approach khi scale ngang, safety net (constraints), và cách xử lý khi conflict xảy ra.

### 1 bài tổng hợp

**Đề bài:** Bạn được hire để fix hệ thống e-commerce đang có vấn đề:

- **Overselling:** Bán quá inventory.
- **Lost orders:** Order bị mất dưới high load.
- **Slow checkout:** Transaction chạy 10+ giây.
- **Inconsistent data:** Order đã tạo nhưng inventory không trừ.

**Yêu cầu:**

- Phân tích root cause cho từng vấn đề (liên hệ ACID, isolation, locking).
- Đề xuất solution cho từng vấn đề kèm trade-off.
- Thiết kế lại transaction strategy (boundary, isolation level, concurrency control).
- Viết code skeleton cho critical path (checkout).
- Trình bày monitoring và alerting strategy (deadlock rate, lock wait, transaction duration).

---

## PART 13 – Flashcards (Q/A)

**Q1: ACID là gì?**

A: Atomicity, Consistency, Isolation, Durability — 4 tính chất đảm bảo database transaction đáng tin cậy.

---

**Q2: Atomicity nghĩa là gì?**

A: All or nothing — hoặc tất cả operations trong transaction thành công (COMMIT), hoặc tất cả bị undo (ROLLBACK).

---

**Q3: Isolation level nào chặt nhất và mặc định của PostgreSQL/MySQL?**

A: Serializable là chặt nhất; PostgreSQL mặc định Read Committed, MySQL InnoDB mặc định Repeatable Read.

---

**Q4: MVCC là gì?**

A: Multi-Version Concurrency Control — mỗi row có nhiều version, reader không block writer và ngược lại; visibility quyết định bởi snapshot (xmin/xmax, read view).

---

**Q5: Deadlock là gì?**

A: Hai hay nhiều transactions giữ lock của nhau và chờ nhau, không ai tiến được; database detect cycle và kill một victim.

---

**Q6: SELECT ... FOR UPDATE dùng để làm gì?**

A: Kẹp lock exclusive lên các row được select cho đến khi COMMIT/ROLLBACK, dùng để serialize update trên cùng rows.

---

**Q7: Write-ahead log (WAL) đảm bảo tính chất nào?**

A: Durability — ghi log trước, data file sau; sau crash, replay WAL để khôi phục các transaction đã commit.

---

**Q8: Khi nào dùng Saga thay vì 2PC?**

A: Khi microservices phân tán, cần khả năng scale và không chịu được blocking của 2PC; chấp nhận eventual consistency bằng compensating transactions.

---

**Q9: Lost update là gì và cách khắc phục?**

A: Hai transactions đọc cùng row rồi đều ghi, một update bị ghi đè mất; khắc phục bằng FOR UPDATE (pessimistic) hoặc version column (optimistic).

---

**Q10: Phantom read khác non-repeatable read thế nào?**

A: Non-repeatable read: cùng row đọc 2 lần ra giá trị khác (row bị UPDATE); phantom read: query range trả về row mới (INSERT) giữa chừng.

---

## PART 14 – Summary & Completion Criteria

### Core concepts

- **Transaction:** Logical unit of work với ACID.
- **ACID:** Atomicity (undo log), Consistency (constraints/rules), Isolation (locking/MVCC), Durability (WAL).
- **4 isolation levels và anomalies:** Dirty read → non-repeatable read → phantom read.
- **Concurrency control:** Pessimistic locking vs optimistic MVCC.
- **Deadlock:** Detection (wait-for graph), prevention (lock ordering, timeout), resolution (victim kill + retry).
- **Distributed:** 2PC (strong consistency, blocking), Saga (compensating, eventual).

### Key takeaways

- **ACID bảo vệ data integrity** nhưng có performance cost — chọn isolation level theo business requirement, không phải mặc định cao nhất.
- **MVCC cho high concurrency** bằng cách tránh reader-writer blocking, nhưng transaction dài gây bloat.
- **Deadlock là inevitable** với multi-lock — cần lock ordering + retry như chuẩn production.
- **Constraints (CHECK, UNIQUE) là safety net cuối cùng**, luôn đặt dù đã có logic application.
- **Cross-service consistency cần outbox/Saga** thay vì ôm hết vào một transaction lớn.
- **Design cho failure:** Idempotency, retry với backoff, compensation.

### Checklist tự đánh giá

- [ ] Giải thích được ACID với ví dụ implementation cụ thể.
- [ ] Phân biệt được 4 isolation levels và anomalies tương ứng.
- [ ] Viết được transaction code với try-catch-rollback và connection quản lý đúng.
- [ ] Implement được cả pessimistic (FOR UPDATE) và optimistic (version) concurrency control.
- [ ] Phát hiện và xử lý được deadlock (log, ordering, retry).
- [ ] Thiết kế được transaction cho banking, e-commerce, booking.
- [ ] Phân tích được trade-off consistency vs performance theo bảng so sánh.
- [ ] Giải thích được MVCC và 2PC/Saga với trade-offs.
- [ ] Hoàn thành 3 labs đạt acceptance criteria.
- [ ] Trả lời được toàn bộ 11 câu assessment mà không cần đáp án mẫu.

---

**Bài trước:** [Lesson 16 — NoSQL Databases (MongoDB, Cassandra, Redis)](lesson_16.html)

**Bài sau:** [Lesson 18 — Caching Patterns (Redis, Memcached, CDN)](lesson_18.html)

---

*Chúc bạn học tốt! Hãy nhớ: Transaction không phải là tính năng — nó là lời hứa rằng dữ liệu của bạn sẽ không bao giờ nói dối.*
