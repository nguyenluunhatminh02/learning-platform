# Answer Key — Lesson 55: Secrets Management (Vault, Secret Manager, Rotation & Audit Trail)

> Instructor-only. Dùng để chấm PART 12 (11 câu), Lab PART 10 (3 lab + rubric), và tự kiểm flashcards.
> Không sửa HTML bài học; file này là đáp án đi kèm.

---

## PART 12 — Đáp án Knowledge Assessment (11 câu)

### A. Câu hỏi ngắn (5 câu)

**Câu 1 — Phân biệt secret / config / credential / token; 4 tính chất của secret tốt:**
*Đáp án mẫu:*
- **Config:** thông tin cấu hình không nhạy cảm, thay đổi được, lộ không nguy hiểm (`FEATURE_FLAG_X=true`) — *config được deploy*.
- **Secret:** thứ cho phép *thực hiện hành động có quyền* (API key, password, private key) — lộ = mất quyền kiểm soát — *secret được cấp phát (issue)*, lifecycle khác config.
- **Credential:** tập con của secret dùng để *xác thực* (username/password, API key pair) — thứ "mở cửa" vào hệ thống.
- **Token:** "phiếu" đại diện cho identity *sau khi đã xác thực*, thường có TTL và thu hồi được (session/access token) — mang quyền chứ không phải bí mật vĩnh viễn.

*4 tính chất của secret tốt (PART 4.2):*
1. Không nằm ở nơi ai cũng đọc được (git, image layer, log, clipboard, tfstate).
2. Không sống vĩnh viễn — mỗi secret có TTL + chủ sở hữu rotation.
3. Được đọc theo yêu cầu, least privilege (just-in-time), không "copy vào env cho tiện".
4. Mọi lần truy cập đều để lại dấu vết (audit trail) — không biết ai đọc khi nào thì không kiểm soát được gì.

**Câu 2 — KV v2 khác KV v1 ở điểm nào quan trọng cho rotation/rollback:**
*Đáp án mẫu:* KV v2 **versioning** — mỗi lần ghi tạo version mới, đọc được version cũ (`?version=N`) → *rollback point* cho rotation: giữ credential A làm version cũ 1–2 tuần để quay lại nếu B hỏng (tương ứng AWSPREVIOUS). Kèm **`cas` (compare-and-set)** chống overwrite song song khi nhiều writer cùng rotate, và **metadata path** (`metadata/<name>`) để audit/version history. KV v1 ghi đè trực tiếp, không có version → mất version cũ = mất khả năng rollback; rotation trên v1 không có cửa sổ an toàn để quay đầu.

**Câu 3 — Vì sao phải verify 100% traffic đã dùng B trước khi revoke A:**
*Đáp án mẫu:* Consumers refresh theo TTL (ví dụ 5 phút) — tại thời điểm ghi B vào store, *vẫn còn pod cũ đang giữ A*. Revoke A ngay = cắt kết nối của mọi pod chưa kịp refresh → outage (Case C, failure 8.3: 1 service cache vĩnh viễn, mất kết nối 40 phút). Dual-credential window sống được *chính vì* A và B cùng hoạt động song song — không có gì bị mất khi còn pod chưa switch. Verify 100% (qua audit/metric "ai đọc version nào") là bằng chứng đã đến lúc an toàn revoke; thứ tự đúng là **create B → consumers refresh → verify → revoke A** — đảo thứ tự = tự gây incident.

**Câu 4 — Audit log Vault không chứa plaintext secret, ảnh hưởng điều tra thế nào:**
*Đáp án mẫu:*
- *Vì sao:* Vault chỉ ghi **HMAC** của response — không bao giờ ghi plaintext ra audit log. Lý do: (1) chính vault-audit.log nếu bị đánh cắp cũng không lộ secret; (2) **tamper-evident** — log bị sửa thì hash lệch, ai đó không thể sửa lịch sử mà không bị phát hiện.
- *Ảnh hưởng điều tra:* audit trả lời được **ai (accessor/token policy), đọc path gì, khi nào, từ đâu** — đúng câu hỏi điều tra thường gặp ("ai đọc key X lúc 2h sáng?"). Nó *không* trả lời "giá trị secret là gì" — nhưng đó không phải câu hỏi cần trả lời khi điều tra. Giới hạn thật (PART 5.4): audit biết secret *đọc*, không biết secret *dùng* thế nào sau khi vào bộ nhớ app → phải ghép với app log bằng `request_id`/`accessor` + egress monitoring/secret scanning. Khi audit device fail → Vault từ chối thao tác (fail-closed, 8.6).

