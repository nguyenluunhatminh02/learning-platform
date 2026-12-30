# Answer Key — Lesson 14: Thiết kế Quan hệ &amp; Chuẩn hóa Cơ sở dữ liệu

> Nguồn: `lessons/stage-03/lesson_14.html` (Stage 3 · Module Database Engineering · Lesson 14/15).
> Tài liệu này chứa đáp án tham khảo cho PART 12 (Knowledge Assessment), rubric + gợi ý chi tiết cho lab PART 10, ước lượng thời gian, và đáp án nhanh cho các câu tự kiểm (PART 13 Flashcards + Checklist PART 14).

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Part A — 5 câu hiểu biết

**Câu 1 — Phân biệt partial dependency (2NF) và transitive dependency (3NF) — cho ví dụ cụ thể.**

- **Partial dependency**: non-key attribute phụ thuộc vào **một phần** của một composite key.
  - Ví dụ: `order_product(order_id, product_id, product_name, qty)` với `PK = (order_id, product_id)`; `product_id → product_name` là partial dependency vì `product_name` chỉ phụ thuộc `product_id` (một phần key), không phụ thuộc cả cặp. Vi phạm 2NF. Fix: tách `products(product_id, product_name)` + `order_items(order_id, product_id, qty)`.
- **Transitive dependency**: non-key attribute phụ thuộc vào **non-key attribute khác** (qua chuỗi phụ thuộc).
  - Ví dụ: `customers(customer_id, city_id, city_name, tax_rate)` với `customer_id → city_id` và `city_id → city_name → tax_rate`. `tax_rate` phụ thuộc `customer_id` một cách gián tiếp qua `city_id` — cả hai đầu chuỗi đều không phải key. Vi phạm 3NF. Fix: tách `cities(city_id, city_name, tax_rate)` + `customers(customer_id, city_id)`.
- **Điểm khác biệt then chốt**: partial dependency xảy ra khi key là **composite** (phụ thuộc vào một phần của nó); transitive dependency xảy ra bất kể key có composite hay không, mô hình là **non-key → non-key**. 2NF xử lý partial, 3NF (đã qua 2NF) xử lý transitive.

**Câu 2 — Vì sao BCNF "mạnh hơn" 3NF nhưng không phải lúc nào cũng nên áp dụng? Điều gì có thể mất đi?**

- BCNF chặt hơn: **mọi determinant phải là siêu khóa**; 3NF chỉ yêu cầu non-key không phụ thuộc non-key khác, và vẫn cho phép determinant không phải superkey khi attribute bị xác định là **prime** (thành phần candidate key).
- Case kinh điển `enrollment(student, course, instructor, grade)` với `instructor → course`: relation vẫn đạt 3NF (vì `course` là prime attribute) nhưng **vi phạm BCNF** (`instructor` là determinant nhưng không phải superkey — không xác định được `student`).
- **Có thể mất dependency preservation** khi phân rã BCNF: với phân rã `teaching(instructor, course)` + `enrollment(student, instructor, grade)`, FD `{student, course} → instructor, grade` không thể enforce được từ constraint của 2 relation con vì `course` không còn trong `enrollment`. Phải bù bằng application-layer check, trigger/procedure, hoặc chấp nhận 3NF.
- **Khi nào nên dùng**: 3NF là default cho hầu hết OLTP; BCNF dùng khi anomaly theoretical cần loại bỏ triệt để (FD hiếm gặp, dữ liệu nhạy cảm với mâu thuẫn) và team chấp nhận chi phí complexity.

**Câu 3 — Lossless join là gì? Làm sao chứng minh?**

- **Định nghĩa**: phân rã `R → R1, R2` là lossless khi join lại cho đúng `R` — không sinh tuple "ma" (phantom) và không mất tuple gốc: `R1 ⋈ R2 = R`.
- **Điều kiện chứng minh (phân rã 2 chiều)**: `R1 ∩ R2 → R1` **hoặc** `R1 ∩ R2 → R2` — tức giao của hai relation là siêu khóa của ít nhất một trong hai.
- **Ví dụ (Mermaid 4 trong bài)**: `R(A,B,C)` với FD `B → C`, phân rã `R1(A,B)`, `R2(B,C)`: `R1 ∩ R2 = {B}`, `B` là khóa của cả `R1` lẫn `R2` → **lossless**.
- **Cách kiểm chứng thực hành**: chạy `EXCEPT` cả hai chiều giữa query gốc và query JOIN mới — cả hai kết quả phải rỗng.
- Phân rã nhiều chiều (3 relation trở lên): kiểm đệ quy theo nguyên tắc tương tự (mỗi bước phân rã phải lossless).

