# Lesson 55 — Secrets Management: Vault, Secret Manager, Rotation & Audit Trail

**Stage 5 — Security | Bài trước: lesson_54 (Terraform IaC) | Bài sau: lesson_56 (Stream Processing with Kafka Streams & Flink)**

> *"Không mật khẩu nào được sống quá 24 giờ"*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Phân biệt **secret vs config vs credential vs token**, nêu được 4 tính chất của secret tốt (không nằm trong code/git, không sống vĩnh viễn, được audit, có chủ sở hữu rotation).
2. Vận hành **HashiCorp Vault**: mount KV v2, policy ACL, AppRole auth, lease/TTL, audit device file — giải thích được seal/unseal và vì sao Vault "zero-trust by default".
3. So sánh **AWS Secrets Manager vs SSM Parameter Store vs GCP Secret Manager vs Vault self-managed**: pricing model, rotation support, cross-account, blast radius.
4. Thiết kế **zero-downtime rotation**: dual-credential window (tạo B → switch consumers → revoke A), rotation schedule vs lease-based dynamic credentials, anti-pattern "cache vĩnh viễn".
5. Đọc hiểu **audit trail**: Vault audit request/response entries (HMAC), AWS CloudTrail/GCP Audit Logs, correlation với app log, tamper-evident; phân biệt "log để gỡ rối" vs "audit để chứng minh".
6. Trả lời được câu hỏi Staff-level: "Khi nào tự host Vault là over-engineering, và secret rotation nên là SLO hay nhiệm vụ hàng quý?"

**Completion criteria:** chạy được Vault dev server + KV v2 + audit device, mô phỏng rotation không downtime với 2 lab, viết được code Java/Node fetch secret fail-closed, chọn được platform cho tình huống given.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: "Chín giờ mười phút" — Stripe key trong git history

Thứ Hai 9:14, security scanner của GitHub báo key `sk_live_...` xuất hiện trong commit **8 tháng trước** — repo nội bộ vừa được chuyển sang public để open-source. 9:22, dashboard Stripe ghi nhận các charge test nhỏ từ IP lạ. Team check: key nằm trong `.env` bị commit nhầm, `.gitignore` thêm sau đó 3 ngày — nhưng history vẫn giữ. Không ai nhớ (nhờ) key này thuộc service nào, không có record ai tạo ra, không có way nào để revoke mà không dựng tới 6 service đang dùng chung key.

Ba câu hỏi mở:

- Vì sao "xóa file khỏi HEAD" không phải là xóa secret? (git history, backup, log, CI artifact)
- Key này thuộc ai, dùng ở đâu, lần cuối dùng khi nào? (thiếu audit trail = không trả lời được)
- Revoking ngay có sập hệ thống không? (không có rotation plan = không dám revoke)

**Liên kết lesson 54:** tfstate đã có thể chứa plaintext password — bài này đưa secret ra khỏi state/code vào vault có kiểm soát.

**Roadmap giải quyết:** First Principles (phần 4) → Vault & Cloud Secret Managers (phần 5) → Rotation (5.3) → Audit (5.4) → Trade-offs (phần 9) → Labs (phần 10).

---

## PART 3 — Runnable Code First (code chạy được, cách chạy, expected output)

### 3.1 Vault dev server trong 30 giây (local, không cần cloud)

```bash
# Yêu cầu: cài vault binary >= 1.15 (https://developer.hashicorp.com/vault/install)
vault version

# Chạy dev mode (in-memory, root token in stdout — CHỈ cho lab)
vault server -dev -dev-root-token-id=root > vault-dev.log 2>&1 &
export VAULT_ADDR='http://127.0.0.1:8200'
export VAULT_TOKEN=root

# Bật KV v2 (versioned key-value)
vault secrets enable -path=payments kv-v2

# Ghi & đọc secret
vault kv put payments/stripe api_key="sk_test_demo_123" webhook_secret="whsec_demo"
vault kv get payments/stripe
vault kv get -format=json payments/stripe | python3 -m json.tool | head -30
```

**Cách chạy:** cài vault → chạy khối trên → `vault kv get payments/stripe`.

**Expected output (minh họa):**
```
====== Data ======
Key            Value
----           -----
api_key        sk_test_demo_123
webhook_secret whsec_demo
```

### 3.2 Bật audit device — xem secret access được ghi lại thế nào

```bash
# Audit log file (mọi request/response đều bị ghi, response bị HMAC — không lộ secret)
vault audit enable file file_path=$PWD/vault-audit.log

# Đọc secret 1 lần → tạo audit entry
vault kv get payments/stripe

# Xem audit entry (redacted)
tail -1 vault-audit.log | python3 -m json.tool
```

**Expected output (minh họa — response đã bị hash):**
```json
{
  "type": "response",
  "auth": { "accessor": "auth_token_...", "policies": ["root"] },
  "request": { "path": "payments/data/stripe", "operation": "read" },
  "response": { "data": { "api_key": "hmac-sha256:..." } },
  "error": ""
}
```

**Giải thích:** Vault không bao giờ ghi plaintext secret ra audit log — chỉ HMAC. Đây là "tamper-evident": log bị sửa thì hash lệch.

### 3.3 AWS Secrets Manager (CLI) — versioning + rotation metadata

```bash
# Tạo secret (JSON)
echo '{"username":"app_user","password":"initial_P@ss"}' > secret.json
aws secretsmanager create-secret \
  --name payments/db \
  --secret-string file://secret.json

# Đọc (luôn trả version hiện tại)
aws secretsmanager get-secret-value --secret-id payments/db \
  --query SecretString --output text | python3 -m json.tool

# Xem rotation metadata
aws secretsmanager describe-secret --secret-id payments/db \
  --query '{Enabled:RotationEnabled,LastRotated:LastRotatedDate,VersionLabels:VersionIdsToStages}'
```

**Cách chạy:** cần AWS account + IAM user có `secretsmanager:GetSecretValue` (dùng localstack cũng được — xem Lab 55.3).

**Expected output (minh họa):** `Enabled: true`, `VersionIdsToStages: {"1": ["AWSCURRENT"], "2": ["AWSPREVIOUS"]}`.

### 3.4 Java 17 — fetch secret fail-closed với AWS SDK v2

```java
// SecretLoader.java — nạp secret lúc startup, refresh định kỳ, FAIL CLOSED nếu mất secret
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.secretsmanager.SecretsManagerClient;
import software.amazon.awssdk.services.secretsmanager.model.GetSecretValueRequest;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.*;

public final class SecretLoader {
    private final SecretsManagerClient client;
    private final String secretId;
    private volatile Map<String, String> cache;
    private final ScheduledExecutorService refresher =
        Executors.newSingleThreadScheduledExecutor();

    public SecretLoader(String secretId) {
        this.client = SecretsManagerClient.builder().region(Region.US_EAST_1).build();
        this.secretId = secretId;
        this.cache = fetch();                       // startup: fail ngay nếu không lấy được
        refresher.scheduleAtFixedRate(() -> {
            try { this.cache = fetch(); }
            catch (Exception e) {
                // FAIL CLOSURE: giữ cache cũ + alert; KHÔNG bao giờ fallback sang default password
                Metrics.counter("secret.refresh.failure").increment();
            }
        }, 0, 5, TimeUnit.MINUTES);
    }

    private Map<String, String> fetch() {
        String json = client.getSecretValue(
            GetSecretValueRequest.builder().secretId(secretId).build()).secretString();
        return new ObjectMapper().readValue(json, Map.class);
    }

    public String require(String key) {
        String v = cache.get(key);
        if (v == null) throw new IllegalStateException("missing secret: " + key);
        return v;
    }
}
```

