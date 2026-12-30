# Lesson 62 — Data Engineering Fundamentals: ETL/ELT, Star Schema, Data Lake, CDC, Medallion Architecture
# Answer Key

Nguồn: `lessons/stage-06/lesson_62.html` · Stage 6 · Module Data Engineering · 5–6 giờ

---

## PART 10 — Hands-on Labs: Gợi ý / Đáp án + Rubric

### Ước lượng thời gian lab

| Lab | Nội dung | Thời gian | Độ khó |
|-----|----------|-----------|--------|
| Lab 1 | ETL Pipeline với Airflow | 60–90 phút | Hard |
| Lab 2 | Data Quality với Great Expectations | 45–60 phút | Medium |
| Lab 3 | Data Lineage & Catalog (OpenMetadata) | 30–45 phút | Medium |
| **Tổng** | | **~2,5–3,25 giờ** | |

---

### Lab 1: ETL Pipeline với Airflow (60–90 phút)

**Mục tiêu:** DAG extract → transform → load, schedule daily, quality gate, retry, alert.

**Gợi ý giải:**

1. **Cấu trúc DAG** (3 task có dependency: `extract >> transform >> quality_check`):

```python
from airflow import DAG
from airflow.operators.python import PythonOperator
from airflow.providers.slack.operators.slack_webhook import SlackWebhookOperator
from datetime import datetime, timedelta

default_args = {
    'owner': 'data-eng',
    'retries': 3,
    'retry_delay': timedelta(minutes=5),  # exponential_backoff=True nếu dùng Airflow 2.6+
    'retry_exponential_backoff': True,
    'on_failure_callback': slack_alert,   # alert Slack khi fail
}

with DAG(
    dag_id='etl_daily_pipeline',
    default_args=default_args,
    schedule_interval='0 2 * * *',  # daily 2:00 AM
    start_date=datetime(2024, 1, 1),
    catchup=False,
    max_active_runs=1,
) as dag:
    extract >> transform >> quality_check
```

2. **Task extract** — gọi API, ghi raw JSON vào Bronze (S3), không transform:

```python
def extract(**ctx):
    resp = requests.get(API_URL, headers=auth)
    raw = resp.json()
    key = f"bronze/orders/{ctx['ds']}/raw.json"
    s3.put_object(Bucket='my-bucket', Key=key, Body=json.dumps(raw))
    return key  # push qua XCom
```

3. **Task transform** — đọc Bronze, clean (drop NULL, dedup), aggregate, ghi PostgreSQL (Gold):

```python
def transform(**ctx):
    key = ctx['ti'].xcom_pull(task_ids='extract')
    raw = json.loads(s3.get_object(Bucket='my-bucket', Key=key)['Body'].read())
    df = pd.DataFrame(raw)
    df = df.dropna(subset=['order_id']).drop_duplicates('order_id')
    agg = df.groupby('country').agg(total_revenue=('amount', 'sum')).reset_index()
    agg.to_sql('gold_revenue', pg_engine, if_exists='replace', index=False)
```

4. **Task quality_check** — Great Expectations suite; nếu fail → `raise ValueError` để DAG failed (block load Gold đã xảy ra ở transform, hoặc reorder: validate trước khi ghi Gold — khuyến nghị tách `quality_check` chạy *trước* `load_to_gold` nếu strict).

   **Điểm chốt của lab:** inject 10% invalid data → `quality_check` phải fail → DAG red. Dùng `airflow dags test etl_daily_pipeline 2024-01-15` chạy 3 lần liên tiếp.

5. **Connection** đặt qua Airflow UI (Admin → Connections), code chỉ dùng `Hook`: `PostgresHook('my_pg')`, không hardcode password.