**Câu 4 — Chuẩn hóa tới mức nào cho 3 tình huống (payment ledger, blog posts, real-time chat)?**

- **Payment ledger → 3NF/BCNF, bắt buộc**: tiền yêu cầu audit trail sạch, transaction **immutable** (append-only). Write model 3NF: `branches`, `customers`, `transactions` (transactions không UPDATE/DELETE). Sửa thông tin khách chỉ UPDATE `customers` (1 dòng), không đụng lịch sử. Dashboard đọc có thể dùng read model denormalized (CQRS) — nhưng write model phải chuẩn hóa. (Xem Part 7 của bài.)
- **Blog posts → 3NF cho core + chấp nhận denormalize có kiểm soát cho read**: bài viết có quan hệ tác giả/chuyên mục/thẻ → 3NF cho write (đảm bảo tính toàn vẹn). Trang list đọc nhiều → có thể denormalize `author_name`, `category_name` vào bảng posts (hoặc materialized view) vì chúng thay đổi rất ít; phải có sync strategy (trigger/CDC/async rebuild).
- **Real-time chat → denormalize/NoSQL-ish là hợp lý**: chat là read-heavy theo phòng, dữ liệu message append-only, schema linh hoạt (attachment, reaction). Denormalize `sender_name`, `avatar` vào message để tránh JOIN hàng ngàn message; dùng message store tối ưu (partition theo room, TTL). Tính nhất quán quan trọng hơn ở mặt ghi (exactly-once delivery) chứ không phải ở normalized schema. Trade-off: chấp nhận dữ liệu trùng để đổi latency đọc thấp.
- **Nguyên tắc chung**: 3NF là default cho OLTP; denormalize khi (1) có measurement bằng EXPLAIN, (2) JOIN là bottleneck thật, (3) có chiến lược đồng bộ — không nhảy thẳng tới denormalize.

**Câu 5 — Composite key khác gì surrogate key (UUID) trong việc enforce business constraint? Trade-off?**

- **Composite key**: là tập attribute tự nhiên xác định một dòng (vd `(order_id, product_id)` trên `order_items`) — **enforce trực tiếp business constraint** "mỗi product chỉ xuất hiện 1 dòng trong mỗi order" bằng PK/UNIQUE ngay tại DB. Không thể insert duplicate logical row.
- **Surrogate key (UUID/serial đơn)**: chỉ là định danh kỹ thuật; business constraint phải được enforce **bằng UNIQUE constraint riêng** trên bộ attribute tự nhiên, và có thể bị bỏ sót. Bài chỉ rõ failure mode "composite key lười biếng": junction table dùng `id` đơn → cho phép duplicate logical rows.
- **Trade-off**:
  - Composite: ràng buộc tự nhiên, không trùng lặp logic, JOIN gọn (không cần cột id thừa); nhược: PK dài (index phình), khó thay đổi attribute, khó merge từ nhiều nguồn.
  - Surrogate: PK ổn định, ngắn, dễ phân phối/distributed (UUID v7), dễ thay đổi; nhược: phải nhớ thêm UNIQUE constraint, rủi ro quên = mất ràng buộc, thêm 1 cột/index.
- **Khuyến nghị thực tế**: junction table → composite PK; bảng entity thuần → surrogate PK hợp lệ, nhưng mọi business constraint vẫn phải được khai báo tường minh (UNIQUE/FK/CHECK) — đừng giả định surrogate tự động bảo vệ business rule.

---

### Part B — 3 câu phân tích tình huống

**Câu 1 — `product_name` khác nhau cho cùng `product_id` sau 3 tháng chạy.**

- **Điều tra (FD test)**:
  ```sql
  SELECT product_id, COUNT(DISTINCT product_name) AS variants
  FROM order_items
  GROUP BY product_id
  HAVING COUNT(DISTINCT product_name) > 1;
  ```
  Đây chính là kiểm chứng FD `product_id → product_name` — trả về >0 dòng nghĩa là FD bị vi phạm.
- **Root cause thường gặp**: (a) schema ban đầu chứa partial dependency (`product_name` nằm trong bảng có composite key, không tách `products`) — schema ẩn nhưng không enforce; (b) ghi dữ liệu bypass application (script import, admin tool) thiếu validation; (c) không có FK/UNIQUE constraint nên INSERT tự do; (d) migration cũ copy data sai.
- **Fix**: tách bảng `products(product_id, name, price)` + `order_items(order_id, product_id, qty)`; thêm PK/FK/UNIQUE; backfill bằng `INSERT ... SELECT DISTINCT` (chọn giá trị canonical — mới nhất/đúng nhất); đồng bộ sequence; chạy lại FD test → phải 0 dòng; viết lại app/queries JOIN sang `products`.