**Câu 5 — AWS Secrets Manager vs SSM Parameter Store: 3 điểm khác quan trọng nhất:**
*Đáp án mẫu (chọn 3 từ bảng PART 9):*
1. **Rotation tự động:** SM có rotation Lambda chạy theo schedule + tự swap AWSCURRENT; Parameter Store **không có** rotation tự động — chỉ overwrite tay.
2. **Giá:** SM tính theo số secret + API call (đắt với 1000 secret); Parameter Store Standard gần như free tier — chênh lệch chi phí là lý do hay gặp nhất khi chọn cho static secrets không cần rotation.
3. **Version/rollback + audit:** SM có version stages (AWSCURRENT/AWSPREVIOUS) + CloudTrail chi tiết, hỗ trợ cross-account resource policy; Parameter Store versioning hữu hạn (overwrite), audit mảnh hơn, IAM-only. *(Lưu ý: nếu secret cần dual-key window và rollback — SM thắng; nếu chỉ cần lưu config nhạy cảm rẻ tiền — Parameter Store đủ.)*

### B. Câu hỏi tình huống (3 câu)

**Câu 6 — 23h: `secret.refresh.failure` burst, cache cũ hết hạn sau 7 phút — chẩn đoán & quyết định:**
*Đáp án mẫu — chẩn đoán từng bước:*
1. **Phạm vi:** failure là 1 service hay tất cả? (1 service = bug app/network của service đó; toàn bộ = SM/Vault/regional outage → check status page, `describe-secret`/audit log xem request có tới SM không).
2. **Nguyên nhân:** SM down? network? credential bị revoke sớm (có rotation đang chạy không)? sai IAM policy?
3. **Đếm ngược TTL:** cache cũ còn 7 phút → đây là deadline, không phải vấn đề dài hạn.
4. **Quyết định theo nguyên nhân:**
   - *SM outage tạm thời, khôi phục được trước khi hết TTL:* **giữ cache cũ + alert** (đúng fail-closed), chờ refresh tự nhiên — **không rotate gì cả**.
   - *SM down vượt TTL:* fail-closed sẽ dừng app — **ưu tiên page on-call khôi phục SM**; nếu có break-glass credential đã cấp trước theo runbook thì dùng; **tuyệt đối không fallback default password/empty string** (8.7). Không revoke A khi chưa có B verified.
   - *Failure do nghi ngờ leak:* không chờ — chạy dual-credential rotation ngay (tạo B → switch → verify → revoke A).
5. **Sau sự cố:** root-cause, alert cho `secret.refresh.failure`, HA/capacity cho SM, drill.

*Chốt điểm:* câu trả lời đạt là **fail-closed (giữ cache cũ + alert), quyết định dựa trên nguyên nhân, không bao giờ fail-open với credential yếu**.

**Câu 7 — DB password trong application-prod.yml gửi lên Slack: kế hoạch 24 giờ đầu:**
*Đáp án mẫu:*
1. **Containment (0–1h):** yêu cầu xóa tin nhắn/file (Slack admin) nhưng **giả định đã bị xem/download/forward** — "chỉ mình mình xem" không đổi gì; thu thập bằng chứng (timestamp, channel, ai có access); không forward lại file; thu hồi phiên/token nếu file chứa nhiều hơn 1 secret.
2. **Rotation (1–4h):** rotate DB password theo **dual-credential window** — đây là fix duy nhất đúng (8.1: lịch sử/backup/CI artifact vẫn giữ bản cũ); tạo B → consumers refresh (≤ TTL/2) → verify → revoke A → giữ A 1–2 tuần. Nếu consumers cache → chuẩn bị rollback.
3. **Audit (4–8h):** truy vết ai truy cập file/channel, CloudTrail/SM audit xem secret có bị đọc từ nơi bất thường không, correlation với deploy/app log bằng request_id.
4. **Root-cause (8–24h):** vì sao password nằm trong `application-prod.yml` (config convention?), vì sao gửi lên Slack (process?), thiếu pre-commit scan? → incident review, không blame.
5. **Chống tái diễn:** gitleaks pre-commit + GitHub secret scanning (merge-block), chuyển password vào SM, policy/DLP cấm secret qua Slack, training, đưa vào checklist PART 7.