**Cách chạy:** `mvn compile` với dependency `software.amazon.awssdk:secretsmanager:2.x` + `com.fasterxml.jackson.core:jackson-databind`.

**Điểm chính:** không default value, không fail-open, refresh 5 phút nhưng luôn giữ bản cũ khi lỗi.

### 3.5 TypeScript/Node.js — Vault KV v2 đọc với lease awareness

```ts
// secretClient.ts — Node 20+, vault address từ env, không cache vĩnh viễn
import Vault from "node-vault";   // npm i node-vault

const vault = Vault({
  apiVersion: "v1",
  endpoint: process.env.VAULT_ADDR!,   // https://vault.internal:8200
  token: process.env.VAULT_TOKEN!,     // nên lấy qua AppRole/WIF, không phải env lâu dài
});

export async function readStripeKey(): Promise<string> {
  const res = await vault.read("payments/data/stripe");
  // KV v2: dữ liệu nằm trong res.data.data (nested)
  const key: string | undefined = res?.data?.data?.api_key;
  if (!key) throw new Error("secret unavailable — fail closed");
  return key;
}
```

**Cách chạy:** `npx tsx secretClient.ts` với `VAULT_ADDR`/`VAULT_TOKEN` đã export (lab 55.1).

**Expected output:** in ra `sk_test_demo_123`; đổi token thành token sai → throw, không có fallback.

### 3.6 Dynamic credentials (Vault database secrets engine) — secret "tự chết"

```bash
vault secrets enable database
vault write database/config/orders \
  plugin_name=postgresql-database-plugin \
  connection_url="postgresql://{{username}}:{{password}}@db.internal:5432/orders" \
  allowed_roles="orders-app" \
  username="vault_admin" password="vault_admin_pass"

vault write database/roles/orders-app \
  db_name=orders \
  creation_statements="CREATE ROLE \"{{name}}\" WITH LOGIN PASSWORD '{{password}}' VALID UNTIL '{{expiration}}'; GRANT SELECT ON ALL TABLES IN SCHEMA public TO \"{{name}}\";" \
  default_ttl="10m" max_ttl="1h"

# App lấy credential sống 10 phút → hết hạn tự revoke
vault read database/creds/orders-app
```

**Giải thích:** credential có **lease** — Vault biết khi nào hết hạn và thu hồi. Đây là mô hình đối lập với "password cũ định 1 năm".

---

## PART 4 — First Principles

### 4.1 Secret ≠ config ≠ credential

- **Config:** `FEATURE_FLAG_X=true` — thay đổi được, không nguy hiểm nếu lộ.
- **Secret:** thứ cho phép *thực hiện hành động có quyền* (API key, password, private key). Lộ = mất quyền kiểm soát.
- Nguyên tắc: **config được deploy, secret được cấp phát** (issue) — hai lifecycle khác nhau.

### 4.2 Bốn tính chất của secret tốt (first principles)

1. **Không nằm ở nơi bất kỳ ai cũng đọc được** (git, image layer, log, clipboard, tfstate).
2. **Không sống vĩnh viễn** — mỗi secret có TTL và chủ sở hữu rotation.
3. **Được đọc theo yêu cầu, tối thiểu quyền** (just-in-time, least privilege), không "copy vào env cho tiện".
4. **Mỗi lần truy cập đều để lại dấu vết** (audit trail) — nếu không biết ai đọc khi nào, bạn không kiểm soát được gì.

### 4.3 Envelope encryption (DEK/KEK)

- Secret manager không "magic": data key (DEK) mã hóa secret, master key (KMS, KEK) mã hóa DEK.
- Đổi KEK = re-encrypt toàn bộ mà không phải rotate từng secret bằng tay.
- Đây là lý do cloud SM tích hợp KMS; đây cũng là lý do "mất KMS key = mất dữ liệu" (xem phần 8).

### 4.4 Time-to-revoke là metric thật

- Bảo mật = thời gian từ lúc lộ đến lúc secret vô dụng.
- Static key 1 năm → TTR = 1 năm (nếu không biết đã lộ). Lease 10 phút → TTR ≤ 10 phút.
- **Rotation không phải việc kỷ luật — nó là việc giảm thiểu thiệt hại theo thời gian.**

### 4.5 Zero-trust đọc secret

- App không "làm chủ" secret; app *được phép đọc* secret từ một chủ thể xác thực (identity: AppRole, IAM role, WIF).
- Identity-based access thay static key = cùng triết lý OIDC từ lesson 53/54.

---

## PART 5 — Deep Technical Exploration

### 5.1 Anatomy Vault

- **Mounts:** `secret/` (KV v2), `database/`, `transit/` (encryption-as-a-service), `auth/approle/`.
- **KV v2:** data path `secret/data/<name>`, metadata path `secret/metadata/<name>`, **versioning** (rollback được), `cas` (compare-and-set chống overwrite song song).
- **Policy ACL:** `path "payments/data/*" { capabilities = ["read"] }` — deny by default.
- **Auth methods:** token, AppRole (role_id + secret_id, dùng cho machine), Kubernetes auth, JWT/OIDC, cloud auth (AWS IAM auth).
- **Lease & TTL:** token TTL, secret lease — `vault lease renew` / revoke; `vault lease lookup`.
- **Seal/Unseal:** master key bị split (Shamir) — server sealed thì không phục vụ traffic; auto-unseal với KMS/cloud KMS.
- **Namespaces** (Enterprise): multi-tenant tách biệt.
- **Transit engine:** app gửi plaintext → nhận ciphertext; private key không bao giờ về app.

### 5.2 So sánh 4 nền tảng (chi tiết, chuẩn bị cho bảng PART 9)

- **AWS Secrets Manager:** managed, có **rotation Lambda** chạy theo schedule, replication cross-region, giá theo số secret + API call, tích hợp IAM & CloudTrail.
- **AWS SSM Parameter Store:** rẻ hơn nhiều (thường free tier cho standard), **không có rotation tự động**, không có audit chi tiết bằng Secrets Manager, `SecureString` mã hóa bằng KMS.
- **GCP Secret Manager:** version + **alias** (`latest`/`current`/`previous`), replication regional, IAM + Audit Logs, rotation bằng scheduled Cloud Function/Workflows.
- **Vault self-managed:** cloud-agnostic, dynamic secrets, transit, lease revoke tập trung — nhưng bạn vận hành HA, seal/unseal, upgrade, backup.

### 5.3 Zero-downtime rotation — 2 mô hình

- **Mô hình A — Dual-credential window (static secrets):**
  1. Tạo credential B (provider hỗ trợ 2 key hoạt động song song, ví dụ DB user mới, API key thứ 2).
  2. Ghi B vào secret manager dưới version mới; consumers refresh (TTL 5 phút).
  3. Xác nhận 100% traffic dùng B (theo audit/metric).
  4. Revoke A; đánh dấu A là AWSPREVIOUS trong 1–2 tuần để rollback.