**Câu 2 — Dashboard JOIN 7 bảng, p95 2.5s — đề xuất tối ưu theo thứ tự?**

Thứ tự ưu tiên (đo trước, từ rẻ tới đắt — đúng tinh thần Mermaid 5 của bài):

1. **Đo &amp; profile**: `EXPLAIN ANALYZE` từng query — xác định bottleneck thật (seq scan? nested loop? nhiều round-trip?).
2. **Composite index** (bài 15): index cho JOIN keys + filter/sort columns (vd `CREATE INDEX ON products(category_id, price)`). Đây là bước rẻ nhất, thường giải quyết phần lớn.
3. **Giảm JOIN trong query**: gộp cột thừa, xóa LEFT JOIN không cần, pre-filter trước khi JOIN.
4. **Materialized view** cho view dashboard đọc-lặp (refresh `CONCURRENTLY`, unique index trên id).
5. **Cache (Redis)** kết quả query ổn định theo TTL.
6. **Denormalize read model (CQRS)**: bảng chỉ-đọc đồng bộ async (CDC/Debezium hoặc outbox) — **chỉ khi** các bước trên vẫn chậm sau khi đo lại.
- **Khi nào dừng ở index/MV?** Khi EXPLAIN cho thấy bottleneck là scan/thiếu index (sửa được bằng index) hoặc query lặp lại có thể materialize (MV đủ). **Khi nào denormalize?** Khi p95 vẫn vượt SLO sau index + MV + cache, JOIN thực sự không thể tránh, và team sẵn sàng trả chi phí sync + monitoring divergence.

**Câu 3 — Migration 3NF trên 50M rows online, phát hiện 2% rows vi phạm FD.**

- **Phân loại trước**: FD nào vi phạm? Nếu FD lỏng (mỗi customer nhiều email — chọn 1 email canonical) thì xử lý data-fix; nếu vi phạm kéo theo FK/semantic sai (transaction trỏ sai customer) thì cần domain review.
- **Data-fix strategy không downtime**:
  1. **Backfill 2 giai đoạn**: giai đoạn 1 chỉ tạo bảng mới + backfill row hợp lệ (chunked `INSERT ... SELECT ... LIMIT`, `ON CONFLICT DO NOTHING`); giai đoạn 2 xử lý 2% vi phạm.
  2. **Quy tắc canonicalization có traceability**: với mỗi khóa, chọn giá trị theo rule rõ ràng (email mới nhất theo updated_at, hoặc MIN/MAX có chủ đích) — ghi lại mapping vào bảng `data_fix_audit` để rollback/trace.
  3. **Dual-write window**: trong lúc fix, ứng dụng ghi cả 2 nơi (hoặc viết qua bảng staging rồi swap), để không mất ghi mới.
  4. **Chunked fix online**: `UPDATE ... WHERE pk IN (SELECT pk FROM violation LIMIT batch)` lặp với sleep giữa các batch; hoặc `CREATE INDEX CONCURRENTLY` trước khi fix; tránh long-running transaction (khóa nhiều row).
  5. **Không drop bảng cũ** cho tới khi verify xong: row-count assertion cả 2 chiều (`EXCEPT` 2 chiều = ∅ trên sample + full), FD test = 0 violations.
  6. **Rollback plan**: nếu divergence phát hiện → chuyển traffic về bảng cũ (dual-read so sánh), sửa tiếp — luôn có đường lùi trước khi cutover.
- **Tóm lại**: tách "schema migration" (dual-write/online DDL) khỏi "data fix" (canonicalization có audit, chunked, có measurement), verify bằng EXCEPT + FD test trước cutover.

---

### Part C — 2 câu thiết kế hệ thống

**Câu 1 — Schema 3NF cho hệ thống booking (khách, chuyến bay, ghế, đặt chỗ, thanh toán).**

**Phân tích FD (FD nghiệp vụ chính):**