**Câu 8 — 300 secrets không owner, 40 cái 14 tháng chưa rotate: chương trình làm sạch:**
*Đáp án mẫu — lộ trình 4 giai đoạn (nối 11.4):*
1. **Inventory + tag (tuần 1):** quét/export toàn bộ SM, gắn tag `owner` + `rotation_days` bắt buộc (script tagging job); phân loại theo blast radius (payment/prod/shared trước). *Chưa inventory xong = chưa được chọn gì.*
2. **Triage:** 40 secret > 90 ngày → ưu tiên theo rủi ro (secret dùng chung, scope payment, trong git history); chạy unused-secret report 30/60/90 ngày để xóa ghost secrets có chủ trương.
3. **Rotate có cửa sổ song song:** nhóm nguy hiểm nhất trước; mỗi secret qua dual-key window (Lab 55.2); drill revoke < 15 phút.
4. **Chặn tái diễn:** pre-commit gitleaks + CI secret scanning fail-closed, policy "tag bắt buộc" chặn deploy, fail-closed loader (PART 3.4), alert khi > 90 ngày chưa rotate.

*Metric sprint đầu:* % secret có owner (target 100%), % secret > 90 ngày chưa rotate (→ 0), median time-to-revoke (≤ 15 phút), secret SEV/tháng, số secret trong git history sau gitleaks scan (→ 0).

### C. Câu hỏi phân tích (2 câu)

**Câu 9 — Vì sao "đã bật encryption at rest" ≠ secret quản lý tốt; ≥4 kịch bản encryption on nhưng vẫn leak:**
*Đáp án mẫu:* Encryption at rest chỉ bảo vệ dữ liệu *trên đĩa khi máy bị đánh cắp* — không nói gì về ai được đọc plaintext, plaintext đi đâu, và secret có tồn tại đúng chỗ không. Quản lý secret tốt = 4 tính chất PART 4.2 (đúng chỗ, có TTL, least privilege, audit) — encryption chỉ là 1 lớp trong đó.

*4+ kịch bản encryption ON vẫn leak:*
1. **Secret trong git history / tfstate:** repo không mã hóa at rest theo nghĩa đó — attacker có repo access đọc thẳng plaintext (Case mở đầu, failure 8.1).
2. **Log/trace/exception:** `log.info("password=" + p)` hoặc APM capture header `Authorization` — log có thể không mã hóa, đã ship sang SIEM/3rd party (8.8).
3. **Fail-open khi SM down:** app fallback password mặc định `""`/env cũ — encryption không liên quan; chạy với credential yếu không ai biết (8.7).
4. **IAM quá rộng:** attacker có credentials *hợp lệ* gọi `GetSecretValue` với `Resource: "*"` → KMS decrypt giúp họ — encryption on nhưng authorization sai = blast radius toàn cục (8.5).
5. **KMS key / admin bị compromise:** `kms:Decrypt` cho principal sai → mọi DEK mở được (liên hệ 4.3: mất KMS = mất dữ liệu).
6. **Secret rò ở đường truyền/client:** URL query string, frontend bundle — encryption at rest server-side không bảo vệ.

**Câu 10 — Team 12 người đa cloud (AWS+GCP), cần dynamic DB creds + audit tập trung: chọn nền tảng?**
*Đáp án mẫu (không có 1 đáp án duy nhất — chấm theo rubric):*