- **Anti-pattern:** rotate mà consumers cache vĩnh viễn → outage (xem 8.3).
- **Mô hình B — Dynamic/lease-based (Vault):** không "rotate", mà *cấp mới* mỗi lần đọc; hết lease tự revoke → không có gì để rotate.
- **Rotation Lambda (AWS):** provider tạo user/pass mới, cập nhật cả hai bên, `setSecret` → Secret Manager tự swap AWSCURRENT.

### 5.4 Audit trail — cấu trúc và ranh giới

- **Vault audit device:** ghi request + response đã HMAC; 2 device cùng lúc được (file + socket/syslog); **nếu audit fail → Vault từ chối thao tác** (secure-by-default, xem 8.6).
- **CloudTrail (AWS):** `GetSecretValue` là event — ai, từ IP nào, khi nào; gửi sang CloudWatch/S3 để query.
- **GCP Audit Logs:** Admin/Data Access logs cho Secret Manager API.
- **Correlation:** audit log phải nối với app log bằng `request_id`/`accessor` để trả lời "lần đọc này có phải từ deploy không?".
- **Giới hạn:** audit biết *đọc* secret, không biết secret *bị dùng* thế nào sau khi đã vào bộ nhớ app — phải kết hợp egress monitoring/secret scanning.

### 5.5 Anti-pattern inventory (code smell của secrets)

- Secret trong git (`.env`, `application-prod.yml`), trong Docker layer, trong CI log, trong tfstate (lesson 54), trong exception message/stacktrace, trong URL query string, trong frontend bundle.
- Shared secret "team dùng chung" — không truy vết được cá nhân (audit vô nghĩa).
- `SecretString` log ra console "cho debug" — bí mật chết vì một dòng `log.info`.

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 Envelope encryption & luồng đọc secret

```mermaid
flowchart LR
    A[App identity<br/>AppRole / IAM role] -->|request| B[Secret Manager<br/>Vault / AWS SM / GCP SM]
    B -->|decrypt DEK via| C[KMS<br/>KEK]
    B -->|DEK| D[Encrypted blob<br/>ciphertext]
    D -->|plaintext over TLS| A
    B --> E[Audit log<br/>who/when/what]
    style B fill:#1f6feb,color:#fff
    style E fill:#d29922,color:#000
```

### 6.2 Zero-downtime rotation — dual-credential sequence

```mermaid
sequenceDiagram
    participant P as Provider (DB/API)
    participant SM as Secret Manager
    participant C as Consumers (N pods)
    participant AU as Audit/Metrics
    Note over P: Tạo credential B (A vẫn sống)
    P->>SM: setSecret(version B, stage AWSPENDING)
    SM->>C: TTL hết → refresh (5 phút)
    C->>SM: getSecretValue → B
    AU->>AU: 100% traffic dùng B (verify)
    SM->>P: revoke A (stage AWSPREVIOUS)
    Note over SM: Giữ B 14 ngày → rollback nếu cần
```

### 6.3 Audit trail: từ thao tác đến bằng chứng

```mermaid
flowchart TB
    subgraph Vault-like
        R[request read secret] --> AD[audit device]
        AD --> F[file/syslog<br/>HMAC redacted]
        F --> SIEM[SIEM / query]
    end
    subgraph Cloud
        API[GetSecretValue] --> CT[CloudTrail event]
        CT --> S3[(S3 + Athena)]
    end
    SIEM --> Q["Q: ai đọc key X lúc 2h sáng?"]
    S3 --> Q
```

### 6.4 Anti-pattern vs pattern

```mermaid
flowchart LR
    subgraph BAD["Anti-pattern"]
        GIT[.env in git] --> APP1[App copy-paste<br/>forever key]
        APP1 --> LOG[log.info full config]
    end
    subgraph GOOD["Pattern"]
        ID[Identity<br/>IAM/AppRole] --> SM[Secret Manager<br/>TTL + version]
        SM --> APP2[App fail-closed<br/>refresh 5min]
        SM --> AU[Audit every read]
    end
```

---

## PART 7 — Real-World Engineering

### Case A — Fintech VN: "key chung 6 service"

- **Vấn đề:** 1 Stripe key static trong `.env` của 6 service; revoke = sửa 6 nơi trong đêm; không ai dám rotate — key sống 14 tháng.
- **Giải pháp:** đưa vào AWS Secrets Manager, mỗi service 1 IAM role chỉ đọc 1 secret; rotation Lambda theo lịch 90 ngày; dual-key window 24h.
- **Kết quả:** rotation đầu tiên chạy mà 0 incident; thời gian revoke khi nghi ngờ leak: "mất 14 tháng không dám" → 10 phút (đổi version + IAM).

### Case B — Startup over-engineering Vault

- **Vấn đề:** team 3 người tự host Vault cluster 3 nodes + Consul HA trước khi có product; 40% thời gian platform team cho seal/unseal/upgrade.
- **Quyết định Staff:** chuyển sang cloud managed (AWS SM) cho 90% secret; giữ Vault chỉ cho dynamic DB credentials khi thật sự cần.
- **Bài học:** self-managed Vault = cam kết vận hành như database production; chi phí đó phải lớn hơn lợi ích.

### Case C — Rotation gây outage

- **Vấn đề:** team rotate DB password theo schedule; 1 service cache password vĩnh viễn trong singleton — mất kết nối 40 phút sau rotation.
- **Fix:** mỗi consumer refresh ≤ TTL/2 của credential; có alert khi credential gần hết hạn; runbook "rotate = theo dõi 30 phút".

### Production checklist

- [ ] 0 secret trong git: pre-commit hook (gitleaks/trufflehog) + GitHub secret scanning bật
- [ ] Mỗi secret có `owner` + `rotation_days` metadata; alert khi > 90 ngày chưa rotate
- [ ] IAM least-privilege cho từng secret path (`Resource: arn:...:secret:payments/*`), không `*`
- [ ] Vault/SM audit log → SIEM; alert cho read bất thường (giờ lạ, IP lạ, burst)
- [ ] Fail-closed khi secret unavailable; alert `secret.refresh.failure`
- [ ] tfstate không còn plaintext secret (dẫn từ lesson 54) — chuyển sang secrets manager
- [ ] Runbook revoke trong < 15 phút đã drill ít nhất 1 lần/quý

---

## PART 8 — Failure Scenarios ("khi nào thì đau")

### 8.1 Secret trong git history

- Xóa file ≠ xóa lịch sử; fork/clone/backup/CI cache vẫn giữ.
- **Fix:** rotate là fix duy nhất đúng; history rewrite (filter-repo) chỉ giảm bề mặt, không thay thế rotation; secret scanning chặn từ đầu.

### 8.2 Vault sealed / mất unseal key

- Server sealed → mọi read/write fail → app fail-closed → downtime toàn hệ thống.
- **Fix:** auto-unseal (KMS/cloud), split key cho 3–5 người trưởng nhóm, drill unseal quarterly, HA ≥ 3 nodes.

### 8.3 Rotation về consumers đang cache

- Credential mới đã cấp nhưng app không refresh → connection bị revoke.
- **Fix:** refresh interval ≤ ½ TTL; dual-key window; rotation giữ hành chính + theo dõi; feature flag "hold rotation".

### 8.4 Secret sprawl & ghost secrets