| FD | Giải thích |
|---|---|
| `customer_id → name, email, phone` | mỗi khách 1 bộ thông tin |
| `flight_id → origin, destination, departure_time, aircraft_id` | mỗi chuyến bay 1 lịch trình |
| `aircraft_id → model, seat_count` | mỗi máy bay 1 kiểu/ghế |
| `seat_id → flight_id, seat_number, seat_class` | ghế thuộc 1 chuyến bay |
| `booking_id → customer_id, flight_id, booking_time, status` | mỗi đặt chỗ 1 khách 1 chuyến |
| `booking_id, seat_id → status` (nếu seat tách) | trạng thái giữ ghế theo booking |
| `payment_id → booking_id, amount, currency, paid_at, method` | mỗi thanh toán gắn 1 booking |

**Bảng (3NF) + khóa/FK:**

```sql
customers(
  customer_id PK, name, email UNIQUE, phone
)
aircrafts(
  aircraft_id PK, model, seat_count
)
flights(
  flight_id PK, origin, destination, departure_time,
  aircraft_id FK → aircrafts
)
seats(
  seat_id PK, flight_id FK → flights, seat_number, seat_class,
  UNIQUE (flight_id, seat_number)          -- mỗi ghế 1 dòng per chuyến
)
bookings(
  booking_id PK, customer_id FK → customers,
  flight_id FK → flights, booking_time, status
)
booking_seats(                              -- quan hệ n-n giữ ghế
  booking_id FK → bookings, seat_id FK → seats,
  PRIMARY KEY (booking_id, seat_id)
)
payments(
  payment_id PK, booking_id FK → bookings,
  amount NUMERIC(18,2) CHECK (amount >= 0),
  currency CHAR(3), method, paid_at,
  status                                    -- append-only càng tốt
)
```

**Chứng minh không có anomaly:**

- **Update anomaly**: đổi email khách → UPDATE 1 dòng `customers`; đổi lịch bay → UPDATE 1 dòng `flights`; không đụng booking/payment history.
- **Insert anomaly**: khách mới chưa bay → INSERT vào `customers` được (không phụ thuộc booking); chuyến bay chưa có khách → INSERT `flights` được.
- **Delete anomaly**: hủy booking → xóa `bookings`/`booking_seats`, **không mất** thông tin khách hay chuyến bay; thanh toán giữ nguyên làm audit (xóa/đánh dấu `status=refunded` thay vì hard-delete tùy policy).
- **FD preservation**: mọi FD đều enforce được bằng PK/UNIQUE/FK của đúng bảng chứa nó (vd `flight_id → origin` enforce bằng PK `flights`; `UNIQUE(flight_id, seat_number)` enforce business rule ghế).
- **Lossless**: các relation liên kết qua FK là khóa của bảng bên "nhiều" — join lại đúng dữ liệu gốc.

**Câu 2 — Dual-model e-commerce: write 3NF + read denormalized.**

**Architecture (mô tả):**

```
[Write path]                         [Sync]                      [Read path]
App/API ──► PostgreSQL (3NF)  ──►  CDC/Debezium hoặc   ──►  Read model (denormalized)
  │          customers/orders/       Outbox event              product_search / feed
  │          order_items/products                                Redis cache (TTL)
  └── single writer, FK/UNIQUE enforced                       App chỉ-đọc, không ghi thẳng
```

- **Write model**: 3NF như Part 7/Part 3 — mỗi fact một nguồn, anomaly = 0, transaction ngắn.
- **Read model**: bảng/view denormalized (tên danh mục, tên khách, giá… đã gộp) — 1 query không JOIN, cache-friendly, p95 thấp.
- **Đồng bộ**: (1) CDC (Debezium đọc WAL) → event stream → upsert read model; hoặc (2) **outbox pattern**: trong cùng transaction ghi domain event vào bảng `outbox`, relay đọc và publish; (3) periodic full rebuild làm safety net.

**Failure mode: write succeed nhưng sync fail** (ví dụ CDC down, event mất, read model cũ):

- Phát hiện: monitoring lag số liệu CDC/outbox backlog; checksum/row-count mismatch định kỳ giữa write và read model; alert khi `read_model.last_updated` quá cũ.
- Recovery:
  1. **Idempotent consumer** + offset tracking → replay event từ chỗ đứt (không mất, chỉ trễ).
  2. **Retry queue / DLQ** cho event lỗi.
  3. **Reconciliation job** đối chiếu theo batch (so sánh checksum, fix divergence).
  4. **Full rebuild** read model từ write model (snapshot bất biến) khi lệch không kiểm soát được.
  5. **Khi không chắc chắn**: trả về dữ liệu từ write model (fallback) hoặc báo stale — không bao giờ ghi ngược vào write model từ read model (single-writer).