*Loại trừ:*
- **2 cloud SM song song:** không có dynamic DB credentials (AWS SM chỉ rotation tĩnh) → không đáp ứng requirement; audit phân mảnh 2 nơi (CloudTrail + GCP Audit Logs) phải tự nối; app team phải biết 2 API — không có "audit tập trung" thật.
- **Vault self-managed big-bang:** đáp ứng hết nhưng với team 12 người = cam kết vận hành như production database (Case B: 40% platform team cho seal/unseal/upgrade trước khi có product).

**Đề xuất: Hybrid** — *cloud SM cho static secrets + Vault nhỏ chỉ cho dynamic DB creds:*
- **Kiến trúc:** AWS SM (static AWS-side) + GCP SM (static GCP-side); Vault HA 3 node với auto-unseal (KMS) chỉ mount `database/` cho dynamic credentials; mọi audit (CloudTrail + GCP Audit Logs + Vault audit device) **ship về 1 SIEM**, correlation bằng `request_id`/accessor.
- **Ranh giới trách nhiệm:** Platform team vận hành Vault (HA, upgrade, drill unseal — 0.25–0.5 FTE, quantified như 11.8); app team chỉ đọc qua identity (IAM role / AppRole), không bao giờ cầm token static; Security sở hữu policy + dashboard.
- **Chi phí vận hành chấp nhận:** ~0.5 FTE + hạ tầng Vault (ước minh họa ~$2–3K/tháng như Case B) — chỉ hợp lý vì dynamic creds là requirement thật; nếu sau 6 tháng vượt $4K/tháng hoặc error rate > 0.5% → kill criteria, mở lại quyết định (Template C).
- *Khi nào chọn khác:* nếu dynamic creds chỉ 1–2 trường hợp → cloud SM + rotation Lambda là đủ, bỏ Vault (11.3: abstraction có chi phí phải tương xứng team size).

**Rubric câu 10 (10 điểm):** Loại trừ đúng 2 phương án kèm lý do 2 · Kiến trúc hybrid + ranh giới trách nhiệm 3 · Chi phí ops quantified + kill criteria 2 · Audit tập trung/correlation 2 · Kèm when-NOT-to 1.

### D. Câu hỏi mở Staff (1 câu)

**Câu 11 — Chính sách secrets cho công ty 200 kỹ sư:**
*Đáp án mẫu (đánh giá theo rubric — cần con số cụ thể, không chung chung):*

**1. Ngưỡng rotation mặc định theo loại secret:**

| Loại | Rotation mặc định | Ghi chú |
|---|---|---|
| API key tĩnh (3rd-party) | **90 ngày** | dual-key window; theo provider nếu provider giới hạn |
| DB credentials (static) | **90 ngày**, ưu tiên chuyển dynamic (lease 10m–1h) | dynamic = không cần rotate tay (Mô hình B) |
| Signing key (JWT/code-sign) | **90–180 ngày**, multi-key transition (accept old+new khi rotate) | không revoke đột ngột vì token cũ còn hạn |
| Session/encryption key (DEK class) | **30–90 ngày** | KEK/KMS master ~1 năm + re-encrypt toàn bộ (4.3) |

**2. Phê duyệt exception:** exception có `owner` + lý do + **TTL tối đa 180 ngày**, auto-expire, duyệt bởi Security; **không có exception vĩnh viễn**; dashboard riêng cho % secret dùng exception > 180 ngày.

**3. Metric/dashboard sprint đầu (6 số — nối 11.8):**
1. % secret có owner + rotation ≤ 90 ngày (baseline → target 100%)
2. Median time-to-revoke khi nghi ngờ leak (target ≤ 15 phút)
3. Secret-related SEV/tháng
4. Số secret trong git history sau gitleaks scan (target 0)
5. % DB creds dùng dynamic/lease
6. Rotation failure rate + `secret.refresh.failure` alert

**4. Ngưỡng cảnh báo (sprint đầu tiên):**
- Secret > 90 ngày chưa rotate → page owner + Security
- `secret.refresh.failure` burst → page on-call (fail-closed, 8.7)
- IAM `Resource: "*"` cho path secret → block ở policy CI/PR
- Audit read bất thường (giờ lạ, IP lạ, burst) → SIEM alert
- Không thưởng theo *số lượng* secret đã rotate (khuyến khích rotate rác) — thưởng theo incident ↓ + TTR ↓ (11.8)