6. **Không duplicate khi retry:** step transform ghi `if_exists='replace'` hoặc overwrite partition — retry chạy lại vẫn ra cùng kết quả (idempotent).

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | DAG chạy xanh 3 lần bằng `airflow dags test` (0 flaky); `quality_check` block pipeline khi inject 10% invalid data; kill task rồi retry → không duplicate trong PostgreSQL; alert Slack nhận được khi `on_failure_callback` fire; connection không hardcode trong DAG file |
| **Performance** | 30% | Các task không có dependency chạy parallel (hoặc tối thiểu extract/validate independent được schedule hợp lý); không scan lại dữ liệu đã xử lý (Dung incremental theo partition/`ds`); DAG không giữ lock pool không cần thiết (`pool`/`max_active_tasks` hợp lý) |
| **Code Quality** | 30% | Mỗi task có docstring mô tả input/output; XCom dùng đúng (không truyền DataFrame lớn qua XCom — truyền path/key); secrets qua Connection/Hook; retry + backoff khai báo ở `default_args`; code theo PEP8, đặt tên task rõ (`extract`, `transform`, `quality_check`) |

---

### Lab 2: Data Quality với Great Expectations (45–60 phút)

**Mục tiêu:** Expectation Suite cho table `users`, validate trước khi load Gold, block nếu fail, Data Document HTML.

**Gợi ý giải:**

1. **Tạo suite** (tham chiếu Code 2 + bảng PART 5 "6 Dimensions"):

```python
import great_expectations as gx

context = gx.get_context()
suite = context.sources.pandas_default.read_dataframe(
    df_users, expectation_suite_name="users_v1"
)
# Thêm expectations:
# expect_column_to_exist: user_id, email, age, created_at
# expect_column_values_to_not_be_null: user_id, email
# expect_column_values_to_be_between: age, min=0, max=120
# expect_column_values_to_match_regex: email, r'^[\w\.-]+@[\w\.-]+\.\w+$'
```

2. **Validate trước load:**

```python
def validate_and_load(df_users, gold_table):
    result = context.run_checkpoint(checkpoint_name="users_checkpoint")
    if not result["success"]:
        send_slack_alert(result)
        raise ValueError(f"Validation failed — blocking load to {gold_table}")
    df_users.to_sql(gold_table, engine, if_exists="append", index=False)
```

3. **Data Document:** `gx.render.render_standard_json` hoặc Data Docs site (`context.build_data_docs()`) → mở HTML, thấy từng expectation + pass rate.

4. **Test 2 case:**
   - Dataset sạch → suite `success=True`.
   - Inject 1 row `age=150` + 1 row `email='not-an-email'` → đúng 2 expectation fail, DAG/log ghi BLOCK, không có row nào vào Gold.

5. **Idempotent:** chạy validation 2 lần cùng dataset → cùng result set (GE pure function trên snapshot dataset; không mutate state giữa 2 lần chạy).

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | Đủ 4 nhóm expectation (column exists, null, range age, regex email); pass trên data sạch; fail đúng 2 rows đã inject; pipeline bị block (log chứng minh không ghi Gold); Data Document HTML mở được, liệt kê đủ expectation + tỷ lệ pass; chạy 2 lần → kết quả giống hệt |
| **Performance** | 30% | Validation chạy trên partition/batch cần kiểm tra, không full-scan dataset khổng lồ mỗi run; checkpoint dùng `runtime_batch_request` với partition (nếu dùng pandas + batch) thay vì load toàn bộ; fail fast — dừng ở expectation đầu tiên fail nếu cấu hình `stop_on_first_failure` phù hợp |
| **Code Quality** | 30% | Suite versioned (đặt tên `users_v1`, commit JSON suite); exception handling rõ (`ValueError` + message mô tả expectation fail); tách hàm `validate_and_load`; không hardcode path; docstring giải thích từng rule gắn với data quality dimension (validity, completeness, uniqueness) |

---

### Lab 3: Data Lineage & Catalog (30–45 phút)

**Mục tiêu:** OpenMetadata local (Docker), ingest PostgreSQL, visualize lineage, tag PII, search.

**Gợi ý giải:**

1. **Docker compose** (OpenMetadata + MySQL + Elasticsearch + ingestion):

```yaml
# docker-compose.yaml — dùng bundle chính thức:
# https://docs.open-metadata.org/deployment/docker
services:
  openmetadata-server:
    image: openmetadata/server:1.3.x
    environment:
      - DATABASE_HOST=mysql
      - ELASTIC_SEARCH_HOST=elasticsearch
  mysql:
    image: mysql:8
  elasticsearch:
    image: elasticsearch:8.x
  ingestion:
    image: openmetadata/ingestion:1.3.x
```