- **Quy tắc vàng**: write model luôn là nguồn sự thật; read model có thể drop và rebuild bất kỳ lúc nào.

---

### Part D — 1 bài tổng hợp (pipeline từ CSV "một bảng to")

Giả định CSV 10 cột mixed: `order_id, product_id, customer_id, customer_name, customer_email, product_name, product_price, qty, coupon_code, payment_status` — tài liệu thiết kế 1–2 trang nên gồm các phần:

1. **Phân tích FD**: `customer_id → customer_name, customer_email`; `product_id → product_name, product_price`; `order_id, product_id → qty` (và các cột thuộc dòng); `order_id → payment_status` (hoặc `payment_id → ...` nếu có cột payment riêng); `order_id, product_id` là composite candidate key (giả định 1 product 1 dòng/order). Ghi chú: nếu `customer_email` khác nhau theo `customer_id` → data dirty, cần canonicalization trước khi backfill.
2. **1NF → 3NF**: 1NF — ensure atomic (tách multi-valued cell nếu có); 2NF — gỡ partial dependency (`product_name`, `product_price` phụ thuộc `product_id` một phần composite key → tách `products`); 3NF — gỡ transitive (`customer_*` chỉ thuộc `customers`; `payment_status` ghi ở `orders` nếu `order_id → payment_status`, không nằm trong `order_items`). Kết quả: `customers`, `products`, `orders`, `order_items` (coupon_code: nếu coupon cố định theo order → cột trên `orders`; nếu thay đổi theo tier → bảng riêng `discount_tiers`).
3. **DDL**: `CREATE TABLE` 4 bảng với PK/FK/UNIQUE/CHECK như normalized_3nf.sql trong Part 3.
4. **Backfill**: `INSERT ... SELECT ... GROUP BY` từng bảng, giữ ID cũ, `setval` sequence sau insert tường minh, chunk nếu bảng lớn (`WHERE id > ... AND id <= ...` trong procedure có COMMIT).
5. **Verify**:
   - Lossless: `(SELECT ... FROM csv_flat) EXCEPT (SELECT ... FROM new JOIN)` và chiều ngược lại — cả hai rỗng.
   - FD preservation: `SELECT customer_id, COUNT(DISTINCT customer_email) ... HAVING COUNT(DISTINCT customer_email) > 1` → 0 dòng; tương tự `product_id → product_name`.
   - FK: insert transaction với customer_id không tồn tại → phải fail.
   - Row-count assertion trước/sau migration.
6. **Điểm denormalize có kiểm soát (1 điểm)**: **trang product list** — tạo `product_search` materialized view (name, price, category, stock) refresh `CONCURRENTLY` để tránh JOIN 4 bảng trong OLTP, vì đây là read-heavy, thay đổi ít, đo bằng EXPLAIN cho thấy JOIN là bottleneck. Giữ nguyên write model 3NF; read model có thể rebuild từ nguồn.

**Tiêu chí chấm tổng hợp (rubric rút gọn)**: FD đúng &amp; đầy đủ (20) · Phân rã đúng 1NF→3NF, PK/FK đúng (25) · Backfill có sequence sync + chunk (15) · Verify bằng EXCEPT + FD test (20) · Đề xuất denormalize có lý do measurement + sync (10) · Tài liệu rõ ràng 1–2 trang (10).

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + Rubric

### Lab 1 — "Cứu dữ liệu sàn thương mại điện tử" (cơ bản, SQL thuần)

**Ước lượng thời gian: 45–60 phút.**

**Gợi ý lời giải từng requirement:**

1. **Liệt kê FD**: `customer_id → customer_name, customer_email`; `product_id → product_name, product_price`; `(order_id, product_id) → customer_id, qty` (mỗi dòng một đơn-sản phẩm). Dữ liệu sample cố ý vi phạm: `customer_id=1` có 2 email (`a@gmail.com`, `old@gmail.com`); `product_id=10` có 2 tên (`iPhone 15`, `iPhone15`); dòng (5,15,5) duplicate với email `e2@gmail.com`.
2. **Khóa**: candidate key `(order_id, product_id)` (giả định mỗi cặp đơn-sản phẩm 1 dòng) — chọn làm PK của `order_items`. (Lưu ý: starter bỏ PK nên duplicate row tồn tại — đó chính là bài học.)
3. **Phân rã**:
   - 1NF: giữ atomic; gỡ duplicate logical row theo rule canonical.
   - 2NF: tách `products(product_id, name, price)` (gỡ partial: `product_name` phụ thuộc `product_id`), `customers(customer_id, name, email)`.
   - 3NF: FD còn lại đều là superkey → → xác định →, không còn transitive; `orders(order_id, customer_id)` + `order_items(order_id, product_id, qty)` với composite PK.
