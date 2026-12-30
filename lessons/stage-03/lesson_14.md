# Lesson 14: Thiết kế Quan hệ & Chuẩn hóa Cơ sở dữ liệu (Relational Database Design & Normalization)

**Stage 3 | Database Engineering | Lesson 14/15**

> *"Chuẩn hóa không phải là mục tiêu — nó là bằng chứng rằng mỗi sự thật chỉ được nói đúng một lần, ở một nơi."*

---

## PART 1 – Learning Objectives

### Tên bài
Thiết kế quan hệ và chuẩn hóa cơ sở dữ liệu (Relational Database Design & Normalization)

### Module
Database Engineering (Stage 3) — Lesson 14/15. Bài 13 đã bàn về **API Versioning Strategies and Migration**; bài 15 sẽ đi sâu **SQL Query Optimization and Indexing**.

### Objectives
Sau bài học này, bạn có thể:
1. Đọc và hiểu **functional dependency (FD)** và xác định khóa của một relation.
2. Áp dụng **1NF → 2NF → 3NF → BCNF** từng bước trên schema thực tế.
3. Nhận diện **update/insert/delete anomaly** và giải thích vì sao chúng nguy hiểm.
4. Kiểm chứng **lossless join** và **dependency preservation** của một phân rã.
5. Biết khi nào **NÊN denormalize** và trade-off đi kèm.
6. Viết DDL + migration (Flyway/TypeORM) cho schema chuẩn hóa.

### Prerequisites
- Bài 13 (API versioning/migration): versioning contract giữa client và server.
- Kiến thức SQL cơ bản: SELECT, JOIN, PRIMARY KEY, FOREIGN KEY.
- Khái niệm Entity-Relationship (ER) cơ bản.