2. **Ingest metadata** từ PostgreSQL: UI → Settings → Services → Add PostgreSQL service → Ingestion → metadata ingestion, config host/db/user (users, orders, products).

3. **Lineage:** ở bảng `gold_revenue` → Add Pipeline/lineage: `orders → gold_revenue → dashboard`. Có thể dùng SQL parser của OpenMetadata khi ingest query, hoặc khai báo manual lineage cho demo.

4. **Tag PII:** Settings → Tags → tạo tag `PII` (taxonomy: PII.Sensitive / PII.None); gán `PII` cho column `email`, `phone_number` ở table view lẫn column view.

5. **Search:** thanh search → gõ `email` → các table chứa column email hiện ra (<3s với Elasticsearch indexer chạy).

**Rubric:**

| Thành phần | Điểm | Tiêu chí đạt |
|------------|------|--------------|
| **Functional** | 40% | 3 table (users, orders, products) hiển thị đúng schema (tên cột, type khớp source); lineage graph vẽ được `orders → gold_revenue → dashboard`, click node thấy detail; tag `PII` hiện trên email/phone ở cả table & column view; search "email" trả đúng table trong <3 giây |
| **Performance** | 30% | Elasticsearch chạy (search không phải full-scan MySQL metadata); ingestion incremental/interval phù hợp (không re-ingest toàn bộ mỗi 1 phút); container resources limit hợp lý cho local |
| **Code Quality** | 30% | docker-compose versioned, có README cách chạy & port; secrets DB không commit (env file); tags có taxonomy rõ (PII.Sensitive vs PII.None); naming service/host nhất quán; bước ingest reproducible (run lại từ sạch vẫn được cùng metadata) |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

```
Functional   40%  — đúng yêu cầu acceptance criteria của từng lab, chứng minh được bằng log/output
Performance  30%  — incremental/partition/prune, không full scan thừa, resource hợp lý
Code Quality 30%  — idempotent, không hardcode secret, docstring, versioned config, reproducible
```

---

## PART 12 — Đáp án Knowledge Assessment (11 câu + giải thích)

### Câu 1. ETL vs ELT

**Đáp án:** Khác biệt chính = *vị trí của bước transform*.
- **ETL (Extract–Transform–Load):** transform *trước* khi load vào đích.
- **ELT (Extract–Load–Transform):** load raw *trước*, transform *sau* trong warehouse.

**Chọn ETL khi:** warehouse yếu (on-prem cũ), cần mask PII trước khi data chạm đích (compliance), data volume nhỏ (<1TB).
**Chọn ELT khi:** cloud warehouse mạnh (Snowflake/BigQuery/Redshift), cần giữ nguyên raw để re-process, data lớn, team muốn transform bằng SQL tại chỗ.

**Giải thích:** Code 1 trong bài: ETL trả về result đã groupby rồi mới `to_sql`; ELT ghi `staging_orders` raw rồi chạy `CREATE OR REPLACE TABLE ... SELECT ...` trong warehouse. Nguyên lý #2 (compute gần data) thúc đẩy ELT khi compute cluster nằm cùng nơi data.

---

### Câu 2. Vai trò fact table — measure vs foreign key

**Đáp án:** Fact table lưu *sự kiện/kết quả đo được* (measure) + các *foreign key* trỏ sang dimension (bối cảnh).
- **Measure (đo được):** `quantity`, `unit_price`, `total_amount` — số, aggregate được (SUM/AVG/COUNT).
- **Foreign key (bối cảnh):** `customer_key`, `product_key`, `date_key` — trỏ sang dim_* để filter/group theo who/what/when.

**Ví dụ:** dòng fact `quantity=3, total_amount=750000, customer_key=42, date_key=20240115` → "3 món, 750k, của customer 42, ngày 15/01/2024". Measure trả lời "bao nhiêu", FK trả lời "của ai/khi nào".