**Rubric câu 11 (6 điểm):** Ngưỡng rotation theo loại có con số 2 · Exception mechanism (TTL, approve, auto-expire) 1.5 · Dashboard metric cụ thể 1.5 · Alert threshold + anti-gaming 1.

---

## PART 10 — Labs: gợi ý / đáp án + Rubric

### Lab 55.1 — "Vault trong 45 phút": KV v2 + policy + AppRole + audit

**Ước lượng thời gian: 30–45 phút** (cài vault + dev server 10' · KV v2 + policy 10' · AppRole + login 10' · audit + chứng minh HMAC 5–15').

**Gợi ý / đáp án chính:**

1. **Dev server:** `vault server -dev -dev-root-token-id=root` → export `VAULT_ADDR`/`VAULT_TOKEN` (root token *chỉ cho lab*).
2. **KV v2 + secret:** `vault secrets enable -path=payments kv-v2` → `vault kv put payments/stripe api_key="sk_test_lab"`.
3. **Policy deny-by-default:** HCL chỉ cấp `read` trên `payments/data/*` + `list` trên `payments/metadata/*` — *path data/ là KV v2* (khác v1, chốt điểm hay sai).
4. **AppRole:** `auth/approle/role/payment-app` với `token_policies="payments-read" token_ttl=15m token_max_ttl=1h` → lấy `role_id` + `secret_id` → `auth/approle/login` → token mới **không phải root**.
5. **Chứng minh least privilege:** token AppRole `kv get payments/stripe` → OK (`sk_test_lab`); `kv put payments/x y` → **permission denied**.
6. **Audit tamper-evident:** `vault audit enable file` → `kv get` → `grep -c '"type":"request"' audit.log` > 0; `grep -c 'sk_test_lab' audit.log` = **0** (response đã HMAC).
7. **Giải thích HMAC:** Vault không bao giờ ghi plaintext ra audit — log bị đánh cắp không lộ secret, log bị sửa thì hash lệch (tamper-evident); audit fail → Vault từ chối thao tác (fail-closed).

*Bẫy hay gặp:* quên export env sau khi mở shell mới; dùng path `payments/stripe` trong policy thay vì `payments/data/*`; đặt `VAULT_TOKEN` cũ (root) trong lúc test AppRole → tưởng policy không hoạt động.

**Rubric Lab 55.1 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 15 | Dev server + KV v2 chạy, `kv get payments/stripe` trả `sk_test_lab` bằng **AppRole token** (không phải root) |
| | 15 | Write bằng AppRole token bị `permission denied` (deny-by-default chứng minh được) |
| | 15 | `audit.log` chứa request read (`grep -c` > 0) nhưng `grep -c 'sk_test_lab'` = 0 |
| | 10 | Giải thích được vì sao response trong audit là HMAC + hệ quả tamper-evident |
| **Performance (20)** | 12 | Hoàn thành ≤ 45 phút, có timestamp/log bằng chứng từng bước |
| | 8 | Lab chạy lại được (tái tạo secret/policy) không phải dựng lại từ đầu |
| **Code quality (25)** | 10 | Policy HCL đúng path KV v2 (`data/*`, `metadata/*`), least privilege, không `capabilities = ["read"]` tràn lan |
| | 8 | Token TTL hợp lý (15m/1h), không dùng root token làm token ứng dụng |
| | 7 | Các lệnh/ghi chú sạch, secret lab không dính vào nguồn khác (không commit vault.log) |

### Lab 55.2 — "Rotation không downtime" với dual-credential

**Ước lượng thời gian: 45–60 phút** (mô phỏng store + consumers 15' · dual-key rotation 15' · anti-pattern 10' · timeline + giải thích 5–20').

**Gợi ý / đáp án chính:**