- Hàng trăm secret không ai biết còn dùng không; rotation bị chặn vì "lỡ có gì".
- **Fix:** ownership tag bắt buộc, unused-secret report 30/60/90 ngày, xóa có chủ trương, cost review.

### 8.5 IAM quá rộng (`Resource: "*"`)

- Một app bị RCE → đọc được mọi secret công ty (blast radius toàn cục).
- **Fix:** policy per secret path, permissions boundary, SCP chặn cấp quyền đọc toàn cục.

### 8.6 Audit log đầy / audit fail

- Vault: audit device fail → **thao tác bị từ chối** (an toàn nhưng là outage); disk đầy → từ chối ghi → dừng cấp secret.
- **Fix:** quota/capacity cho audit volume, alert 70% disk, ship log ra remote streaming.

### 8.7 Fail-open khi mất secret manager

- App "giải cứu" bằng password mặc định `""` hoặc env var cũ → chạy với credential yếu mà không ai biết.
- **Fix:** fail-closed (như 3.4), circuit breaker + page on-call; "không có secret thì không chạy" là hành vi đúng.

### 8.8 Secret rò qua log/trace/exception

- `log.error("login failed", e)` chứa password; APM trace capture header `Authorization`.
- **Fix:** allowlist log field, mask pattern (`sk_live_*`, PEM), redaction ở library level, test log không chứa secret.

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — Vault self-managed vs Cloud Secret Manager

| Tiêu chí | Vault self-managed | AWS SM / GCP SM |
|---|---|---|
| **Quản trị** | bạn lo HA, seal, upgrade, backup | provider lo |
| **Cloud-agnostic** | ✓ | ✗ lock-in (multi-cloud cần adapter) |
| **Dynamic secrets / lease revoke** | ✓ mạnh | ✗ AWS SM chỉ rotation tĩnh; dynamic chỉ Vault |
| **Chi phí** | hạ tầng + người vận hành | trả theo secret + API call |
| **Audit** | audit device tích hợp | CloudTrail / Audit Logs |
| **Thời gian setup** | tuần (production) | giờ |
| **Phù hợp** | multi-cloud, dynamic creds, cần transit | team nhỏ, 1–2 cloud, cần rotation nhanh |

### Bảng 2 — AWS SM vs SSM Parameter Store vs GCP SM vs Vault (chức năng)

| | AWS Secrets Manager | SSM Parameter Store | GCP Secret Manager | Vault |
|---|---|---|---|---|
| **Rotation tự động** | ✓ Lambda schedule | ✗ | △ qua scheduler tự viết | ✓ dynamic / rotation API |
| **Version/rollback** | ✓ stages (CURRENT/PREVIOUS) | △ (overwrite) | ✓ version + alias | ✓ KV v2 versions |
| **Giá cho 1000 secret** | cao (per-secret/month) | thấp (free tier standard) | trung bình | hạ tầng |
| **Audit chi tiết** | CloudTrail | CloudTrail (ít hơn) | Audit Logs | audit device (HMAC) |
| **Cross-account/region** | ✓ resource policy / replica | ✗ IAM | ✓ replica | ✓ namespaces/roles |
| **Cross-platform** | ✗ | ✗ | ✗ | ✓ |

### Bảng 3 — Chiến lược rotation

| | Schedule-based (90 ngày) | Lease/dynamic (10 phút) | Never (static vĩnh viễn) |
|---|---|---|---|
| **Thời gian vô hiệu khi leak** | ≤ 90 ngày | ≤ TTL | vô hạn |
| **Chi phí vận hành** | trung bình (runbook + dual-key) | thấp (tự động) | 0 cho đến khi incident |
| **Rủi ro outage khi rotate** | có (nếu consumer cache) | rất thấp | 0 nhưng đó là ảo tưởng |
| **Truy vết được cá nhân** | ✗ chung key | ✓ credential theo lease/app | ✗ |
| **Phù hợp** | API key tĩnh, 3rd-party | DB, internal service | ✗ không bao giờ |

**Quy tắc ngón tay Staff:** nếu một secret không có owner + ngày rotate — nó đã là incident đang chờ xảy ra; nếu 1 service đọc > 10 secret — hãy xem lại design.

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 55.1 — "Vault trong 45 phút": KV v2 + policy + AppRole + audit (30–45 phút)

**Mục tiêu:** chạy Vault local, cấp quyền đúng, chứng minh audit hoạt động.

**Bước:**
```bash
mkdir vault-lab && cd vault-lab
vault server -dev -dev-root-token-id=root > vault.log 2>&1 &
export VAULT_ADDR='http://127.0.0.1:8200' VAULT_TOKEN=root

# 1) KV v2 + secret
vault secrets enable -path=payments kv-v2
vault kv put payments/stripe api_key="sk_test_lab"

# 2) Policy chỉ cho đọc payments/
cat > payments-read.hcl <<'EOF'
path "payments/data/*" { capabilities = ["read"] }
path "payments/metadata/*" { capabilities = ["list"] }
EOF
vault policy write payments-read payments-read.hcl

# 3) AppRole cho "payment-app"
vault auth enable approle
vault write auth/approle/role/payment-app \
  token_policies="payments-read" token_ttl=15m token_max_ttl=1h
ROLE_ID=$(vault read -field=role_id auth/approle/role/payment-app/role_id)
SECRET_ID=$(vault write -field=secret_id auth/approle/role/payment-app/secret-id)

# 4) Login bằng AppRole (không phải root token!)
vault write auth/approle/login role_id="$ROLE_ID" secret_id="$SECRET_ID"
# → set VAULT_TOKEN mới từ response, thử đọc payments/stripe → OK
# → thử vault kv put payments/x y → FAIL (permission denied)

# 5) Audit device + chứng minh tamper-evident
vault audit enable file file_path=$PWD/audit.log
vault kv get payments/stripe
grep -c '"type":"request"' audit.log   # > 0
grep -c 'sk_test_lab' audit.log        # = 0  (không lộ plaintext!)
```

**Acceptance criteria:**
- [ ] `vault kv get payments/stripe` bằng AppRole token trả về `sk_test_lab`
- [ ] Ghi (write) bằng AppRole token bị `permission denied`
- [ ] `audit.log` chứa request read nhưng `grep` plaintext secret = 0 kết quả
- [ ] Giải thích được vì sao response trong audit log là HMAC

### Lab 55.2 — "Rotation không downtime" với dual-credential (45–60 phút)

**Mục tiêu:** mô phỏng N consumers đang đọc secret, rotate credential mà 0 request lỗi.

**Bước 1 — mô phỏng secret + consumers:**
```bash
mkdir rotation-lab && cd rotation-lab

# "Secret store" = file versioned (mô phỏng AWSCURRENT/AWSPREVIOUS)
echo '{"password":"pass_A_2026"}' > secret.current.json
cp secret.current.json secret.previous.json

# Consumer script: đọc secret, giả lập DB connection test mỗi giây
cat > consumer.sh <<'EOF'
#!/bin/bash
# consumer.sh <id> — mô phỏng 1 pod refresh mỗi 5 giây
while true; do
  pw=$(python3 -c "import json;print(json.load(open('secret.current.json'))['password'])")
  # "kết nối DB" bằng password hiện tại — pass_A hoặc pass_B
  echo "$(date +%T) consumer-$1 using ${pw}"
  # Giả lập server CHỈ chấp nhận password "hiện hành" — khi rotate, server đổi theo
  server_pw=$(cat server_expected.txt)
  if [ "$pw" != "$server_pw" ]; then
    echo "$(date +%T) consumer-$1 AUTH FAILED" >> failures.log
  fi
  sleep 5
done
EOF
chmod +x consumer.sh
echo "pass_A_2026" > server_expected.txt
for i in 1 2 3; do ./consumer.sh $i & done
```