4. **DDL mới**: `customers`, `products`, `orders`, `order_items` với PK/FK/UNIQUE (giống Code 2 trong Part 3).
5. **Backfill**:
   ```sql
   INSERT INTO customers (customer_id, name, email)
   SELECT customer_id, MIN(customer_name), MIN(customer_email)
   FROM shop_flat GROUP BY customer_id;
   -- products, orders tương tự; order_items lấy đúng các cột dòng
   SELECT setval(pg_get_serial_sequence('customers','customer_id'),
                 (SELECT MAX(customer_id) FROM customers));
   ```
6. **Verify**: EXCEPT 2 chiều = ∅ (lossless); FD test email/name = 0 dòng vi phạm; LEFT JOIN khách 0 đơn vẫn trả đủ.
7. **Demo anomaly biến mất**: UPDATE email 1 dòng trong `customers`; INSERT khách chưa có đơn được; DELETE đơn không mất thông tin khách.

**Test cases**: (a) `customers LEFT JOIN orders` trả đủ khách 0 đơn; (b) mỗi `customer_id` chỉ có 1 email (`COUNT(DISTINCT email)=1`); (c) duplicate row (5,15,5) chỉ còn 1 dòng sau canonicalization.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | FD liệt kê đúng (10) · Phân rã 1NF→3NF đúng, PK/FK đúng (20) · Backfill + sequence sync (10) · Anomaly demo biến mất, test cases pass (10) |
| **Performance** | 15 | Backfill chạy được với dữ liệu lớn (chunk/GROUP BY hợp lý); EXPLAIN không seq scan không cần thiết trên query chính |
| **Code quality** | 35 | DDL có constraint tường minh (UNIQUE/FK/CHECK) (15) · Verify bằng EXCEPT 2 chiều + FD assertion (10) · Script có thứ tự chạy, comment, idempotent (ON CONFLICT) (10) |

**Extension (đáp án)**: `discount_tiers(tier, discount_pct)` + FK `orders.tier` — vẫn 3NF vì `tier → discount_pct` và `tier` là determinant hợp lệ trong bảng riêng; đưa `discount_pct` thẳng vào `orders` sẽ vi phạm 3NF (transitive/redundant theo tier).

---

### Lab 2 — BCNF decomposition (trung cấp)

**Ước lượng thời gian: 40–55 phút.**

**Gợi ý lời giải từng task:**

1. **Chứng minh không đạt BCNF**: tập FD có `instructor_id → course_id`; `instructor_id` là determinant nhưng **không phải superkey** (không xác định `student_id` hay `grade`) → vi phạm BCNF ("mọi determinant phải là siêu khóa").
2. **Phân rã** (đúng code trong bài):
   - `teaching(instructor_id PK, course_id)` — enforce `instructor_id → course_id`.
   - `enrollment(student_id, instructor_id, grade, PK (student_id, instructor_id))`.
   - Lưu ý: PK mới của `enrollment` là `(student_id, instructor_id)` vì `course_id` đã được xác định qua `instructor_id`.
3. **Lossless**: `R1 ∩ R2 = {instructor_id}`; `instructor_id → R1` (là PK của `teaching`) → **LOSSLESS ✓**.
4. **Dependency preservation THIẾU**: FD `{student_id, course_id} → instructor_id, grade` không enforce được — `course_id` không còn trong `enrollment`, không có FK/UNIQUE nào kiểm tra được ràng buộc này từ constraint của 2 bảng con.
5. **Cách bù**: (a) application-layer check trước khi INSERT; (b) trigger `BEFORE INSERT OR UPDATE` kiểm tra (code starter trong bài); (c) chấp nhận 3NF thay vì BCNF cho case này (đúng khuyến nghị của Part 9).

**Test cases**: JOIN `teaching` ⋈ `enrollment` tái tạo dữ liệu gốc — `EXCEPT` 2 chiều = ∅.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 55 | Chứng minh vi phạm BCNF đúng (15) · Phân rã đúng 2 relation, PK đúng (20) · Lossless chứng minh đúng (10) · EXCEPT = ∅ (10) |
| **Performance** | 10 | Query JOIN tái tạo chạy plan ổn (index trên FK/PK); không cần tối ưu đặc biệt ở quy mô nhỏ |
| **Code quality** | 35 | DDL đúng ràng buộc FK (15) · Giải thích rõ dependency preservation mất + cách bù (trigger/app/3NF) (15) · Code sạch, có comment (5) |