**Giải thích:** Fact table thường *large & narrow*; dimension *small & wide* denormalized để join 1-1 nhanh (PART 5, diagram star schema).

---

### Câu 3. Đặc điểm dimension table (trắc nghiệm)

**Đáp án: (b) denormalized kèm surrogate key**

**Giải thích:**
- (a) normalized — SAI: dimension cố tình denormalized (gộp city/state/country vào 1 dim) để giảm JOIN.
- (b) denormalized + surrogate key — ĐÚNG: `customer_key` surrogate ổn định theo thời gian, tách business key (`customer_id`) để hỗ trợ SCD Type 2.
- (c) luôn lớn hơn fact — SAI: fact mới là table lớn nhất.
- (d) chỉ chứa measure số — SAI: measure nằm trong fact; dimension chứa *descriptive attributes* (tên, category, segment).

---

### Câu 4. Medallion Architecture

**Đáp án:** 3 layer:
1. **Bronze (Raw):** ingest nguyên vẹn 100%, immutable, schema-on-read, ghi `mode("overwrite")` partition để idempotent — nơi trace ngược về source.
2. **Silver (Cleansed/Validated):** dedup, chuẩn hóa (lower/trim email), filter rule NOT NULL, chuẩn hóa category → *nơi enforce data quality*, alert nếu drop rate >5%.
3. **Gold (Business):** aggregate/star schema cho dashboard/ML/API — business-ready.