**Bước 2 — rotation có cửa sổ song song (zero-downtime):**
```bash
# Provider cho phép 2 password cùng lúc (giả lập bằng server_accepted.txt chứa 2 dòng)
printf 'pass_A_2026\npass_B_2026\n' > server_accepted.txt

# 1) Tạo B, đưa vào store nhưng consumers chưa switch
echo '{"password":"pass_B_2026"}' > secret.pending.json

# 2) Switch ATOMIC: đổi consumers sang B (mô phỏng refresh TTL)
cp secret.pending.json secret.current.json
sleep 12   # đủ 2–3 chu kỳ refresh của mỗi consumers
wc -l failures.log 2>/dev/null || echo "0 failures"

# 3) Chỉ SAU khi 0 failures — revoke A
echo "pass_B_2026" > server_expected.txt   # server ngừng chấp nhận A
grep -c "AUTH FAILED" failures.log || echo "0 failures after revoke A"
```

**Bước 3 — so sánh anti-pattern (rotate ngay, không song song):**
```bash
# Reset: server chỉ 1 password, rotate đột ngột → consumers cache pass_A
# Chạy lại với server_expected.txt đổi ngay khi secret đổi, sleep 30
# → quan sát failures.log > 0 — đây là incident của Case C
```

**Acceptance criteria:**
- [ ] Với dual-credential window: `failures.log` = 0 dòng sau toàn bộ rotation
- [ ] Với rotate đột ngột (anti-pattern): `failures.log` > 0 — giải thích tại sao
- [ ] Vẽ được timeline 4 bước: create B → consumers refresh → verify → revoke A
- [ ] Cho biết refresh interval nên ≤ bao nhiêu so với credential TTL (≤ ½)

### Lab 55.3 (tùy chọn, stretch) — Java/Spring Boot đọc secret fail-closed với LocalStack

```bash
docker run -d --name localstack -p 4566:4566 \
  -e SERVICES=secretsmanager,ssm localstack/localstack:latest

aws --endpoint-url http://localhost:4566 secretsmanager create-secret \
  --name payments/db --secret-string '{"password":"lab_pass"}'

# Chạy SecretLoader (PART 3.4) với endpoint override:
# System.setProperty("aws.secretsmanager.endpoint", "http://localhost:4566");
# → assert: require("password") = "lab_pass"
# → tắt localstack → assert: refresh giữ cache cũ + counter tăng, KHÔNG fallback chuỗi rỗng
```

**Acceptance:**
- [ ] `require("password")` trả đúng giá trị khi SM online
- [ ] Khi SM down: không ném exception ra ngoài traffic, cache cũ được dùng, metric `secret.refresh.failure` tăng
- [ ] Không có nhánh code nào trả `""`/`null`/default password

---

## PART 11 — Staff Engineer Perspective

### 11.1 Secret là danh tính (identity), không phải kho đồ

- Quản lý secret như quản lý *ai được làm gì*, không phải như quản lý file.
- Mỗi service 1 identity (IAM role/AppRole), mỗi identity đọc đúng 1 tập secret → audit trả lời được cá nhân.

### 11.2 Rotation nên là SLO, không phải "việc hàng quý"

- Đề xuất SLA: *100% secret production có owner + rotation_days ≤ 90; TTR revoke khi nghi ngờ leak ≤ 15 phút.*
- Metric: `% secret > 90 ngày`, `median time-to-revoke`, `rotation failure rate`.
- Incident review luôn hỏi: "vì sao secret này sống lâu hơn policy?"

### 11.3 Khi nào KHÔNG cần Vault self-managed

- Đội < 10 người, 1 cloud → cloud SM; dynamic DB creds mới là lúc cân nhắc Vault.
- "Chúng ta sẽ chạy Vault" là cam kết vận hành như production database (backup, upgrade, drill unseal).
- Tương tự bài 54: abstraction (vault cluster) có chi phí — phải tương xứng team size.

### 11.4 Migrating khỏi ".env culture"

- Lộ trình 4 bước: (1) inventory + owner, (2) move vào SM nhưng vẫn đọc song song, (3) revoke key cũ, (4) chặn ghi lại bằng pre-commit + policy.
- Không big-bang: song song 2 tuần, đo lỗi, rồi mới cắt.

### 11.5 Compliance là hệ quả, không phải mục đích

- PCI-DSS/ISO 27001 yêu cầu "không dùng chung secret, có audit, rotate định kỳ" — làm đúng nguyên tắc (PART 4) thì compliance là đầu ra tự nhiên.
- Đừng mua tool để "đạt compliance" khi vẫn commit `.env` — auditor sẽ hỏi bằng chứng đọc log, không hỏi mua gói nào.

### 11.6 Nối lesson 54 & 56

- **← 54:** tfstate đã dọn sạch secret; CI/CD OIDC không còn access key static; secret giờ nằm ở SM/Vault.
- **→ 56:** Kafka SASL password, Flink checkpoint credentials cũng là secret — dùng đúng pattern rotation dual-key; stream job phải refresh credential mà không restart toàn cluster (nối với consumer refresh của Lab 55.2).

### 11.7 Case study đa-team: Chuẩn hóa secrets tại NovaPay trước PCI-DSS audit

**Scenario** (mô phỏng, số liệu minh hoạ): NovaPay — fintech payments Series B, 150 kỹ sư, 8 team, ~$40M GMV/tháng. Audit PCI-DSS Q2 cách **10 tuần**. Hiện trạng: **340 secrets production** — 45% trong `.env` đã commit vào git, 30% nằm trong CI variables plaintext, chỉ 25% trong AWS SM. Tuần trước: DB password leak vào Slack channel 200 người → incident SEV-2, **6 giờ rotation thủ công**. Đây là quyết định Principal-level: 1) audit fail = penalty + mất contract; 2) đụng 5 team với deadline khác nhau; 3) sai cả hai hướng đều đắt — quá chậm = fail audit, quá nhanh = outage payments.

**5 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|---|---|---|
| **Payments / Checkout** | 18 eng | Ship "one-click refund" Q2 — feature worth **$80K/tháng**; không muốn migration block release |
| **Platform / Infra** | 10 eng | Muốn Vault self-managed cho dynamic DB creds; nhưng không approve thêm 1 FTE ops ngay |
| **Security / Compliance** | 4 eng + CISO | PCI audit còn 10 tuần — mọi secret phải có owner + rotation evidence trong 8 tuần |
| **Data / ML** | 8 eng | 12 DB credentials tĩnh đang chạy Airflow; sợ dynamic creds breaking pipeline đêm |
| **Finance** | — | Budget Q2 đã chốt; không approve license/headcount mới |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Nền tảng | Platform: Vault self-managed (dynamic creds, multi-cloud) | Finance: AWS SM — đã có, $0 license mới | Chưa ai quantify **chi phí status quo** (incident + audit risk) |
| Timeline | Compliance: big-bang xong trước audit tuần 10 | Payments: không freeze release Q2 | Deadline compliance vs deadline feature — cả hai đều "đúng" |
| Dynamic DB creds | Platform: 12 creds phải dynamic, revoke theo lease | Data: không đụng pipeline Airflow đang chạy | Chưa pilot → mỗi side extrapolate từ nỗi sợ khác nhau |
| Ai trả tiền ops | Platform: cần 0.5 FTE cho Vault | Các team: "platform là chung, sao platform tự decide" | Chưa có cost allocation model → mọi số đều cảm tính |