### Estimated time
120–150 phút (đọc 40' + code lab 60' + assessment 30').

### Liên hệ bài trước / bài sau
- **Bài trước (lesson_13):** API versioning đi kèm versioning schema. Migration schema là hợp đồng với client — nhưng nếu schema từ đầu đã có anomaly, migration chỉ "di chuyển" mâu thuẫn từ chỗ này sang chỗ khác.
- **Bài sau (lesson_15):** Chuẩn hóa quyết định cách JOIN và Index. Denormalization là tiền đề cho indexing chiến lược — đọc PART 7 để thấy tại sao.

---

## PART 2 – Problem First

### Vấn đề thực tế

Một sàn e-commerce có một bảng duy nhất `orders_flat` (hơn 100k rows) chứa tất cả thông tin trong MỘT bảng:

```
orders_flat(
  order_id, product_id, customer_id,
  customer_name, customer_email, customer_phone,
  product_name, product_price, product_category,
  qty, discount, order_date, shipping_city, shipping_address
)
```

Mỗi khách hàng có nhiều đơn, mỗi đơn có nhiều sản phẩm — nên mỗi khách xuất hiện ở nhiều dòng với `customer_name`, `customer_email` **trùng lặp**.

### Hệ quả cụ thể

**1. Update anomaly:** Khách hàng #1 đổi email từ `nguyen@gmail.com` sang `nguyen@corp.com`. Bạn chạy:
```sql
UPDATE orders_flat SET customer_email='nguyen@corp.com' WHERE customer_id=1;
```
Nhưng nếu WHERE clause chỉ bắt được 1 trong 3 dòng (ví dụ do bug hoặc data bị dirty), thì 2 dòng còn lại vẫn giữ email cũ → **dữ liệu mâu thuẫn**. Với 100k rows và hàng trăm khách lặp lại, nguy cơ cao hơn nhiều.

**2. Insert anomaly:** Khách hàng mới đăng ký nhưng chưa đặt đơn → không thể INSERT vào `orders_flat` vì PK composite `(order_id, product_id)` yêu cầu phải có order. Bạn phải bịa một đơn "rác" để lưu thông tin khách.

**3. Delete anomaly:** Khách hàng chỉ có đúng 1 đơn hàng. Bạn xóa đơn đó (khách hủy đơn) → toàn bộ thông tin khách (tên, email, SĐT) **biến mất** khỏi database.

**4. Thêm cột mới:** Muốn thêm `coupon_code` cho khuyến mãi → thêm cột, nhưng chỉ vài dòng có giá trị → NULL tràn ngập, và mỗi dòng cùng khách hàng có thể có coupon khác nhau → mâu thuẫn.

### Câu hỏi mở
- Vì sao "một bảng to" lại là design anti-pattern?
- Làm sao đo lường "schema tốt"? (Gợi ý: số anomaly + số FD bị vi phạm + chi phí sửa lỗi dữ liệu.)

### Kết nối với bài 13
Đây chính là bài toán mà API versioning không giải được. Versioning che đậy contract cũ bằng cách tạo version mới, nhưng **chuẩn hóa sửa gốc rễ dữ liệu**. Khi bạn versioning API trên một schema có anomaly, bạn chỉ đang "đóng băng" mâu thuẫn vào từng version.

---

## PART 3 – Runnable Code First

### Code 1 — Demo anomaly (SQL / PostgreSQL)

Cách chạy: `psql -f anomaly_demo.sql` hoặc qua Docker:
```bash
docker run --rm -it -p 5432:5432 -e POSTGRES_PASSWORD=pw postgres:16
psql -h localhost -U postgres -f anomaly_demo.sql
```

```sql
-- anomaly_demo.sql
CREATE TABLE orders_flat (
    order_id      INT NOT NULL,
    product_id    INT NOT NULL,
    customer_id   INT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    product_name  TEXT NOT NULL,
    product_price NUMERIC(10,2) NOT NULL,
    qty           INT NOT NULL,
    PRIMARY KEY (order_id, product_id)
);

INSERT INTO orders_flat VALUES
(101, 1, 1, 'Nguyễn Văn A', 'a@gmail.com',  'iPhone 15',    999.00, 1),
(101, 2, 1, 'Nguyễn Văn A', 'a@gmail.com',  'AirPods Pro',  249.00, 2),
(102, 1, 1, 'Nguyễn Văn A', 'old@gmail.com','iPhone 15',    999.00, 1), -- email đã lỗi thời
(103, 3, 2, 'Trần Thị B',   'b@gmail.com',  'MacBook Air', 1199.00, 1);

-- DEMO UPDATE ANOMALY: đổi email khách 1, nhưng chỉ 1/3 dòng bị cập nhật
UPDATE orders_flat SET customer_email='a_new@gmail.com' WHERE order_id=101 AND product_id=1;

SELECT customer_id, customer_email, COUNT(*) AS so_dong
FROM orders_flat GROUP BY customer_id, customer_email
ORDER BY customer_id;
-- Expected: customer_id=1 có 2 dòng 'a_new@gmail.com' + 1 dòng 'old@gmail.com' → MÂU THUẪN

-- DEMO DELETE ANOMALY: xóa đơn cuối của khách 2 → mất thông tin khách
DELETE FROM orders_flat WHERE customer_id=2;
SELECT * FROM orders_flat WHERE customer_id=2; -- kết quả rỗng → dữ liệu khách mất vĩnh viễn
```

**Kết quả expected (update anomaly):**
```
customer_id |   customer_email    | so_dong
------------+---------------------+--------
          1 | a_new@gmail.com     |      2
          1 | old@gmail.com       |      1   ← MÂU THUẪN
```

**Giải thích từng bước:**
1. Tạo bảng phẳng với PK composite — mỗi dòng là một cặp (order, product).
2. Chèn dữ liệu có chủ ý: khách #1 có 3 dòng, trong đó 1 dòng có email cũ.
3. UPDATE chỉ nhắm 1 order cụ thể → email khách #1 giờ khác nhau giữa các dòng.
4. DELETE khách #2 (đơn cuối) → biến mất hoàn toàn.

---

### Code 2 — Schema chuẩn hóa 3NF (SQL)

```sql
-- normalized_3nf.sql
CREATE TABLE customers (
    customer_id   SERIAL PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    phone         TEXT
);

CREATE TABLE products (
    product_id    SERIAL PRIMARY KEY,
    name          TEXT NOT NULL,
    price         NUMERIC(10,2) NOT NULL CHECK (price >= 0)
);

CREATE TABLE orders (
    order_id      SERIAL PRIMARY KEY,
    customer_id   INT NOT NULL REFERENCES customers(customer_id),
    order_date    DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE order_items (
    order_id      INT NOT NULL REFERENCES orders(order_id),
    product_id    INT NOT NULL REFERENCES products(product_id),
    qty           INT NOT NULL CHECK (qty > 0),
    PRIMARY KEY (order_id, product_id)
);

-- Backfill từ dữ liệu cũ (INSERT..SELECT — chunk nếu bảng lớn)
INSERT INTO customers (name, email)
SELECT DISTINCT customer_name, MIN(customer_email)
FROM orders_flat GROUP BY customer_id, customer_name;

-- Chạy lại cùng query JOIN → kết quả giống hệt nhưng 0 anomaly
SELECT o.order_id, c.name, c.email, p.name AS product, oi.qty, p.price
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
JOIN order_items oi ON oi.order_id = o.order_id
JOIN products p ON p.product_id = oi.product_id
ORDER BY o.order_id;
```

**Kết quả expected:** JOIN trả đúng dữ liệu cũ, nhưng email của khách giờ **chỉ có 1 nguồn** (`customers.email`). Đổi email = UPDATE 1 dòng duy nhất. Khách chưa có đơn vẫn INSERT được vào `customers`.

**Cách kiểm tra:**
```sql
-- Kiểm tra không còn FD vi phạm: mỗi customer_id chỉ có 1 email
SELECT customer_id, COUNT(DISTINCT email) AS distinct_emails
FROM orders_flat GROUP BY customer_id HAVING COUNT(DISTINCT email) > 1;
-- Expected: 0 rows (trước chuẩn hóa có rows; sau chuẩn hóa query này trên JOIN vẫn 0)
```

---

### Code 3 — Java 17 + JPA Entities

```java
// Customer.java
package com.example.shop.entity;

import jakarta.persistence.*;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "customers")
public class Customer {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false, unique = true)
    private String email;

    private String phone;

    @OneToMany(mappedBy = "customer", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<Order> orders = new ArrayList<>();

    // getters / setters
}

// Order.java
package com.example.shop.entity;

import jakarta.persistence.*;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "orders")
public class Order {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "customer_id")
    private Customer customer;

    @Column(nullable = false)
    private LocalDate orderDate = LocalDate.now();

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    private List<OrderItem> items = new ArrayList<>();

    // getters / setters
}

// OrderItem.java
package com.example.shop.entity;

import jakarta.persistence.*;

@Entity
@Table(name = "order_items",
       uniqueConstraints = @UniqueConstraint(columnNames = {"order_id", "product_id"}))
public class OrderItem {
    @EmbeddedId
    private OrderItemId id;

    @ManyToOne(fetch = FetchType.LAZY)
    @MapsId("orderId")
    @JoinColumn(name = "order_id")
    private Order order;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "product_id")
    private Product product;

    @Column(nullable = false)
    private int qty;
}

// OrderItemId.java (composite key)
@Embeddable
public class OrderItemId implements java.io.Serializable {
    private Long orderId;
    private Long productId;
    // equals/hashCode bắt buộc
}
```

**Cách chạy (Spring Boot + H2/PostgreSQL):**
```bash
./mvnw spring-boot:run
```
**Expected:** Spring Boot khởi động, Hibernate auto-create bảng theo entity. Unit test insert 1 Customer + 2 Orders → check DB có đúng 1 dòng customers, 2 dòng orders.

**Giải thích từng bước:**
- `@ManyToOne` map FK `customer_id` trên bảng `orders` — ORM tự enforce tính toàn vẹn.
- `@OneToMany(mappedBy)` bidirectional — traversal không cần JOIN thủ công.
- `@EmbeddedId` cho composite PK của `order_items` — giữ natural constraint "1 product chỉ 1 dòng per order".

---

### Code 4 — TypeScript + TypeORM

```typescript
// entity/Customer.ts
import { Entity, PrimaryGeneratedColumn, Column, OneToMany } from 'typeorm';
import { Order } from './Order';

@Entity('customers')
export class Customer {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: 'text', nullable: false })
  name!: string;

  @Column({ type: 'text', nullable: false, unique: true })
  email!: string;

  @Column({ type: 'text', nullable: true })
  phone?: string;

  @OneToMany(() => Order, (order) => order.customer)
  orders!: Order[];
}

// entity/Order.ts
import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany, CreateDateColumn } from 'typeorm';
import { Customer } from './Customer';
import { OrderItem } from './OrderItem';

@Entity('orders')
export class Order {
  @PrimaryGeneratedColumn()
  id!: number;

  @ManyToOne(() => Customer, (customer) => customer.orders, { nullable: false })
  customer!: Customer;

  @CreateDateColumn({ name: 'order_date' })
  orderDate!: Date;

  @OneToMany(() => OrderItem, (item) => item.order, { cascade: true })
  items!: OrderItem[];
}

// entity/OrderItem.ts
import { Entity, Column, ManyToOne, PrimaryColumn, JoinColumn } from 'typeorm';
import { Order } from './Order';
import { Product } from './Product';

@Entity('order_items')
export class OrderItem {
  @PrimaryColumn({ name: 'order_id' })
  orderId!: number;

  @PrimaryColumn({ name: 'product_id' })
  productId!: number;

  @ManyToOne(() => Order, (order) => order.items, { nullable: false })
  @JoinColumn({ name: 'order_id' })
  order!: Order;

  @ManyToOne(() => Product, { nullable: false })
  @JoinColumn({ name: 'product_id' })
  product!: Product;

  @Column({ type: 'int' })
  qty!: number;
}
```

**Cách chạy:**
```bash
npx typeorm-ts-node-commonjs src/data-source.ts migration:run
# hoặc dev:
npm run typeorm -- migration:run
```

**Expected:** TypeORM tạo đúng 4 bảng với FK constraints. Test script insert Customer → Order → OrderItem, query JOIN trả đúng kết quả.

**Cách kiểm tra chung cho cả Java và TypeScript:**
- `EXPLAIN` query JOIN → xác nhận index usage (nối bài 15).
- JUnit/Test script: insert/update/delete → assert row-count và FD không vi phạm.

---

## PART 4 – First Principles Explanation

### Bản chất: Relational Model (Codd, 1970)

Edgar F. Codd trong bài báo *"A Relational Model of Data for Large Shared Data Banks"* (1970) đề xuất: mỗi **relation** là một tập hợp **tuple**, mọi tuple có format như nhau, không có thứ tự, và mọi giá trị là **nguyên tử (atomic)**. Không có nested record, không có array trong ô, không có "một ô chứa nhiều giá trị".

**Chuẩn hóa = phân rã relation để mỗi functional dependency được "cam kết" đúng ở một nơi duy nhất (single source of truth).** Mục tiêu không phải là "ít cột" hay "nhiều bảng" — mà là **mỗi sự thật chỉ được biểu diễn một lần**, nên anomaly không thể sinh ra.

### Functional Dependency (FD)

`X → Y` nghĩa là: **mọi tuple có cùng giá trị X thì cũng có cùng giá trị Y**. X xác định duy nhất Y.

**Armstrong Axioms** (bộ quy tắc suy luận cơ bản):
1. **Reflexivity:** Nếu Y ⊆ X thì X → Y.
2. **Augmentation:** Nếu X → Y thì XZ → YZ.
3. **Transitivity:** Nếu X → Y và Y → Z thì X → Z.

Từ 3 quy tắc trên suy ra: union (X→Y, X→Z ⇒ X→YZ), decomposition (X→YZ ⇒ X→Y, X→Z), intersection.

**Ví dụ nghiệp vụ:**
- `customer_id → customer_email` (mỗi khách có 1 email duy nhất).
- `order_id → order_date` (mỗi đơn có 1 ngày đặt).
- `product_id → product_price` (giá sản phẩm xác định bởi product).

### Khóa (Keys)

- **Superkey:** tập attribute xác định duy nhất toàn bộ tuple (vd: `{customer_id}`, `{customer_id, email}` đều là superkey nếu customer_id là PK).
- **Candidate key:** superkey **không chứa superkey con** (minimal). Relation có thể có nhiều candidate key.
- **Primary key (PK):** candidate key được chọn để đại diện.
- **Alternate key:** candidate key không được chọn làm PK.

**Cách tìm khóa từ tập FD:** với attribute set R và tập FD F:
1. Bắt đầu với X = tập mọi attribute (hoặc attribute bên trái của FD).
2. Tính **X-closure** (X⁺): lặp lại cho đến khi không thêm attribute mới.
3. X là superkey nếu X⁺ = R. Tìm minimal X → candidate key.

### Lifecycle thiết kế schema

```
Thu thập yêu cầu nghiệp vụ
  → ER modeling (entities, relationships)
  → Phân tích FD từ ràng buộc nghiệp vụ
  → Xác định khóa (candidate key → PK)
  → Phân rã theo NF (1NF → 2NF → 3NF → BCNF nếu cần)
  → Kiểm chứng lossless join & dependency preservation
  → Vật lý hóa: index, partition, denormalize (nối bài 15)
```

### Data flow & memory implications

Mỗi normal form loại một loại "phụ thuộc thừa":
- **2NF** loại partial dependency → giảm redundancy khi composite key.
- **3NF** loại transitive dependency → mỗi fact ở đúng bảng.
- **4NF** loại multivalued dependency → tách "and" độc lập.

**Ảnh hưởng performance:**
- JOIN tăng (nhiều bảng) → chi phí đọc tăng nếu không có index.
- Redundancy giảm → cache hit rate tăng (dữ liệu gọn, ít page dirty).
- WAL (Write-Ahead Log) nhỏ hơn khi update 1 dòng thay vì N dòng.
- Ghi (write) nhất quán hơn: UPDATE 1 dòng thay vì UPDATE N dòng (tránh partial update).

### Giả định (assumptions)
1. Dữ liệu **quan hệ** (không phải document store).
2. **OLTP** mặc định: đọc nhiều hơn ghi, ghi cần nhất quán cao.
3. Tính toàn vẹn được **DB enforce** qua constraint (PK, FK, UNIQUE, CHECK), không chỉ application layer.

---

## PART 5 – Deep Technical Exploration

### 1NF — Giá trị nguyên tử

**Yêu cầu:** Mọi ô chứa một giá trị nguyên tử duy nhất. Không array, không string phân tách bằng dấu phẩy, không "multi-valued column".

**Vi phạm:** `customers(hobbies)` với giá trị `"đọc, bơi, code"` → vi phạm 1NF.
**Fix:** Tách bảng `customer_hobbies(customer_id, hobby)`.

**Trong thực tế:** JSONB/ARRAY trong PostgreSQL là "thoát hiểm có kiểm soát" — dùng được nhưng phải hiểu rằng bạn đang ra khỏi strict relational model.

### 2NF — Loại bỏ partial dependency

**Định nghĩa:** 1NF + **không có partial dependency**: non-key attribute không được phụ thuộc vào MỘT PHẦN của composite key.

**Demo:**
```
order_product(order_id, product_id, product_name, qty)
PK = (order_id, product_id)
FD: product_name → phụ thuộc product_id (một phần key)
    → VI PHẠM 2NF (partial dependency)
```

**Fix:** Tách `products(product_id, product_name)` + `order_items(order_id, product_id, qty)`.

### 3NF — Loại bỏ transitive dependency

**Định nghĩa:** 2NF + **không có transitive dependency**: non-key attribute không được phụ thuộc vào non-key attribute khác.

**Demo:**
```
customers(customer_id, city_id, city_name, tax_rate)
FD: customer_id → city_id (OK)
    city_id → city_name, city_name → tax_rate (transitive: customer_id → city_name qua city_id)
    → VI PHẠM 3NF
```

**Fix:** Tách `cities(city_id, city_name, tax_rate)` + `customers(customer_id, city_id)`.

### BCNF — Boyce-Codd Normal Form

**Định nghĩa:** 3NF + **mọi determinant phải là siêu khóa**. Stricter hơn 3NF.

**Case kinh điển:**
```
enrollment(student, course, instructor)
FD: {student, course} → grade (mỗi cặp SV-môn có 1 điểm)
    instructor → course   (mỗi giảng viên dạy đúng 1 môn)
```
- `{student, course}` là superkey → OK.
- `instructor` là determinant nhưng **KHÔNG phải superkey** (instructor không xác định student) → **VI PHẠM BCNF**.
- Relation này vẫn đạt 3NF vì `instructor` là... wait, `instructor` là non-prime attribute và `course` là prime (thành phần key) — theo định nghĩa 3NF, non-prime không được phụ thuộc vào non-prime khác, nhưng `instructor → course` là non-prime → prime, nên 3NF vẫn đạt. BCNF chặt hơn: đòi hỏi instructor phải là superkey.

**Phân rã BCNF:**
```
teaching(instructor, course)        -- instructor là PK
enrollment(student, instructor, grade)  -- (student, instructor) là PK
```

**Trade-off:** Phân rã BCNF có thể **mất dependency preservation** — FD `{student, course} → grade` không thể enforce được từ constraint của 2 relation con vì `course` không còn trong `enrollment`. Xem PART 9.

### 4NF & 5NF (vắn tắt)

- **4NF:** Loại bỏ **multivalued dependency (MVD)**. Vd: `student(student_id, hobby, language)` với hobby và language độc lập → tách `student_hobbies` + `student_languages`.
- **5NF:** Loại bỏ **join dependency (JD)** — phân rã chỉ an toàn nếu join lại đúng. Vd: schema nhiều quan hệ 3-way độc lập.

### Algorithms

**X-closure (tìm khóa):**
```python
def closure(X, FDs):
    result = set(X)
    changed = True
    while changed:
        changed = False
        for lhs, rhs in FDs:
            if lhs.issubset(result) and not rhs.issubset(result):
                result |= rhs
                changed = True
    return result
```

**Synthesis algorithm (Bernstein) cho 3NF:**
1. Gom FD theo LHS (disjoint LHS).
2. Tạo relation cho từng nhóm FD (attribute = LHS ∪ RHS).
3. Gom các relation có PK trùng (merge nếu cùng closure).
4. Đảm bảo mỗi candidate key xuất hiện ở ít nhất 1 relation (lossless).

### Concurrency

- **Phân rã giúp khóa nhỏ hơn:** UPDATE trên bảng `customers` không đụng `orders` → giảm lock contention.
- **Nhưng JOIN nhiều table** dưới READ COMMITTED cần cân nhắc snapshot consistency — mỗi table có thể đọc version khác nhau.
- **Deadlock:** circular FK (A→B, B→A) gây deadlock khi insert cả 2 trong 1 transaction → cần DEFERRABLE constraints.

### Failure handling

- **Vi phạm FK** → rollback toàn bộ transaction (atomicity).
- **Migration bảng lớn:**
  - PostgreSQL: `CREATE INDEX CONCURRENTLY`, `ALTER TABLE ... ADD CONSTRAINT ... NOT VALID` rồi `VALIDATE` (online).
  - MySQL: `ALGORITHM=INPLACE` cho nhiều DDL.
  - Chunking backfill: `INSERT ... SELECT ... LIMIT` trong loop (nối Lab 3).

### Scalability

- **3NF tối ưu OLTP:** write ít, nhất quán cao, anomaly = 0.
- **Read-heavy:** denormalize có kiểm soát (read model, materialized view) — xem PART 7.
- **OLAP/data warehouse:** star schema (đã denormalize theo chiều dimensions) — deliberate trade-off.

---

## PART 6 – Visual Explanation

### Mermaid 1 — Normal Form Ladder

```mermaid
flowchart TD
    UN[Unnormalized Form<br/>một bảng to, multi-valued, redundant]
    NF1[1NF — Atomic<br/>giá trị nguyên tử, tách multi-valued column]
    NF2[2NF — no Partial Dependency<br/>non-key không phụ thuộc 1 phần composite key]
    NF3[3NF — no Transitive Dependency<br/>non-key không phụ thuộc non-key khác]
    BCNF[BCNF — every determinant = superkey<br/>stricter hơn 3NF]
    NF4[4NF — no MVD<br/>tách multi-valued independent facts]
    NF5[5NF — no JD<br/>join dependency an toàn]

    UN --> NF1 --> NF2 --> NF3 --> BCNF --> NF4 --> NF5

    style UN fill:#ff6b6b,color:#fff
    style NF1 fill:#ffa502,color:#fff
    style NF2 fill:#f1c40f,color:#333
    style NF3 fill:#2ecc71,color:#fff
    style BCNF fill:#3498db,color:#fff
    style NF4 fill:#9b59b6,color:#fff
    style NF5 fill:#34495e,color:#fff
```

**Giải thích:** Mỗi bậc thêm một ràng buộc. 1NF → 2NF loại bỏ partial dependency. 2NF → 3NF loại bỏ transitive dependency. 3NF → BCNF đòi hỏi mọi determinant là superkey. 4NF và 5NF xử lý các loại phụ thuộc hiếm gặp hơn trong schema phức tạp. Thực tế production thường dừng ở 3NF hoặc BCNF.

### Mermaid 2 — Trước / Sau chuẩn hóa

```mermaid
erDiagram
    orders_flat {
        int order_id PK
        int product_id PK
        int customer_id
        string customer_name
        string customer_email
        string product_name
        decimal product_price
        int qty
    }

    customers {
        int customer_id PK
        string name
        string email UK
        string phone
    }
    orders {
        int order_id PK
        int customer_id FK
        date order_date
    }
    products {
        int product_id PK
        string name
        decimal price
    }
    order_items {
        int order_id PK_FK
        int product_id PK_FK
        int qty
    }

    orders ||--o{ order_items : "contains"
    customers ||--o{ orders : "places"
    products ||--o{ order_items : "appears_in"
```

**Giải thích:** (a) `orders_flat` là 1 hộp to với mũi tên phụ thuộc lộn xộn — customer_email xuất hiện ở nhiều dòng. (b) Sau chuẩn hóa: mỗi entity có PK riêng, FK rõ ràng, mỗi fact chỉ 1 nguồn. Update email = UPDATE 1 dòng trong `customers`.

### Mermaid 3 — FD Graph cho enrollment

```mermaid
graph LR
    S[student_id] --> G[grade]
    C[course_id] --> G
    S --> C
    I[instructor_id] --> C

    style I fill:#e74c3c,color:#fff
    style C fill:#e74c3c,color:#fff
```

**Giải thích:** FD `instructor_id → course_id` (màu đỏ) là determinant không phải superkey → vi phạm BCNF. `instructor_id` xác định `course_id` nhưng không xác định `student_id` hay `grade`.

### Mermaid 4 — Lossless Join Check

```mermaid
flowchart TD
    R["R(A,B,C) với FD: B→C"] --> R1["R1(A,B)"]
    R --> R2["R2(B,C)"]
    R1 --> I["R1 ∩ R2 = {B}"]
    R2 --> I
    I --> Q{"B → R1? (B là khóa của R1?)"}
    Q -->|"Có"| OK["Lossless Join ✓<br/>R1 ⋈ R2 = R"]
    Q -->|"Không"| BAD["Mất dữ liệu ✗<br/>phân rã sai"]

    style OK fill:#2ecc71,color:#fff
    style BAD fill:#e74c3c,color:#fff
```

**Giải thích:** Phân rã R → R1, R2 là **lossless** khi R1∩R2 → R1 hoặc R1∩R2 → R2 (intersection là siêu khóa của 1 trong 2). Ở ví dụ trên B là khóa của cả R1 lẫn R2 → lossless. Counter-example: R(A,B,C) với FD A→B, A→C, phân rã R1(A,B), R2(A,C): R1∩R2={A}, A→R1 và A→R2 → lossless. Nhưng nếu phân rã R1(B,C), R2(A,C): R1∩R2={C}, C không xác định B → có thể mất tuple.

### Mermaid 5 — Denormalization Decision Flow

```mermaid
flowchart TD
    START{Bắt đầu} --> OLTP{OLTP / write-heavy?}
    OLTP -->|"Có"| N3NF["3NF default<br/>nhất quán, 0 anomaly"]
    OLTP -->|"Không — read-heavy"| MEASURE["Đo bằng EXPLAIN<br/>JOIN có seq scan? p95?"]
    MEASURE -->|"Không bottleneck"| KEEP["Giữ 3NF + index"]
    MEASURE -->|"Có bottleneck"| TRY["Thử lần lượt:<br/>1. Composite index<br/>2. Materialized view<br/>3. Cache (Redis)"]
    TRY --> STILL{"Vẫn chậm?"}
    STILL -->|"Có"| DENORM["Denormalize read model<br/>đồng bộ async, single-writer"]
    STILL -->|"Không"| KEEP

    style N3NF fill:#2ecc71,color:#fff
    style DENORM fill:#e67e22,color:#fff
```

**Giải thích:** Không nhảy thẳng tới denormalize. Thứ tự ưu tiên: (1) đo trước, (2) index, (3) materialized view/cache, (4) mới denormalize. Denormalize không có measurement = technical debt.

---

## PART 7 – Real-World Engineering

### Tình huống chính — Payment / Ledger Service

**Bối cảnh:** Hệ thống thanh toán có bảng phẳng `payment_records`:
```
payment_records(
  transaction_id, amount, currency,
  customer_name, customer_account, customer_email,
  branch_code, branch_name, branch_city,
  created_at
)
```

**Vấn đề:** Khi khách đổi tên hoặc số tài khoản, team phải UPDATE mọi dòng lịch sử → **sai lệch ledger**. Với tiền, đây là lỗi nghiêm trọng: transaction history phải **immutable**.

**Giải pháp 3NF:**
```sql
-- V14__normalize_payment_records.sql (Flyway)
CREATE TABLE branches (
    branch_code TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    city        TEXT NOT NULL
);

CREATE TABLE customers (
    customer_id   BIGSERIAL PRIMARY KEY,
    full_name     TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    account_no    TEXT NOT NULL UNIQUE
);

CREATE TABLE transactions (
    transaction_id BIGSERIAL PRIMARY KEY,
    customer_id    BIGINT NOT NULL REFERENCES customers(customer_id),
    branch_code    TEXT NOT NULL REFERENCES branches(branch_code),
    amount         NUMERIC(18,2) NOT NULL,
    currency       CHAR(3) NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
    -- transaction là append-only: không UPDATE, không DELETE
);

-- Backfill
INSERT INTO branches (branch_code, name, city)
SELECT DISTINCT branch_code, MIN(branch_name), MIN(branch_city)
FROM payment_records GROUP BY branch_code;

INSERT INTO customers (full_name, email, account_no)
SELECT DISTINCT customer_name, MIN(customer_email), MIN(customer_account)
FROM payment_records GROUP BY customer_account;

INSERT INTO transactions (transaction_id, customer_id, branch_code, amount, currency, created_at)
SELECT pr.transaction_id, c.customer_id, pr.branch_code, pr.amount, pr.currency, pr.created_at
FROM payment_records pr
JOIN customers c ON c.account_no = pr.customer_account
JOIN branches b ON b.branch_code = pr.branch_code;
```

**Kết quả:**
- Sửa thông tin customer → chỉ UPDATE `customers` (1 dòng).
- Historical transactions **immutable** — audit trail sạch.
- FD `customer_account → customer_name` được enforce ở `customers` (UNIQUE account_no).
- Event sourcing nhẹ: transactions = log bất biến, customers = current state.

### Tình huống phụ — E-commerce read-heavy

**Vấn đề:** Sau chuẩn hóa 3NF, trang product list phải JOIN 4 bảng (`products`, `categories`, `inventory`, `promotions`) → slow.

**Giải pháp theo thứ tự ưu tiên:**
1. **Composite index** (bài 15): `CREATE INDEX ON products(category_id, price)`.
2. **Materialized view:**
   ```sql
   CREATE MATERIALIZED VIEW product_search AS
   SELECT p.id, p.name, p.price, c.name AS category, i.stock
   FROM products p
   JOIN categories c ON c.id = p.category_id
   LEFT JOIN inventory i ON i.product_id = p.id;
   CREATE UNIQUE INDEX ON product_search(id);
   REFRESH MATERIALIZED VIEW CONCURRENTLY product_search;
   ```
3. **Read model denormalized (CQRS đơn giản):** bảng `product_search` chỉ-đọc, đồng bộ async bằng CDC (Debezium) hoặc outbox pattern.

**Code snippet migration đầy đủ (Flyway-style):**
```sql
-- V14__normalize_orders.sql
-- Step 1: create new tables (empty)
-- Step 2: backfill with chunking
DO $$
DECLARE
    batch INT := 0;
BEGIN
    LOOP
        INSERT INTO customers (customer_id, name, email)
        SELECT DISTINCT ON (customer_id) customer_id, customer_name, customer_email
        FROM orders_flat
        WHERE customer_id > batch * 10000 AND customer_id <= (batch + 1) * 10000
        ON CONFLICT (customer_id) DO NOTHING;

        EXIT WHEN NOT FOUND;
        batch := batch + 1;
        COMMIT;  -- hoặc PERFORM pg_sleep(0.1) nếu cần nhường lock
    END LOOP;
END $$;

-- Step 3: row-count assertion
DO $$
DECLARE
    old_count BIGINT;
    new_count BIGINT;
BEGIN
    SELECT COUNT(*) INTO old_count FROM orders_flat;
    SELECT COUNT(DISTINCT customer_id) INTO new_count FROM customers;
    IF new_count = 0 THEN
        RAISE EXCEPTION 'Backfill failed: 0 customers';
    END IF;
    RAISE NOTICE 'Backfill OK: % distinct customers from % flat rows', new_count, old_count;
END $$;
```

---

## PART 8 – Failure Scenarios

### 1. Partial dependency còn sót lại
**Triệu chứng:** `product_name` khác nhau cho cùng `product_id` ở hàng trăm `order_items`.
**Phát hiện:**
```sql
SELECT product_id, COUNT(DISTINCT product_name) AS variants
FROM order_items GROUP BY product_id HAVING COUNT(DISTINCT product_name) > 1;
```
**Xử lý:** Tách bảng `products`, thêm UNIQUE constraint. Backfill bằng `INSERT ... SELECT DISTINCT`.

### 2. Transitive dependency ẩn
**Triệu chứng:** `order.customer_city` thay vì FK → city sai lệch giữa các đơn cùng khách.
**Phát hiện:** FD test — `customer_id → city` vs `city → tax_rate`. Nếu `city → tax_rate` đúng mà tax_rate nằm cùng bảng customers → transitive.
**Xử lý:** 3NF — tách `cities(city_id, city_name, tax_rate)`.

### 3. Composite key "lười biếng" (UUID đơn ở mọi bảng)
**Triệu chứng:** Bảng junction `order_items` dùng surrogate `id` thay vì composite `(order_id, product_id)` → mất natural constraint "1 product 1 dòng per order", cho phép duplicate logical rows.
**Phát hiện:**
```sql
SELECT order_id, product_id, COUNT(*) FROM order_items
GROUP BY order_id, product_id HAVING COUNT(*) > 1;
```
**Xử lý:** Composite PK hoặc UNIQUE constraint trên `(order_id, product_id)`.

### 4. Over-normalization gây JOIN风暴
**Triệu chứng:** 8 bảng JOIN cho 1 trang, p95 3s+.
**Phát hiện:** `EXPLAIN ANALYZE` → seq scan nhiều lần, nested loop.
**Xử lý:** (1) index (bài 15), (2) materialized view, (3) denormalize có kiểm soát (PART 7).

### 5. Denormalization không có nguồn đồng bộ
**Triệu chứng:** Data divergence giữa read/write model — giá hiển thị khác giá DB.
**Phát hiện:** Checksum/row-count mismatch giữa tables.
**Xử lý:** Single-writer + async rebuild, versioned snapshot, reconciliation job định kỳ.

### 6. Migration mất dữ liệu khi drop column
**Triệu chứng:** 3NF split làm sai INSERT..SELECT → drop column còn data.
**Phát hiện:** Row-count assertion trước/sau migration.
**Xử lý:** Dual-write window, verify script, rollback plan (nối Lab 3).

### 7. Circular FK giữa 2 bảng
**Triệu chứng:** Insert deadlock hoặc deferred constraint violation.
**Phát hiện:** `pg_locks`, deadlock log.
**Xử lý:** `DEFERRABLE INITIALLY DEFERRED` constraints, insert order đúng (insert cả 2 với FK nullable trước, rồi UPDATE).

### 8. Security — FD leak qua error message
**Triệu chứng:** Error message hoặc timing attack cho phép attacker infer schema (vd: UNIQUE violation tiết lộ email đã tồn tại).
**Phát hiện:** Security review, error message audit.
**Xử lý:** Generic error messages, rate limiting, không lộ chi tiết constraint violation cho client.

---

## PART 9 – Engineering Trade-offs

### Bảng 1 — So sánh mức chuẩn hóa

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **Unnormalized (1 table)** | Đọc nhanh 1 query, dễ hiểu, ít JOIN | Update/insert/delete anomaly, dữ liệu trùng lặp, phình to, sửa lỗi dữ liệu tốn kém | Thấp | Đọc nhanh, write chậm (update N dòng) | Cost sửa lỗi dữ liệu cao | Log/event append-only ngắn hạn, staging table |
| **3NF/BCNF (chuẩn hóa đầy đủ)** | 0 anomaly, một nguồn sự thật, migration an toàn, audit trail sạch | Nhiều JOIN, query dài hơn, cần index | Trung bình | OLTP tối ưu (write nhiều, nhất quán) | Migration schema phức tạp hơn | Hệ thống transaction: payment, e-commerce core, banking |
| **Star/Snowflake (data warehouse)** | JOIN ít, analytic query nhanh, BI-friendly | Trùng dữ liệu theo chiều dimensions, phải ETL | Trung bình | OLAP đọc nhanh | ETL pipeline cost | Reporting, dashboard, data warehouse |
| **Denormalized read model** | 1 query không JOIN, cache-friendly, p95 thấp | Data drift, sync logic phức tạp, cần rebuild | Trung bình–cao | Đọc cực nhanh, write phải sync | Operational cost sync + rebuild + monitoring | Read-heavy API, feed, search index, CQRS |

### Bảng 2 — 3NF vs BCNF

| Tiêu chí | 3NF | BCNF |
|---|---|---|
| **Yêu cầu** | Non-key không phụ thuộc non-key khác | Mọi determinant là siêu khóa |
| **Strength** | Đủ loại bỏ anomaly thực tế phổ biến | Stricter, loại bỏ mọi anomaly theoretical |
| **Dependency preservation** | Luôn đạt (synthesis algorithm) | **Có thể mất** — FD gốc không enforce được từ constraint con |
| **Trade-off** | Có thể còn anomaly hiếm (non-prime determinant) | Cần trigger/procedure/app layer để bù FD còn thiếu |
| **Khi nào dùng** | Default cho OLTP绝大多数 case | Khi FD hiếm gặp, anomaly theoretical cần loại bỏ triệt để, chấp nhận complexity |

**Dependency preservation — chi tiết:** Phân rã BCNF của `enrollment`:
- `teaching(instructor, course)` — enforce `instructor → course` bằng PK.
- `enrollment(student, instructor, grade)` — **không enforce được** `{student, course} → grade` vì `course` không còn trong relation này.
- **Bù bằng:** Application layer check, trigger, hoặc chấp nhận 3NF thay vì BCNF cho case này.

---

## PART 10 – Hands-on Labs

### Lab 1 — "Cứu dữ liệu sàn thương mại điện tử" (cơ bản, SQL thuần)

**Problem statement:**
Bảng `shop_flat` có anomalies (giống PART 3). Bạn cần phân tích FD, phân rã 1NF→3NF, backfill, verify.

**Starter code (`shop_flat.sql`):**
```sql
CREATE TABLE shop_flat (
    order_id INT, product_id INT, customer_id INT,
    customer_name TEXT, customer_email TEXT,
    product_name TEXT, product_price NUMERIC(10,2), qty INT,
    PRIMARY KEY (order_id, product_id)
);
-- 20 dòng sample có chủ ý sai lệch (email khác nhau cho cùng customer_id,
-- product_name khác nhau cho cùng product_id, ...)
```

**Requirements:**
1. Liệt kê FD từ mô tả nghiệp vụ.
2. Xác định khóa (candidate key → PK).
3. Phân rã 1NF → 2NF → 3NF.
4. Viết DDL mới + script backfill.
5. Verify bằng SQL assertion:
   ```sql
   -- Lossless check: kết quả JOIN = kết quả cũ (dùng EXCEPT)
   (SELECT ... FROM shop_flat) EXCEPT (SELECT ... FROM new JOIN)  -- phải rỗng
   (SELECT ... FROM new JOIN) EXCEPT (SELECT ... FROM shop_flat)  -- phải rỗng
   ```
6. Demo anomaly đã biến mất.

**Test cases:**
- `SELECT ... FROM customers c LEFT JOIN orders o` trả đủ khách 0 đơn (không mất data).
- Email duy nhất theo customer_id.

**Acceptance criteria:**
- 0 anomaly demo (update/insert/delete không còn).
- JOIN trả đúng kết quả cũ (EXCEPT = ∅ cả 2 chiều).
- Có FK constraint.

**Extension:** Thêm discount theo tier → 3NF hay cần bảng riêng? (Trả lời: `discount_tiers(tier, discount_pct)` + FK từ orders — vẫn 3NF nếu tier xác định discount_pct.)

---

### Lab 2 — BCNF decomposition (trung cấp, có lý thuyết)

**Problem statement:**
```
enrollment(student_id, course_id, instructor_id, grade)
FD: {student_id, course_id} → grade
    instructor_id → course_id
```

**Tasks:**
1. Chứng minh không đạt BCNF (instructor_id là determinant nhưng không phải superkey).
2. Phân rã thành 2 relation:
   ```sql
   CREATE TABLE teaching (
       instructor_id INT PRIMARY KEY,
       course_id     INT NOT NULL
   );
   CREATE TABLE enrollment (
       student_id    INT NOT NULL,
       instructor_id INT NOT NULL REFERENCES teaching(instructor_id),
       grade         TEXT NOT NULL,
       PRIMARY KEY (student_id, instructor_id)
   );
   ```
3. Kiểm chứng lossless join:
   ```sql
   -- R1 ∩ R2 = {instructor_id}
   -- instructor_id → teaching (instructor_id là PK của teaching) → LOSSLESS ✓
   ```
4. **Dependency preservation THIẾU:** FD `{student_id, course_id} → grade` không enforce được vì `course_id` không còn trong `enrollment`.
5. Thảo luận cách bù: application layer check, trigger, hoặc chấp nhận 3NF.

**Test cases:**
- Query gốc reassemble qua JOIN bằng EXCEPT = ∅ cả 2 chiều.

**Acceptance criteria:**
- Đúng phân rã BCNF.
- Giải thích được trade-off dependency preservation.

**Extension:** Viết trigger/UNIQUE enforce FD còn sót:
```sql
CREATE TRIGGER check_enrollment_fd
BEFORE INSERT OR UPDATE ON enrollment
FOR EACH ROW
EXECUTE FUNCTION enforce_fd();
```

---

### Lab 3 — Gần production: Schema migration 3NF cho Payment Service (Java 17 + Flyway + JPA)

**Problem statement:**
Payment service có `payment_records` denormalized 5MB/ngày; khách đổi thông tin → sai lệch. Team cần migrate không downtime.

**Requirements:**
1. Viết Flyway migration:
   - `V1`: create new tables (customers, branches, transactions).
   - `V2`: backfill data (chunk + row-count check).
   - `V3`: dual-read (application đọc từ cả 2, so sánh).
   - `V4`: cutover (chỉ đọc từ new) + drop old (sau grace period).
2. JPA entities map quan hệ (`@ManyToOne`, `@OneToMany`).
3. JUnit test verify data integrity sau migration.
4. Document rollback plan.

**Starter code:** Java 17 project skeleton (entities, repository, Flyway dir), script tạo 100k rows.

**Tasks:**
1. Viết 4 migration files.
2. Backfill script có chunk + row-count check.
3. JPA mapping `@ManyToOne`/`@OneToMany`.
4. Integration test so sánh kết quả trước/sau.
5. Document rollback.

**Expected behavior:**
- Migration chạy trên DB 100k rows < 5 phút.
- 0 downtime (dual-write window).
- Test xanh.

**Test cases:**
- Customer đổi email → chỉ 1 bản ghi được sửa, transactions cũ immutable.
- FK violation bị chặn (insert transaction với customer_id không tồn tại).

**Acceptance criteria:**
- Tất cả assertion pass.
- Có runbook rollback.
- EXPLAIN query chính không seq scan lớn (liên hệ bài 15).

**Extension:** Thêm read-model table đồng bộ bằng CDC (Debezium) — gợi ý mở sang bài sau.

---

## PART 11 – Staff Engineer Perspective

### Senior cần gì?
- Thực thi đúng quy trình phân rã: **FD → khóa → NF → verify**.
- Viết migration có test và rollback.
- Biết đọc EXPLAIN để quyết định có cần denormalize.

### Staff cần sâu hơn gì?
- Nhìn xuyên multiple services — chuẩn hóa boundary theo **bounded context** (mỗi service owns schema của nó).
- Quyết định khi nào 3NF giữa services vs shared read model.
- Thiết kế migration multi-service an toàn (gộp bài 13 + 14).
- Đánh giá chi phí organizational: ai sở hữu schema contract, cách review DDL trong CI.

### Principal quan tâm chiến lược gì?
- **Data platform:** Chuẩn hóa là nền cho data governance / lineage / BI.
- Investment quyết định: build internal schema-design review process, standardized migration tooling, metric đo anomaly rate / data-quality SLO.
- **Trade-off tổ chức:** Velocity của team nhanh (denormalize trước) vs consistency của data platform (chuẩn hóa từ đầu).

### Ví dụ quyết định kiến trúc có tranh luận

**Tình huống 1:** Team payment muốn denormalize `payment_records` cho dashboard nhanh, team data platform muốn 3NF cho audit.
- **Quyết định:** 3NF cho write model (immutable transactions), denormalized read model cho dashboard. Ai trả giá sau? Data platform trả cost sync, team payment trả cost monitor sync lag.

**Tình huống 2:** Microservice A owns `customers` table, Service B cần customer_email cho notification.
- **Quyết định:** Không share table. A expose API hoặc outbox event. B maintain local read model. Boundary theo bounded context.

**Tình huống 3:** Startup MVP cần ship nhanh, schema chưa chốt.
- **Quyết định:** 3NF từ đầu nhưng chấpiterate "migration phí" — vì sau 6 tháng pivot, schema 3NF refactor dễ hơn unnormalized. Không có checklist cứng, mà là câu hỏi: **"Quyết định này ai trả giá sau?"**

---

## PART 12 – Knowledge Assessment

### 5 câu hiểu biết

1. **Phân biệt partial dependency (2NF) và transitive dependency (3NF)** — cho ví dụ cụ thể cho mỗi loại.

2. **Vì sao BCNF "mạnh hơn" 3NF nhưng không phải lúc nào cũng nên áp dụng?** Điều gì có thể mất đi khi phân rã BCNF?

3. **Lossless join là gì?** Làm sao chứng minh một phân rã đạt lossless join?

4. **Trong 3 tình huống sau** (payment ledger, blog posts, real-time chat), nên chuẩn hóa tới mức nào và vì sao?

5. **Composite key khác gì so với surrogate key (UUID)** trong việc enforce business constraint? Trade-off?

### 3 câu phân tích tình huống

1. **Đội duy nhất báo cáo `product_name` khác nhau cho cùng `product_id` sau 3 tháng chạy** — bạn điều tra thế nào (FD test nào, query nào), root cause thường gặp gì, fix ra sao?

2. **Một trang dashboard JOIN 7 bảng chuẩn hóa, p95 latency 2.5s** — bạn đề xuất tối ưu theo thứ tự gì, khi nào denormalize, khi nào chỉ cần index/materialized view?

3. **Migration 3NF cho bảng 50M rows đang chạy online, phát hiện 2% rows vi phạm FD đã ẩn** — xử lý data-fix strategy gì mà không downtime?

### 2 câu thiết kế hệ thống

1. **Thiết kế schema 3NF cho hệ thống booking** (khách hàng, chuyến bay, ghế, đặt chỗ, thanh toán) — liệt kê FD, khóa, bảng, FK, và cho thấy không có anomaly.

2. **Thiết kế dual-model cho e-commerce:** write model 3NF + read model denormalized — vẽ architecture, mô tả đồng bộ, failure mode (write succeed nhưng sync fail) và cách recovery.

### 1 bài tổng hợp

Từ một CSV export "một bảng to" (mô tả 10 cột mixed: customer info, product info, order info, payment info), thực hiện toàn bộ pipeline:
1. Phân tích FD.
2. 1NF → 3NF.
3. DDL.
4. Backfill.
5. Verify (lossless + FD preservation).
6. Đề xuất 1 điểm denormalize có kiểm soát kèm lý do.

Viết thành technical design doc ngắn (1–2 trang).

---

## PART 13 – Flashcards

**Q1:** Functional dependency X→Y nghĩa là gì?
**A1:** Mọi tuple có cùng X thì cũng có cùng Y; X xác định duy nhất Y.

**Q2:** Partial dependency là gì? (vi phạm 2NF)
**A2:** Non-key attribute phụ thuộc vào một phần của composite key.

**Q3:** Transitive dependency là gì? (vi phạm 3NF)
**A3:** Non-key → non-key (vd: city_id → tax_rate).

**Q4:** Điều kiện để phân rã R→R1,R2 là lossless join?
**A4:** R1∩R2 → R1 hoặc R1∩R2 → R2 (intersection là siêu khóa của 1 trong 2).

**Q5:** BCNF yêu cầu gì với mọi determinant?
**A5:** Mọi determinant phải là siêu khóa của relation.

**Q6:** 3NF và BCNF khác nhau thế?
**A6:** BCNF chặt hơn: mọi determinant là superkey; 3NF cho phép non-prime determinant nếu nó không phụ thuộc key khác.

**Q7:** Khi nào nên denormalize thay vì 3NF?
**A7:** Khi read-heavy, JOIN tốn kém đã được đo bằng EXPLAIN, và có chiến lược đồng bộ dữ liệu.

**Q8:** 2 anomaly nghiêm trọng nhất của bảng không chuẩn hóa?
**A8:** Update anomaly (đổi 1 giá trị phải sửa N dòng) và delete anomaly (mất dữ liệu phụ khi xóa dòng chính).

**Q9:** Dependency preservation nghĩa là gì?
**A9:** Mọi FD gốc phải enforce được từ constraint của các relation con (không cần check xuyên qua JOIN).

**Q10:** 4NF giải quyết vấn đề gì?
**A10:** Multivalued dependency — hai tập giá trị độc lập cùng phụ thuộc vào khóa (vd: student có nhiều hobby và nhiều language độc lập).

---

## PART 14 – Summary & Completion Criteria

### Core concepts recap
- **FD & Armstrong axioms:** reflexivity, augmentation, transitivity → suy ra union/intersection/decomposition.
- **Khóa:** superkey → candidate key → PK / alternate key; tìm bằng X-closure.
- **1NF/2NF/3NF/BCNF:** mỗi NF loại loại phụ thuộc gì:
  - 1NF: multi-valued → atomic.
  - 2NF: partial dependency.
  - 3NF: transitive dependency.
  - BCNF: mọi determinant = superkey.
- **Lossless join & dependency preservation:** 2 điều kiện kiểm chứng phân rã.
- **Khi nào denormalize:** có measurement, có sync strategy, không phải phản xạ.

### Takeaways
1. **Chuẩn hóa = một nguồn sự thật, loại anomaly.**
2. **Phân rã luôn kèm bằng chứng** (lossless check + dependency preservation).
3. **3NF là default cho OLTP**, không phải tuyệt đối — BCNF, 4NF, 5NF khi cần.
4. **Denormalize là quyết định có measurement**, không phải phản xạ.
5. **Migration cần dual-write/verify/rollback** — nối bài 13 (API versioning) + bài 15 (indexing).

### Checklist tự đánh giá
- [ ] Có thể tự xác định FD từ mô tả nghiệp vụ.
- [ ] Phân rã schema cho 1 case mới tới 3NF (và giải thích tại sao dừng ở 3NF hay đi tiếp BCNF).
- [ ] Viết SQL chứng minh anomaly đã biến mất (update/insert/delete demo).
- [ ] Giải thích được khi nào chọn 3NF vs denormalized (với measurement cụ thể).
- [ ] Viết migration Flyway có test và rollback cho bảng lớn.
- [ ] Đọc EXPLAIN để quyết định có cần index hay denormalize (mở bài 15).

---

## Tài liệu tham khảo

1. Codd, E. F. (1970). *A Relational Model of Data for Large Shared Data Banks*. Communications of the ACM, 13(6), 377–387.
2. Elmasri, R., & Navathe, S. B. *Fundamentals of Database Systems* (7th ed.). Pearson.
3. PostgreSQL Documentation. *Constraints*: https://www.postgresql.org/docs/current/ddl-constraints.html
4. PostgreSQL Documentation. *CREATE INDEX CONCURRENTLY*: https://www.postgresql.org/docs/current/sql-createindex.html
5. Flyway Documentation: https://flywaydb.org/documentation/
6. Jakarta Persistence (JPA) Specification 3.1: https://jakarta.ee/specifications/persistence/3.1/
7. TypeORM Documentation — Decorators & Relations: https://typeorm.io/decorators
8. Date, C. J. *An Introduction to Database Systems* (8th ed.). Pearson.

---

**Bài trước:** [stage-03/lesson_13.html](lesson_13.html) — API Versioning Strategies and Migration
**Bài sau:** [stage-03/lesson_15.html](lesson_15.html) — SQL Query Optimization and Indexing