**Extension (đáp án)**: trigger `enforce_fd()` kiểm tra mỗi `student_id` chỉ map tới 1 `course_id` (qua `instructor_id`) — hoặc đơn giản hơn: cho phép, chấp nhận 3NF, ghi nhận trade-off trong ADR.

---

### Lab 3 — Payment Service migration 3NF (Java 17 + Flyway + JPA)

**Ước lượng thời gian: 60–90 phút.**

**Gợi ý lời giải từng task:**

1. **4 migration files**:
   - `V1__create_tables.sql`: `branches`, `customers`, `transactions` (đã có starter trong bài — bổ sung FK/UNIQUE/CHECK còn thiếu).
   - `V2__backfill.sql`: chunked `INSERT ... SELECT` (procedure có COMMIT — đặt `flyway.executeInTransaction=false` cho migration này), `ON CONFLICT DO NOTHING`, row-count assertion (`RAISE EXCEPTION` nếu 0 rows), `setval` sequence sau insert id tường minh.
   - `V3__dual_read_views.sql`: view/app đọc song song cả 2 nguồn, so sánh row-count + checksum (vd `SUM(amount)` theo ngày) — dual-read window.
   - `V4__cutover.sql`: chuyển traffic sang bảng mới, grace period, rồi drop/rename bảng cũ (chỉ sau khi verify xong; giữ rollback script).
2. **Backfill chunk + row-count check**: theo mẫu `backfill_customers(batch_size)` trong Part 7 — loop INSERT theo khoảng `customer_id`, COMMIT từng batch, `RAISE NOTICE` thống kê.
3. **JPA mapping**: `Customer` ↔ `Order/Transaction` bằng `@ManyToOne`/`@OneToMany`; `account_no`/`email` UNIQUE; `Transaction` append-only (không update endpoint, entity immutable hoặc exclude từ dirty-checking).
4. **Integration test**: seed 100k rows → chạy migration → assert: (a) row-count trước/sau khớp (trừ duplicate được canonicalize — document rõ); (b) `SUM(amount)` theo customer khớp trước/sau; (c) đổi email customer → chỉ 1 dòng `customers` đổi, `transactions` không đổi; (d) insert transaction với `customer_id` không tồn tại → FK violation.
5. **Rollback plan (document)**: (1) trước cutover — abort migration, drop bảng mới; (2) sau cutover nhưng chưa drop cũ — flip read traffic về bảng cũ (dual-write đã ghi cả 2 nên không mất data); (3) sau drop cũ — restore từ backup + replay. Luôn có checkpoint rõ ở từng giai đoạn.

**Expected behavior**: migration 100k rows &lt; 5 phút; 0 downtime nhờ dual-write/dual-read window; JUnit xanh.

**Rubric chấm:**

| Tiêu chí | Điểm | Tiêu chí đạt |
|---|---|---|
| **Functional** | 50 | 4 migration đúng thứ tự, chạy được (15) · Backfill chunked + row-count assertion + sequence sync (15) · JPA mapping đúng quan hệ (10) · Integration test xanh (10) |
| **Performance** | 25 | Migration 100k rows &lt; 5 phút (10) · EXPLAIN query chính không seq scan lớn (10) · Chunk size hợp lý, không long transaction (5) |
| **Code quality** | 25 | Rollback runbook có checkpoint từng phase (10) · Idempotent migration (ON CONFLICT) (5) · Test có assert data integrity (mất FD/row-count) (10) |

---

## 3. Bảng ước lượng thời gian các lab

| Lab | Mức độ | Ước lượng | Ghi chú |
|---|---|---|---|
| **Lab 1** — Cứu dữ liệu sàn TMĐT | Cơ bản, SQL thuần | **45–60 phút** | Làm được ngay với psql/Docker Postgres; 15' đọc FD, 20' phân rã + DDL, 15' backfill + verify |
| **Lab 2** — BCNF decomposition | Trung cấp, có lý thuyết | **40–55 phút** | 15' chứng minh + phân rã, 15' lossless/dependency preservation, 10–25' extension trigger + test EXCEPT |
| **Lab 3** — Payment Service 3NF migration | Gần production, Java + Flyway + JPA | **60–90 phút** | 20' V1–V4, 20' backfill chunked, 15' JPA entities, 15–35' test + rollback doc + EXPLAIN |
| **Tổng 3 lab** | — | **2,5–3,5 giờ** | khớp với "code lab 60'" mở rộng của Part 1 (làm tuần tự 2 buổi) |