1. **Mô phỏng:** `secret.current.json` (AWSCURRENT) + `secret.previous.json`; `consumer.sh` 3 pods refresh mỗi 5 giây, so password với `server_expected.txt`, ghi `failures.log`.
2. **Dual-credential window (zero-downtime):**
   - Server chấp nhận **2 password song song** (`server_accepted.txt` chứa cả A và B) — mô phỏng provider cho 2 key hoạt động cùng lúc.
   - Tạo B (`secret.pending.json`) → switch atomic (`cp pending current`) → **sleep 12** (2–3 chu kỳ refresh) → kiểm tra `failures.log`.
   - **Chỉ sau khi 0 failures** → revoke A (`server_expected.txt` = chỉ B).
   - **Kết quả đạt:** `failures.log` = 0 dòng sau toàn bộ rotation.
3. **Anti-pattern:** rotate đột ngột (server chỉ nhận 1 password, đổi ngay khi secret đổi, consumers còn cache A) → `failures.log` > 0 — đây chính là Case C (8.3): 1 service cache vĩnh viễn, mất kết nối 40 phút.
4. **Timeline 4 bước phải vẽ được:** create B → consumers refresh (TTL) → verify 100% dùng B → revoke A (giữ rollback 1–2 tuần).
5. **Refresh interval ≤ ½ credential TTL** — đảm bảo ≥1 chu kỳ refresh thành công trước khi credential cũ bị revoke (Flashcard 9).

**Rubric Lab 55.2 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 20 | Dual-credential window: `failures.log` = 0 dòng sau toàn bộ rotation (bằng chứng `wc -l`/`grep`) |
| | 15 | Anti-pattern rotate đột ngột: `failures.log` > 0 + giải thích được tại sao (cache chưa refresh) |
| | 10 | Timeline 4 bước đúng thứ tự: create B → refresh → verify → revoke A |
| | 10 | Nêu được refresh ≤ ½ TTL và liên hệ Lab với Case C (failure 8.3) |
| **Performance (20)** | 12 | Toàn bộ rotation chạy trong ≤ 60 phút; sleep/refresh đủ chu kỳ (không vừa switch đã revoke) |
| | 8 | 3 consumers đồng thời không chết giữa chừng; script chạy lại được |
| **Code quality (25)** | 10 | Script có `failures.log` centralized, tách bạch current/pending/previous như AWSCURRENT/AWSPREVIOUS |
| | 8 | Thứ tự bước trong script ép "verify trước revoke" (revoke chỉ chạy sau khi check 0 failures) |
| | 7 | Không hardcode password thật; file mô phỏng tách khỏi production; log rõ timestamp |

### Lab 55.3 (tùy chọn, stretch) — Java/Spring Boot fail-closed với LocalStack