**Cách resolve — 6 bước, Principal làm decider-facilitator:**

1. **Classify:** one-way door (rotate payments creds không revert được nếu consumers hỏng) + multi-team + deadline cứng → RFC bắt buộc, Principal facilitate (không phải team nào tự chốt).
2. **Tách quyết định theo reversibility** — bước phá deadlock:
   - (a) **Hygiene ngay** — inventory + tag owner + revoke secret đã leak: reversible, làm trong **tuần 1**, không cần RFC;
   - (b) **Nền tảng static secrets** — AWS SM (Finance thắng: $0 mới, đủ bằng chứng audit cho static);
   - (c) **Dynamic DB creds** — pilot Vault cho **3 creds non-critical** trước; full roll-out Q3 nếu pilot pass (Data được pilot chứng minh, không bị ép big-bang);
   - (d) **One-click refund** — Payments giữ nguyên schedule, không freeze.

   Gộp 4 quyết định có reversibility khác nhau thành 1 = deadlock (bài học L44). Tách ra: mỗi team thắng ở phần việc của mình.
3. **Consultation bắt buộc với team sẽ MẤT lợi ích:** Data (dynamic creds) + Payments (timeline) — devil's advocate rẻ nhất; 1 tiếng/team.
4. **Agree tiêu chí TRƯỚC khi chấm điểm** (chống reverse-engineer kết quả): Audit readiness 35% · TCO 3 năm 25% · Migration risk 20% · Team velocity 15% · Exit cost 5%.
5. **Chấm điểm + phân tích tài chính** (bảng TCO/sensitivity ở 11.8) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Decision record + revisit + kill criteria:** AWS SM cho static, Vault pilot 3 creds Q3; revisit sau audit; kill criteria: pilot error rate vượt 0.5% HOẶC chi phí Vault vượt $4K/tháng → tự động mở lại quyết định nền tảng.

**Kết quả (mô phỏng, 10 tuần):**

- Audit PCI-DSS: **0 findings** về secrets (baseline trước migration: **14 findings**).
- 340 secrets → **100% có owner + tag + rotation_days ≤ 90**; 156 secrets nằm trong git history đã rotate + repo scan bằng gitleaks.
- Incident SEV-2 liên quan secret: **3/tháng → 0.3/tháng (−90%)**; median time-to-revoke: **6 giờ → 11 phút**.
- One-click refund ship đúng **tuần 8** — 0 delay (Payments đạt mục tiêu).
- Vault pilot: 3 creds, **0 outage**, rotation tự động 15 phút (baseline: 90 ngày tay) — Data chấp nhận pilot thành công, roll-out Q3.

**Bài học cho Principal:**

- Deadlock thường không do team "cứng đầu" mà do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra.
- Deadline audit là **gương đếm ngược** — biến nó thành CoD định lượng (11.8) để ưu tiên đúng, thay vì panic big-bang làm sập payments.
- Đừng chọn nền tảng vì "đúng nhất" — chọn vì **fit team size + deadline + điều kiện pilot** (nối 11.3: abstraction có chi phí, phải tương xứng).

### 11.8 Phân tích định lượng: TCO · ROI · Cost of delay · Org metrics

Quyết định đa-team không thể defend bằng "theo em là ổn" — cần **con số chịu được tranh luận**. Số liệu NovaPay (mô phỏng; giả định publicize: loaded **$100/giờ**, SRE fully-loaded **$165K/năm**, 1 incident secret = **$8K** rotation labor + downtime, audit fail = **$210K** (fine $90K + remediation $120K), audit lặp mỗi 12 tháng):

**Bước 1 — TCO 3 năm cho 3 phương án:**

| Hạng mục (3 năm) | A: Status quo .env | B: AWS SM — **đã chọn** | C: Vault self-managed big-bang |
|---|---|---|---|
| Migration labor | — | 120h = $12K | 320h = $32K |
| Infra / license | $0 | $0 (đã có) | Vault OSS 3 node + backup = $86K ($2.4K/tháng) |
| Ops (FTE) | 0.15 firefighting = $74K | 0.25 = $124K | 0.75 = $371K |
| Secret incidents | 2.0/tháng = $576K | 0.8/tháng = $230K | 0.3/tháng = $86K |
| Audit risk (3 chu kỳ × prob × $210K) | 55% = $347K | 12% = $76K | 5% = $32K |
| Velocity tax (friction + learning curve) | $150K | $40K | $60K |
| **TCO 3 năm** | **≈ $1.15M** | **≈ $482K** ✓ | **≈ $667K** |

**Bước 2 — Sensitivity:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A | B | C | Winner |
|---|---|---|---|---|
| Base case | $1.15M | $482K | $667K | B (+$185K) |
| Vault ops chỉ cần 0.5 FTE | $1.15M | $482K | $544K | B — C vẫn thua |
| Audit fail cost = $500K (mất contract) | $1.63M | $586K | $710K | B — nhưng cushion thu hẹp |
| Incident rate ×2 (leak-prone hơn) | $1.72M | $713K | $754K | B — cờ vàng, cả hai đều đau |
| Incident ×2 **VA** audit fail = $500K | $2.20M | $817K | **$797K** | **C** — điểm break của quyết định |

**Break-even:** C chỉ thắng B khi **CẢ hai** biến số xấu cùng lúc (incident rate ×2 VA audit fail cost ≥ $500K). Kết luận đưa vào decision record: *"B robust với sai lệch đơn lẻ; revisit nếu incident rate không < 0.5/tháng sau 6 tháng HOẶC audit fail cost vượt $500K."*

**Bước 3 — Cost of delay (mỗi tuần KHÔNG quyết định):**

| Thành phần CoD/tuần | Số tiền | Cách tính |
|---|---|---|
| Burn từ secret incident còn xảy ra | **$4,000** | 0.5 incident/tuần × $8K (status quo rate) |
| Velocity tax (status quo friction) | **$960** | $150K ÷ 156 tuần |
| **Tổng CoD linear** | **≈ $5,000/tuần** | Confidence: medium — hai thành phần đều là ước lượng đã publicize |
| *Audit — step function, không linear* | **−$210K nếu trễ** | Migration cần 8 tuần, audit ở tuần 10 → buffer 2 tuần; trễ > 2 tuần = fail |

**Điều CoD giải thích:**

- Consultation 5 team × 1h × $100 = **$500** = 10% CoD của 1 tuần — *tham vấn là khoản đầu tư rẻ nhất trong quyết định này*.
- RFC trôi 3 tuần không chốt vì thiếu decider → vượt buffer 2 tuần → step −$210K = *lỗi process, không phải lỗi kỹ thuật*. Đó là lý do decision record có timebox 5 ngày (Template B ở 11.9).

**Bước 4 — ROI của chính chương trình secrets (Principal defend "tại sao tốn giờ"):**