Ước lượng cho Part 12 (assessment): **30–40 phút** cho 11 câu (đọc câu5' + viết câu hiểu biết 10' + tình huống 10' + thiết kế/tổng hợp 10–15').

---

## 4. Đáp án nhanh — Câu tự kiểm trong bài

### Part 13 — Flashcards (Q1–Q10)

| Q | Câu hỏi | Đáp án nhanh |
|---|---|---|
| **Q1** | Functional dependency `X → Y` nghĩa là gì? | Mọi tuple có cùng X thì cũng có cùng Y; X xác định duy nhất Y. |
| **Q2** | Partial dependency là gì? (vi phạm 2NF) | Non-key attribute phụ thuộc vào **một phần** của composite key. |
| **Q3** | Transitive dependency là gì? (vi phạm 3NF) | Non-key → non-key (vd: `city_id → tax_rate`). |
| **Q4** | Điều kiện phân rã `R → R1, R2` là lossless join? | `R1 ∩ R2 → R1` **hoặc** `R1 ∩ R2 → R2` (giao là siêu khóa của 1 trong 2). |
| **Q5** | BCNF yêu cầu gì với mọi determinant? | Mọi determinant phải là **siêu khóa** của relation. |
| **Q6** | 3NF và BCNF khác nhau thế? | BCNF chặt hơn: mọi determinant là superkey; 3NF cho phép determinant không phải superkey khi attribute xác định là **prime** (vd `instructor → course` với `course` prime). |
| **Q7** | Khi nào nên denormalize thay vì 3NF? | Khi read-heavy, JOIN tốn kém **đã đo bằng EXPLAIN**, và có chiến lược đồng bộ dữ liệu. |
| **Q8** | 2 anomaly nghiêm trọng nhất của bảng không chuẩn hóa? | **Update anomaly** (đổi 1 giá trị phải sửa N dòng) và **delete anomaly** (mất dữ liệu phụ khi xóa dòng chính). |
| **Q9** | Dependency preservation nghĩa là gì? | Mọi FD gốc phải enforce được từ **constraint của các relation con** (không cần check xuyên qua JOIN). |
| **Q10** | 4NF giải quyết vấn đề gì? | **Multivalued dependency** — hai tập giá trị độc lập cùng phụ thuộc vào khóa (vd: student có nhiều hobby và nhiều language độc lập). |

### Part 14 — Checklist tự đánh giá (gợi ý "câu trả lời" để tự đối chiếu)

- ☑ **Xác định FD từ mô tả nghiệp vụ**: tìm "mỗi X thì chỉ có 1 Y" → `X → Y`; liệt kê hết trước khi phân rã.
- ☑ **Phân rã tới 3NF và giải thích dừng lại**: partial → tách bảng con theo key phụ thuộc; transitive → tách theo chuỗi non-key; dừng ở 3NF khi mọi non-key phụ thuộc thẳng vào candidate key (đi tiếp BCNF khi có determinant không phải superkey).
- ☑ **SQL chứng minh anomaly biến mất**: UPDATE 1 dòng thay vì N; INSERT khách 0 đơn được; DELETE đơn không mất khách; FD test = 0 rows.
- ☑ **3NF vs denormalized với measurement**: 3NF default OLTP; denormalize khi EXPLAIN chứng minh JOIN/seq scan là bottleneck, sau khi đã thử index + materialized view + cache, và có sync strategy (CDC/outbox + reconciliation).
- ☑ **Migration Flyway có test và rollback**: V1 create → V2 backfill chunked + assertion → V3 dual-read → V4 cutover; rollback runbook có checkpoint; test row-count/FK/immutable.
- ☑ **Đọc EXPLAIN quyết định index hay denormalize**: seq scan/nested loop → index trước; vẫn chậm → MV/cache; còn chậm → read model (mở bài 15).

### Câu hỏi mở Part 2 (đối chiếu nhanh)

- **Vì sao "một bảng to" là anti-pattern?** → Sinh update/insert/delete anomaly; mỗi sự thật nói N lần → mâu thuẫn khi sửa; phình to, khó migrate, khó audit.
- **Đo "schema tốt"?** → Số anomaly có thể sinh + số FD bị vi phạm (query FD test) + chi phí sửa lỗi dữ liệu (số dòng phải UPDATE, thời gian dual-write/fix).

---

*Answer key tạo cho Lesson 14 — không sửa file HTML gốc.*