**Ước lượng thời gian: 60–90 phút** (LocalStack + secret 15' · SecretLoader + endpoint override 25' · test online 10' · test SM down + metric 20' · dọn dẹp/chứng minh không fallback 10–20').

**Gợi ý / đáp án chính:**

1. **LocalStack:** `docker run -d -e SERVICES=secretsmanager,ssm localstack/localstack` → `create-secret payments/db '{"password":"lab_pass"}'`.
2. **SecretLoader (PART 3.4):** startup `fetch()` fail ngay nếu không lấy được; refresh mỗi 5 phút; `require(key)` ném `IllegalStateException` nếu thiếu — **không default value**.
3. **Endpoint override:** `aws.secretsmanager.endpoint=http://localhost:4566` → `require("password")` = `lab_pass`.
4. **SM down (tắt LocalStack):** refresh fail → **giữ cache cũ**, `secret.refresh.failure` counter tăng, **không** exception chạy ra traffic; **không có nhánh code** trả `""`/`null`/default password.
5. **Bằng chứng fail-closed:** grep source không có `orElse(`, `""`, password mặc định; log alert khi refresh failure.

**Rubric Lab 55.3 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 20 | SM online: `require("password")` = `lab_pass` |
| | 20 | SM down: cache cũ được dùng, metric `secret.refresh.failure` tăng, không exception ra ngoài traffic |
| | 15 | Không có code path trả `""`/`null`/default password (review source chứng minh) |
| **Performance (20)** | 12 | Refresh cycle 5 phút chạy ổn định, không thread leak (ScheduledExecutorService shutdown đúng) |
| | 8 | Startup fail-closed: không có SM → constructor ném ngay, không "chạy thử với rỗng" |
| **Code quality (25)** | 10 | `volatile` cache + single scheduled thread, tách `fetch()`/`require()` rõ ràng |
| | 8 | Fail-closed có alert/metric thay vì nuốt lỗi im lặng |
| | 7 | Endpoint override qua config (không hardcode localhost trong code chính); test online/offline có log |

### Tổng kết ước lượng thời gian 3 lab

| Lab | Ước lượng | Bắt buộc? |
|---|---|---|
| Lab 55.1 — Vault KV v2 + AppRole + audit | **30–45 phút** | Bắt buộc |
| Lab 55.2 — Rotation dual-credential | **45–60 phút** | Bắt buộc |
| Lab 55.3 — Java fail-closed + LocalStack | **60–90 phút** | Nâng cao (optional) |
| **Tổng (Lab 55.1 + 55.2, theo completion criteria)** | **~75–105 phút** | — |
| **Tổng cả 3 lab** | **~2,5–3,5 giờ** | — |

> Completion criteria bài 55: chạy được Vault dev + KV v2 + AppRole + audit (Lab 55.1) + rotation dual-credential 0 failures (Lab 55.2) + fail-closed loader — hoàn thành Lab 55.1 + 55.2 là đạt ngưỡng lab tối thiểu.

---

## Tự kiểm — Đáp án flashcards (PART 13, chấm theo "nhớ ≥7/9")

| # | Câu hỏi | Đáp án chốt |
|---|---|---|
| Q1 | 4 tính chất của secret tốt? | Không nằm nơi ai cũng đọc được (git/log/tfstate); có TTL + chủ sở hữu rotation; cấp phát theo yêu cầu least privilege; mọi truy cập để lại audit. |
| Q2 | Envelope encryption (DEK/KEK)? | DEK mã hóa secret, KMS (KEK) mã hóa DEK → đổi master key chỉ re-encrypt DEK, không rotate từng secret tay. |
| Q3 | Dual-credential window gồm những bước? | Tạo B song song → đưa vào store → consumers refresh → verify 0 lỗi/100% dùng B → revoke A → giữ A làm rollback 1–2 tuần. |
| Q4 | Vault lease là gì, liên hệ rotation? | Lease = thời hạn sống của secret/token do Vault theo dõi; hết hạn tự revoke → "rotation" trở thành cấp mới, TTR ≤ TTL. |
| Q5 | Vault audit device ghi gì, không ghi gì? | Ghi request/response đã HMAC (tamper-evident), KHÔNG ghi plaintext; audit fail → Vault từ chối thao tác (fail-closed). |
| Q6 | Fail-closed vs fail-open khi SM down? | Fail-closed: giữ cache cũ + alert, không fallback default (đúng); fail-open: chạy với password rỗng/mặc định (incident tiềm ẩn). |
| Q7 | AWS SM khác SSM Parameter Store cho rotation? | SM có rotation Lambda theo schedule + version stages; Parameter Store rẻ hơn nhưng không tự động rotation, chỉ overwrite. |
| Q8 | Vì sao "xóa .env khỏi git" không fix leak? | History/fork/backup/CI cache vẫn chứa key → fix duy nhất đúng là rotate/revoke; history rewrite chỉ giảm bề mặt. |
| Q9 | Refresh interval nên ≤ bao nhiêu so với TTL? | ≤ ½ TTL — đảm bảo ≥1 chu kỳ refresh thành công trước khi credential cũ bị revoke (chống outage rotation, Lab 55.2). |

**Chấm:** ≥7/9 đúng → đạt tiêu chí flashcards; kết hợp ≥8/11 câu PART 12 + qua Lab 55.1 & 55.2 → hoàn thành bài 55.

**Bảng quy đổi nhanh PART 12:** Câu ngắn 2đ/câu (1–5 = 10đ) · Tình huống 3đ/câu (6–8 = 9đ) · Phân tích 3đ/câu (9–10 = 6đ) · Luận Staff 5đ (11) = **30đ**; ≥24đ (≈8/11 câu đúng ở mức đạt) là ngưỡng pass gợi ý.