| Thành phần (per năm) | Ước tính | Giả định |
|---|---|---|
| **Chi phí:** ops + migration amortized | −$45K | 0.25 FTE = $41K + $12K ÷ 3 năm |
| **Tránh incident:** 2.0 → 0.8/tháng | +$115K | 1.2 incident × $8K × 12 tháng |
| **Tránh audit risk:** 55% → 12% | +$90K | ($347K − $76K) ÷ 3 năm |
| **Velocity:** bớt friction secret | +$37K | ($150K − $40K) ÷ 3 năm |
| **Net benefit / ROI** | **+$197K/năm · ROI ≈ 5.4×** | Payback ≈ 2.2 tháng |

> **Nguyên tắc phân tích tài chính ở cấp Principal:** Con số không chứng minh quyết định *đúng* — chúng chứng minh quyết định *robust trước sai lệch*. Luôn publicize: (1) bảng giả định, (2) sensitivity table, (3) break-even point, (4) revisit date. Cùng khung với **lesson 44 (ADR)** và **lesson 49 (Tech Debt ROI)**: TCO → sensitivity → break-even → kill criteria.

**Bước 5 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

| Metric | Baseline | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **% secret có owner + rotation ≤ 90 ngày** | 25% | 100% | **97%** | SM tags + cron audit hàng tuần |
| **Median time-to-revoke** khi nghi ngờ leak | 6 giờ | ≤ 15 phút | **11 phút** | Incident timeline |
| **Secret-related SEV-2/tháng** | 3 | ≤ 0.5 | **0.3** | Incident tracker |
| **Số secret trong git history** (đã rotate) | 156 | 0 | **0** | gitleaks scan CI |
| **% DB creds dùng dynamic/lease** | 0% | 30% (pilot) | **33%** | Vault lease metrics |
| **PCI findings về secrets** | 14 | 0 | **0** | Audit report |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff duy trì; **Principal review trong architecture review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Chống gaming:** không thưởng theo *số lượng* secret đã rotate (khuyến khích rotate rác) — thưởng theo incident ↓ và TTR ↓. Chất lượng đo bằng *audit findings ↓*, không bằng độ dài policy.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số liệu để so sánh thì chỉ là lịch hẹn cảm tính.

### 11.9 Templates cho Principal: Design doc 1 trang · RFC checklist · Decision framework

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay cho mọi quyết định secrets.

**Template A — Secrets Design Doc 1 trang** (≤ 600 từ; vượt = chưa đủ chín, phải cắt chứ không được thêm trang):

```
SECRETS DESIGN DOC — 1 TRANG (≤ 600 từ)
────────────────────────────────────────────────────────
TITLE        · Status: Draft/Review/Accepted · Deciders: [...] · Date

1. PROBLEM         2–3 câu. BẮT BUỘC có con số:
                   N secrets, X% trong git, Y% không owner,
                   CoD = $Z/tuần (hoặc step: audit fail = $X).
2. GOALS           3–5 bullet, đo được
                   (100% owner, TTR ≤ 15 phút, 0 findings).
   NON-GOALS       2–3 bullet — quan trọng hơn GOALS,
                   ngăn scope creep (VD: không migrate staging).
3. OPTIONS         ĐÚNG 3. Mỗi option: 1 câu mô tả +
                   1 strength + 1 weakness + TCO 3 năm.
4. RECOMMENDATION  Option thắng + bảng tiêu chí weighted
                   (tiêu chí phải đã agree với stakeholders).
5. CONSEQUENCES    Positive / Negative / Neutral —
                   trung thực, không PR hóa quyết định.
6. METRICS         2–3 số theo dõi sau khi ship.
   REVISIT DATE    Ngày xem lại + KILL CRITERIA
                   (điều kiện đảo ngược quyết định).
7. REFERENCES      Link RFC, dashboard, spreadsheet TCO.
────────────────────────────────────────────────────────
Quy tắc: gửi pre-read ≥ 24h trước meeting.
         Meeting 30 phút — không đọc doc trong meeting.
```

**Template B — RFC checklist cho secrets migration** (multi-team, one-way door; tick hết mới gửi review):

```
SECRETS RFC CHECKLIST — trước khi gửi review
□ Problem statement có cost of delay định lượng
  (mỗi tuần trì hoãn = mất bao nhiêu; step function
  audit nếu có deadline compliance)
□ Inventory đầy đủ: N secret, % trong git history,
  % không owner, % dùng chung — baseline trước khi bàn
□ ≥ 3 options THẬT sự khác nhau — không phải
  1 real option + 2 strawman
□ Mỗi option có: TCO 3 năm + reversibility + rollback plan
□ Dual-credential window plan cho MỖI secret cần rotate
  (tạo B → verify 100% traffic dùng B → revoke A →
  giữ A làm rollback 1–2 tuần — xem Lab 55.2)
□ Stakeholder map: affected / consulted / informed —
  đã identify đủ chưa?
□ Đã review với ít nhất 1 team sẽ MẤT lợi ích
  (anti-chamberlain: không chỉ hỏi fan club —
  Data/Payments ở case NovaPay)
□ Compliance mapping: PCI-DSS Req 3.4 / 8.x evidence path
□ Migration plan song song ≥ 2 tuần trước khi cut
  (không big-bang — xem 11.4)
□ Success metrics + revisit date + kill criteria
□ Review window: 5 ngày làm việc;
  silence = dissent, KHÔNG phải approve
□ Decision log entry nháp sẵn — chỉ chờ gõ ngày chốt
```

**Template C — Secrets Platform Decision Framework** (khung lặp lại cho mọi quyết định nền tảng secrets):

```
SECRETS PLATFORM DECISION LADDER — 6 bước
────────────────────────────────────────────────────────
1. CLASSIFY   Compliance deadline? Multi-cloud? Cần dynamic
              creds? → xác định process (ADR / RFC).
2. COUNT      Inventory: N secret, % git, % không owner,
              incident rate/tháng → CoD định lượng.
              Chưa inventory xong = CHƯA được chọn nền tảng.
3. GATHER     Consultation matrix: ai phải AGREE,
              ai phải CONSULT, ai chỉ cần INFORM.
              Bắt buộc gặp team sẽ MẤT lợi ích.
4. EVALUATE   Agree tiêu chí + trọng số TRƯỚC,
              rồi mới chấm điểm → TCO 3 năm → sensitivity.
5. DECIDE     Tách quyết định theo reversibility
              (hygiene / static platform / dynamic creds);
              decider chốt timebox; decision record 48 giờ.
6. REVISIT    Metrics + revisit date + kill criteria.
              Không revisit = quyết định tự thành nợ kỹ thuật.
────────────────────────────────────────────────────────
Quy tắc chọn nhanh (sau bước 2):
  Đội < 10 người · 1 cloud · 0 dynamic creds  → cloud SM
  Multi-cloud + dynamic DB creds + regulated    → cân nhắc Vault
  Chưa có inventory + owner                     → đừng chọn gì
```

**Khi nào dùng artifact nào:**