**Giải thích:** Mỗi layer giảm entropy (nguyên lý #1). Silver là quality gate; Gold giả định data đã clean. `partitionBy("date")` enable partition pruning ở mọi layer.

---

### Câu 5. CDC — timestamp vs log-based

**Đáp án:** **CDC (Change Data Capture)** chỉ capture các row *thay đổi* (insert/update/delete) thay vì full scan mỗi lần sync — giảm load source, giảm network I/O, enable incremental/real-time.

| | Timestamp-based | Log-based (Debezium) |
|--|-----------------|----------------------|
| Cơ chế | `WHERE updated_at > watermark` | Đọc WAL/binlog của DB |
| Yêu cầu | Column `updated_at` luôn được update đúng | Source hỗ trợ transaction log (PG/MySQL) |
| Rủi ro | 2 update cùng giây → miss; DELETE khó track (cần `deleted_at` soft delete) | Ít miss hơn, zero-impact source; setup phức tạp hơn |
| Khi nào dùng | Đơn giản, source có updated_at tin cậy | Production cần độ tin cậy cao, source không có updated_at |

**Giải thích:** Code 2 — sync 1 lấy 3 rows, update Alice + insert Dave, sync 2 chỉ lấy 2 rows (watermark = max(updated_at) của lần trước). Scenario 3: full scan 500M rows nightly → PostgreSQL CPU 100% → CDC fix.

---

### Câu 6. Data Lake khi nào — 3 tiêu chí

**Đáp án — chọn Data Lake khi:**
1. **Dữ liệu thô/semi-structured/unstructured** (JSON logs, clickstream, ảnh) cần giữ nguyên → **schema-on-read**.
2. **Workload đa dạng** — vừa SQL BI, vừa Spark/ML batch, vừa exploration chưa biết schema trước.
3. **Chi phí lưu trữ lớn** (TB+) trên object storage rẻ (S3) hơn warehouse.

**Chọn Data Warehouse khi:** data đã structured, query SQL nhiều + BI dashboard cần performance cao, schema-on-write, user là analyst (PART 9: Data Lake vs Warehouse).

**Giải thích:** Bài dùng 47 TB mixed sources (Postgres, Mongo, S3 logs, Salesforce) — đó là data lake; star schema Gold mới đưa vào warehouse/lakehouse cho BI.

---

### Câu 7. SCD Type 1 vs Type 2

**Đáp án:**
- **Type 1 (overwrite):** ghi đè giá trị cũ → *mất lịch sử*. Dùng khi fix bug/data sai, không cần audit.
- **Type 2 (add row):** thêm row mới với `effective_date`, `end_date`, `is_current` → *giữ full history*. Dùng khi cần point-in-time analysis ("customer ở đâu ngày X?") hoặc compliance.

**Kèm Type 3** (nếu nhắc thêm): thêm column `previous_city` — chỉ track 1 thay đổi gần nhất, không scale.

**Giải thích:** Query point-in-time: `'2024-06-15' BETWEEN effective_date AND COALESCE(end_date,'9999-12-31')`. Nhược Type 2: table phình to, query phức tạp (surrogate key + date filter).

---

### Câu 8. 3 vấn đề chất lượng + phương pháp phát hiện

**Đáp án (3 ví dụ — mỗi cái kèm detection):**

1. **Duplicate record** (retry append, sync nhiều nguồn) → Phát hiện: `dropDuplicates(["event_id"])` ở Silver + expectation `expect_column_values_to_be_unique`; đối chiếu count Bronze vs Silver.
2. **Missing/NULL ở cột bắt buộc** (user_id, email) → Phát hiện: `expect_column_values_to_not_be_null`; `.filter(col("user_id").isNotNull())`.
3. **Giá trị sai format/range** (age=150, email thiếu @, amount âm) → Phát hiện: `expect_column_values_to_be_between(age,0,120)`, `expect_column_values_to_match_regex(email)`.

**Phương pháp chung:** Great Expectations / Deequ / Soda chạy *trước khi load Gold*; alert Slack + drop-rate threshold (>5% drop → alert, Code 3). Gắn với 6 dimensions: uniqueness, completeness, validity/accuracy.

**Phụ:** còn *consistency* (BI vs finance lệch 12%) → phát hiện bằng reconcile aggregate với nguồn khác; *schema drift* → schema registry + quality gate (Scenario 1).

---

### Câu 9. Partitioning — high cardinality

**Đáp án:** Partitioning chia data theo giá trị cột (date, region) thành thư mục/partition riêng → **partition pruning**: query "7 ngày gần nhất" chỉ đọc 7 partition thay vì toàn bộ data (giảm I/O TB→GB).

**Partition theo cột cardinality cao** (ví dụ `user_id` 10M giá trị, hoặc `order_id`):
- Sinh ra **quá nhiều partition nhỏ** (millions of tiny files) → metadata overhead, NameNode/JDBC stress, query planning chậm.
- Mỗi partition chỉ 1 row → pruning không hiệu quả (mọi query vẫn touch nhiều partition).
- Kết quả: *small file problem* — Spark/Parquet write chậm, schedule partition qua partition.

**Khuyến nghị:** partition theo date (query time-range phổ biến nhất) hoặc region (low-medium cardinality); cardinality mục tiêu thường vài nghìn đến vài nghìn partition, không quá hàng trăm nghìn.

---

### Câu 10. Idempotent ETL + 2 kỹ thuật

**Đáp án:** **Idempotent** = chạy job nhiều lần với cùng input → *cùng một output*, không duplicate, không corrupt. Retry/backfill an toàn.

**2 kỹ thuật:**
1. **Overwrite partition** (Code 4): `df.write.mode("overwrite").partitionBy("date").option("partitionOverwriteMode","dynamic")` — chỉ ghi đè partition có trong df, chạy bao nhiêu lần cũng như nhau. (Thay cho `mode("append")` gây duplicate khi retry — Scenario 2.)
2. **MERGE / upsert** (Code 4): `MERGE INTO target ON key WHEN MATCHED UPDATE ELSE INSERT` — lần chạy lại mọi row đều MATCHED → chỉ update, không insert thêm. (Delta Lake / Spark SQL.)

**Kỹ thuật bổ sung:** checkpoint của Spark Structured Streaming (`checkpointLocation`) tự track offset → retry không duplicate.

**Anti-pattern trong bài:** `mode("append")` ở step 3, fail ở step 4, retry → 1000 + 1000 = 2000 rows.

---

### Câu 11. Data lineage — 3 use case

**Đáp án:** Lineage = truy vết dòng chảy data từ source → từng transform → destination (ideally *column-level*).

**3 use case:**
1. **Debug khi sai lệch:** dashboard lệch 12% so với finance → trace ngược Gold → Silver → Bronze → source, tìm column `refund_amount` đổi schema (Scenario 1). Bài case: trace 1 sai lệch trong 15 phút thay vì ~1 ngày.
2. **Impact analysis / change management:** đổi schema source → biết ngay column nào downstream bị ảnh hưởng (task/table nào phải sửa) trước khi deploy.
3. **Compliance & audit (PII/GDPR):** biết column nào là PII (email, phone), flow đi đâu, ai truy cập → trả lời yêu cầu GDPR right-to-be-forgotten, chứng minh với auditor.

**Phụ:** trust — user biết data từ đâu đến, ai sở hữu (data catalog + ownership).

**Công cụ:** Apache Atlas, Amundsen, OpenMetadata, DataHub; ingestion từ Airflow/Spark/OpenLineage.

---

## Đáp án Tự kiểm (5 câu nhanh)

### Tự kiểm 1. ETL hay ELT giữ raw tốt hơn?

**Đáp án: ELT.** Load raw vào staging/bronze trước, transform sau → raw data được giữ nguyên 100%, có thể re-process/re-transform bất cứ khi nào cần (nguyên lý: Bronze immutable). ETL transform ở memory rồi chỉ load kết quả cuối → raw không còn ở đích.

### Tự kiểm 2. Grain fact table?

**Đáp án:** Grain = "một row trong fact table đại diện cho cái gì" (one order / one order line item / one daily snapshot). **Phải define trước khi thiết kế schema** vì grain quyết định: measure nào hợp lý, PK/FK nào, dedup thế nào — grain không rõ → fact lẫn lộn row order lẫn line item → aggregate sai (anti-pattern PART 5). E-commerce thường: grain = one order line item.

### Tự kiểm 3. High watermark trong CDC?

**Đáp án:** Watermark = *mốc đã xử lý thành công cuối cùng* (timestamp của `updated_at` max, hoặc LSN/offset của log). Dùng: lần sync kế tiếp chỉ lấy `updated_at > watermark` (incremental), rồi update watermark = max của batch vừa commit. Nếu batch fail thì *không* advance watermark → lần retry lấy lại toàn bộ thay đổi (at-least-once), kết hợp idempotent write để không duplicate.

### Tự kiểm 4. Enforce data quality ở layer nào?

**Đáp án: chủ yếu Silver.** Bronze phải giữ nguyên 100% (immutable, không drop row) để còn trace. Silver là nơi dedup, validate, cleansed — drop rate >5% → alert. Gold *giả định* data clean, chỉ validate business logic aggregate (kiểm tra số liệu đối chiếu finance). *(Lưu ý Lab 1: quality_check cũng có thể chạy như gate trước khi load Gold — nhưng rule cleaner nằm ở Silver.)*

### Tự kiểm 5. Partition date vs region?

**Đáp án:**
- **Theo date:** khi query filter theo time range ("7 ngày gần nhất", dashboard daily) — phổ biến nhất, cardinality thấp (365 partition/năm).
- **Theo region:** khi query filter theo geography/multi-tenant (mỗi tenant region, query "data VN").
- Tránh partition cột cardinality quá cao (user_id, order_id) → small-file problem.

---

## Key Takeaways

1. **ETL vs ELT** = transform trước hay sau; ELT thắng khi cloud warehouse mạnh & cần giữ raw.
2. **Star Schema:** fact = measure + FK; dimension = denormalized + surrogate key; *define grain trước*.
3. **Medallion:** Bronze immutable → Silver quality gate → Gold business-ready; partition date cho pruning.
4. **CDC:** watermark incremental; timestamp-based đơn giản nhưng miss khi cùng giây/DELETE; log-based (Debezium) tin cậy hơn.
5. **Idempotency:** overwrite partition hoặc MERGE — không bao giờ blind `append` khi retry.
6. **Quality + lineage:** GE/Deequ block pipeline khi rule fail; lineage trace Gold→source để debug & GDPR.
7. **Staff lens:** đo trước (trust/latency/cycle time), CDC+ELT+partition overwrite giải quyết ~90% pain trước khi đầu tư Kafka/Spark streaming.