| Phân loại quyết định secrets | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Two-way · 1 team (rotate 1 secret, revoke leaked key) | Runbook + ticket | 1 ngày | Tech Lead |
| Two-way · nhiều team (đổi tag convention, pre-commit hook) | ADR nửa trang + RFC-lite | 3–5 ngày | Staff Engineer |
| One-way · 1 team (chuyển 1 service sang SM) | Design doc 1 trang + dual-key plan | 1 tuần | Staff + affected lead |
| One-way · nhiều team (chọn nền tảng, migrate 340 secrets) | Design doc + RFC checklist + TCO/sensitivity + decision record | 2–3 tuần (review window 5 ngày) | Principal (facilitator) |

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** Phân biệt secret, config, credential, token; nêu 4 tính chất của secret tốt.

**Câu 2:** Vault KV v2 khác KV v1 ở điểm gì quan trọng cho việc rotation và rollback?

**Câu 3:** Trong dual-credential rotation, tại sao phải verify 100% traffic đã dùng credential B *trước khi* revoke A?

**Câu 4:** Audit log của Vault vì sao không chứa plaintext secret, và điều đó ảnh hưởng thế nào khi điều tra incident?

**Câu 5:** AWS Secrets Manager và SSM Parameter Store khác nhau ở 3 điểm nào quan trọng nhất khi chọn nền tảng?

### Câu hỏi tình huống (3 câu)

**Câu 6:** 23h đêm, hệ thống báo `secret.refresh.failure` burst; app đang giữ cache cũ 7 phút nữa sẽ hết hạn. Bạn chẩn đoán từng bước và quyết định giữ/rotate/revoke ra sao?

**Câu 7:** Một đồng nghiệp gửi file `application-prod.yml` chứa DB password vào Slack "chỉ mình mình xem". Lập kế hoạch ứng phó 24 giờ đầu: containment, rotation, audit, root-cause, chống tái diễn.

**Câu 8:** Bạn mới về team, phát hiện 300 secrets trong AWS SM nhưng không có tag owner, 40 cái chưa rotate từ 14 tháng. Thiết kế chương trình làm sạch (inventory → owner → rotate → chặn tái diễn) với ưu tiên và metric.

### Câu hỏi phân tích (2 câu)

**Câu 9:** Phân tích: vì sao "đã bật encryption at rest" không có nghĩa là secret được quản lý tốt? Đưa ra tối thiểu 4 kịch bản encryption on nhưng vẫn leak.

**Câu 10:** So sánh dài hơn: cho team 12 người đa cloud (AWS + GCP), cần dynamic DB credentials và audit tập trung — bạn chọn Vault self-managed, 2 cloud SM song song, hay hybrid? Trình bày kiến trúc, ranh giới trách nhiệm và chi phí vận hành bạn chấp nhận.

### Câu hỏi mở Staff (1 câu)

**Câu 11:** Thiết kế chính sách secrets cho công ty 200 kỹ sư: ngưỡng rotation mặc định theo loại secret (API key tĩnh, DB, signing key, session key), cơ chế phê duyệt exception, các metric/dashboard và ngưỡng cảnh báo bạn sẽ đưa vào sprint đầu tiên.

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** 4 tính chất của secret tốt?
- **A:** Không nằm nơi ai cũng đọc được (git/log/tfstate); có TTL + chủ sở hữu rotation; cấp phát theo yêu cầu với least privilege; mọi truy cập để lại audit.

**Flashcard 2:**
- **Q:** Envelope encryption (DEK/KEK) hoạt động thế nào?
- **A:** DEK mã hóa secret, KMS (KEK) mã hóa DEK → đổi master key chỉ re-encrypt DEK, không rotate từng secret tay.

**Flashcard 3:**
- **Q:** Dual-credential window gồm những bước?
- **A:** Tạo B song song → đưa vào store → consumers refresh → verify 0 lỗi/100% dùng B → revoke A → giữ A làm rollback 1–2 tuần.

**Flashcard 4:**
- **Q:** Vault lease là gì, liên hệ gì với rotation?
- **A:** Lease = thời hạn sống của secret/token do Vault theo dõi; hết hạn tự revoke → "rotation" trở thành cấp mới, TTR ≤ TTL.

**Flashcard 5:**
- **Q:** Vault audit device ghi gì, không ghi gì?
- **A:** Ghi request/response đã HMAC (tamper-evident), KHÔNG ghi plaintext; audit fail → Vault từ chối thao tác (secure fail-closed).

**Flashcard 6:**
- **Q:** Fail-closed vs fail-open khi secret manager down?
- **A:** Fail-closed: giữ cache cũ + alert, không fallback default (đúng); fail-open: chạy với password rỗng/mặc định (incident tiềm ẩn).

**Flashcard 7:**
- **Q:** AWS SM khác SSM Parameter Store thế nào cho rotation?
- **A:** SM có rotation Lambda theo schedule + version stages; Parameter Store rẻ hơn nhưng không tự động rotation, chỉ overwrite.

**Flashcard 8:**
- **Q:** Vì sao "xóa .env khỏi git" không fix được leak?
- **A:** History/fork/backup/CI cache vẫn chứa key → fix duy nhất đúng là rotate/revoke; history rewrite chỉ giảm bề mặt.

**Flashcard 9:**
- **Q:** Tại sao refresh interval nên ≤ ½ credential TTL?
- **A:** Đảm bảo ít nhất 1 chu kỳ refresh thành công trước khi credential cũ bị revoke → chống outage rotation (Lab 55.2).

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **Secret ≠ config:** secret cho quyền hành động — nó cần identity-based access, TTL và audit, không phải một dòng trong `.env`.
2. **Vault = secrets có luật:** mount + policy deny-by-default + AppRole + lease + audit HMAC; cloud SM = rotation managed nhưng ít linh hoạt; chọn theo team size, không theo hype.
3. **Zero-downtime rotation là quy trình 4 bước có cửa sổ song song** — không bao giờ revoke trước khi verify consumers đã switch.
4. **Audit trail trả lời được 4 câu hỏi:** ai, đọc gì, khi nào, từ đâu — nhưng audit đọc ≠ audit dùng, phải ghép với log app và egress monitoring.
5. **Chính sách > công cụ:** owner + rotation_days + pre-commit scanning + fail-closed + drill revoke < 15 phút — thiếu chính sách thì mua tool nào cũng leak.

### Completion criteria (đánh giá đạt)

- [ ] Chạy được Vault dev + KV v2 + AppRole + audit device, chứng minh bằng grep (0 plaintext trong audit log)
- [ ] Hoàn thành Lab 55.2: rotation dual-credential với 0 failures, giải thích được anti-pattern rotate đột ngột
- [ ] Viết/vận hành được SecretLoader fail-closed (Java) hoặc readSecret fail-closed (Node), nêu rõ vì sao không fallback
- [ ] Chọn đúng nền tảng cho 3 tình huống given (small startup AWS-only / multi-cloud dynamic creds / regulated với audit SIEM)
- [ ] Trả lời được câu 6–8 (incident rạng sáng, leak trên Slack, 300 ghost secrets) không cần tài liệu
- [ ] Nêu 3 lỗi nghiêm trọng nhất của secret management và biện pháp phòng ngừa tương ứng

### Chuẩn bị sang lesson_56 (Stream Processing with Kafka Streams & Flink)

- Kafka SASL/JAAS password, Flink state backend credentials = secret cần rotation dual-key
- Stream job phải đổi credential không restart toàn cluster (refresh như Lab 55.2)
- Checkpoint/object storage credentials nên lấy từ SM/Vault, không hardcode trong job jar

---

**Hết Lesson 55.**
