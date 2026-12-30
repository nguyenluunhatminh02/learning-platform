# Answer Key — Lesson 54: Terraform IaC — State, Modules, Drift & Workspaces

> Instructor-only. Dùng để chấm PART 12 (11 câu), Lab PART 10 (3 lab + rubric), và tự kiểm flashcards.
> Không sửa HTML bài học; file này là đáp án đi kèm.

---

## PART 12 — Đáp án Knowledge Assessment (11 câu)

### A. Câu ngắn (5 câu)

**Câu 1 — Các phần chính của state file; vai trò của `serial`/`lineage`:**
*Đáp án mẫu:*
- **Các phần chính** (PART 5.1): `version` (format version), `terraform_version`, `serial`, `lineage`, `outputs` (giá trị output gồm value + type), `resources` (mảng managed/data resource, mỗi cái có `mode`, `type`, `name`, `provider`, `instances[]` với `schema_version` + `attributes`).
- **`serial`**: số nguyên tăng mỗi lần state được ghi — dùng phát hiện **write conflict**: client A đọc state khi serial=14, client B ghi trước (serial=15), A ghi sau bị reject vì serial cũ → tránh ghi đè lẫn nhau.
- **`lineage`**: UUID cố định của state file — state mới hoàn toàn có lineage khác; nếu lineage thay đổi nghĩa là state bị **thay thế ngoài luồng** (bị ghi đè/replace bất thường) → cảnh báo.

**Câu 2 — Phân biệt config drift và state drift; biểu hiện trong `terraform plan`:**
*Đáp án mẫu:*
- **Config drift**: code (HCL) thay đổi nhưng chưa apply → state cũ ≠ desired state mới. Trong plan: Terraform hiện diff `# code → # state` với thay đổi **1 to change / destroy+create** theo logic config (ví dụ đổi `length = 2` → `3` plan muốn update resource).
- **State drift**: infra thực tế thay đổi ngoài Terraform (tay, console, tool khác) → state cũ ≠ cloud thực tế. Trong plan: sau refresh, Terraform phát hiện resource thực tế không khớp state (ví dụ file bị `rm` → plan hiện **1 to add** vì state vẫn tin file tồn tại; subnet bị tạo tay → hiện resource ngoài state cần import, hoặc attribute lệch).
- **Khác biệt cốt lõi**: config drift là *desired ≠ remembered* (fix bằng `apply`); state drift là *remembered ≠ real* (fix bằng `apply` recreate, `import` adopt, hoặc `refresh` — nhưng refresh có thể **mask** drift thay vì fix).

**Câu 3 — `terraform state rm` khác `terraform destroy` thế nào; khi nào dùng:**
*Đáp án mẫu:*
- **`terraform state rm`**: chỉ **xóa entry khỏi state**, KHÔNG đụng infra thực tế — resource vẫn chạy/ tồn tại nhưng Terraform không quản lý nữa. Dùng khi: tách resource ra khỏi quản lý (giữ chạy), dọn state trước khi adopt bằng cách khác, tránh destroy nhầm.
- **`terraform destroy`**: **xóa cả resource thật** trên cloud (và xóa khỏi state). Dùng khi: muốn kết thúc đời resource, môi trường temporary, test.
- **Khi nào dùng**: muốn giữ infra + ngừng quản lý → `state rm`; muốn xóa infra thật → `destroy`; thao tác `state rm`/`import` nguy hiểm → cần 2 người review, test trên dev trước, backup state (`terraform state pull`) trước khi thao tác.

**Câu 4 — Workspaces chia sẻ / không chia sẻ gì giữa dev và prod:**
*Đáp án mẫu:*
- **Chia sẻ**: 1 bộ code HCL, backend (cùng S3 bucket — chỉ khác key `env:/dev/...` vs `env:/prod/...`), credentials (cùng AWS account), variable files (cùng `.tfvars`), provider config.
- **Không chia sẻ**: **state file** (mỗi workspace 1 state riêng, tách biệt hoàn toàn); giá trị `terraform.workspace` (dùng để switch config trong code).
- **Rủi ro**: vì credentials/backend/`.tfvars` dùng chung → developer select nhầm workspace có thể apply code dev lên state prod. Workspace cách ly ở tầng **state**, không phải tầng access hay code.

**Câu 5 — Vì sao production backend cần cả encryption + versioning + locking; thiếu từng cái sẽ ra sao:**
*Đáp án mẫu:*
- **Encryption**: state chứa plaintext nhiều secret (RDS password, API key) → thiếu thì state bucket bị leak = lộ toàn bộ secret. Dùng SSE-S3/SSE-KMS + IAM restrict `s3:GetObject`.
- **Versioning**: state ghi overwrite liên tục; corrupt/apply sai thì cần rollback → thiếu thì mất state = Terraform mất khả năng nhận biết tài sản, phải import lại thủ công hoặc destroy+apply (mất downtime/data).
- **Locking (DynamoDB)**: nhiều người apply đồng thời ghi đè state → resource thừa/thiếu như "14 EC2 ma" → thiếu thì apply đồng thời corrupt state, plan clean nhưng thực tế cháy tiền.
- **Tổng thể**: encryption bảo vệ *nội dung*, versioning bảo vệ *lịch sử*, locking bảo vệ *tính toàn vẹn khi ghi đồng thời* — thiếu cái nào cũng có một lỗ hổng riêng (leak / mất không recover được / ghi đè lẫn nhau).

### B. Câu tình huống (3 câu)

**Câu 6 — `Error: Error acquiring the state lock`: chẩn đoán và xử lý từng bước (kèm lock "zombie"):**
*Đáp án mẫu — quy trình:*
1. **Đọc kỹ error message** — Terraform in kèm **`LOCK_ID`** và thông tin ai giữ lock (OperationInfo: machine, user, thời gian tạo lock). Ghi lại LOCK_ID.
2. **Xác định lock có "sống" không**: hỏi/check xem apply tương ứng còn chạy không (CI job còn active? đồng nghiệp còn terminal đang apply?). Nếu apply vẫn chạy → **không force-unlock**; chờ apply kia hoàn thành rồi retry.
3. **Nếu apply kia đã chết/crash** (terminal đóng, CI bị kill giữa chừng) → lock là "zombie": dùng `terraform force-unlock <LOCK_ID>`.
4. **Verify sau unlock**: `terraform plan` chạy được, state nhất quán (so `serial` trước/sau, kiểm tra không có resource "thừa").
5. **Chống tái diễn**: bật DynamoDB lock đúng (conditional PutItem), CI apply có timeout + cleanup lock, cảnh báo khi lock > N phút (job treo).
- **Cảnh báo**: `force-unlock` khi apply vẫn chạy → 2 client cùng ghi → corrupt state (PART 5.2).

**Câu 7 — 2 EKS cluster tạo tay, đưa vào quản lý không đụng service đang chạy:**
*Đáp án mẫu — import path + verification + rollback:*
1. **Bước 0 — chuẩn bị**: backup state (`terraform state pull > backup.json`); không `destroy` gì cả; tạo branch riêng cho thay đổi.
2. **Viết code match thực tế**: tạo resource `aws_eks_cluster` trong HCL với attribute **khớp 100%** với cluster thật (name, version, role ARN, vpc config, subnet ids...) — dùng `aws eks describe-cluster` lấy giá trị thật.
3. **Import**: `terraform import 'aws_eks_cluster.main[0]' <cluster-name>` (hoặc import block Terraform ≥1.5) cho từng cluster. **Không apply ngay.**
4. **Verification**: `terraform plan` — đọc kỹ diff. Mong đợi: plan gần "No changes"; nếu có diff → sửa code cho khớp thực tế (đừng apply diff lớn vì có thể replace cluster!). `terraform state list` xác nhận cluster đã vào state.
5. **Apply có kiểm soát**: chỉ apply khi plan gần sạch; dùng `terraform plan -out=tfplan` rồi review plan file trước khi apply.
6. **Rollback**: nếu plan/apply gây thay đổi không mong muốn → `terraform state rm` (đưa ra khỏi state, cluster vẫn chạy) + khôi phục state từ `backup.json` bằng `terraform state push`; infra thật không bị đụng vì không destroy.
7. **Chống tái diễn**: đưa vào pipeline, SCP chặn tạo EKS ngoài Terraform, drift job hàng đêm.

**Câu 8 — 4 env trong 1 workspace, dev apply nhầm staging lên prod — thiết kế lại cách ly + trade-off:**
*Đáp án mẫu:*
- **Chẩn đoán gốc**: workspace chỉ cách ly state, không cách lý credentials/backend key namespace/.tfvars → chọn nhầm workspace = apply code sai lên state prod.
- **Thiết kế lại (đa lớp)**:
  1. **Tách backend config per env**: `terraform init -backend-config=env/prod.hcl` (bucket/key riêng, hoặc key namespace khác hẳn) — prod có backend riêng.
  2. **Tách directory**: `env/dev/`, `env/staging/`, `env/prod/` trong cùng repo — mỗi env 1 cấu hình riêng, prod có instance size/region/compliance khác hẳn (Bảng 2 PART 9).
  3. **Prod tách repo** nếu cần compliance/audit riêng (SOX) và team riêng — 50 kỹ sư thì tách repo prod giảm blast radius.
  4. **Guardrail**: CI không dùng workspace (tách directory/repo); hiển thị workspace/env trên prompt shell; policy chặn apply prod từ laptop (`prevent_destroy`, required review, plan bắt buộc trong PR); OIDC role per env.
- **Trade-off đã chọn**: tăng chi phí bảo trì (nhiều directory/repo hơn, onboarding lâu hơn) để đổi lấy **giảm rủi ro nhầm env** (từ "cao — chỉ đổi lệnh" xuống "thấp") và **cách ly credentials/audit**. Với compliance → chấp nhận chi phí cao; dev+staging cùng loại vẫn có thể giữ workspace nếu đã có guardrail.

### C. Câu phân tích (2 câu)

**Câu 9 — "Plan clean" ≠ "infra sạch"; ≥3 kịch bản plan clean nhưng reality khác:**
*Đáp án mẫu:*
Terraform plan chỉ so sánh **config ↔ state** (sau refresh từ API mà nó *biết*). Plan clean nghĩa là "state khớp config", KHÔNG nghĩa là "state khớp reality" hay "không có resource thừa". Kịch bản:
1. **Resource tồn tại nhưng không nằm trong state**: ai đó tạo tay 2 EKS cluster / 14 EC2 — Terraform không biết chúng → plan "No changes" trong khi console đầy máy thừa (state drift kiểu "unknown-to-Terraform").
2. **State bị ghi đè / mất lock**: apply đồng thời không có DynamoDB lock → state chỉ ghi nhận 1 trong 2 resource được tạo; plan clean cho state hiện tại trong khi thực tế có 2 bản (hoặc state corrupt nhưng JSON vẫn parse được plan clean giả).
3. **Resource ngoài state bị destroy nhầm**: resource tạo tay có name trùng code, `terraform destroy` xóa bucket có dữ liệu thật (Case C PART 7) — trước khi destroy plan có thể clean với code nhưng reality mất dữ liệu vì resource không nằm đúng trong state.
4. **Bổ sung**: secret/plaintext trong state (plan không "nhìn thấy" vấn đề bảo mật); attribute mà provider không refresh được (một số attribute computed không read-only → drift âm thầm); resource bị `rm` file/data bên ngoài nhưng Terraform provider không detect (partial refresh).
- **Chốt**: plan clean = *config khớp nhận thức của Terraform*; cần drift detection job (`plan -detailed-exitcode`, exit 2), SCP, import, và audit để tiến sát ground truth.

**Câu 10 — Monorepo+workspaces vs multi-repo+backend-per-repo cho 50 kỹ sư, 8 services, compliance:**
*Đáp án mẫu — chọn có lập luận:*

| Tiêu chí | Monorepo + workspaces | Multi-repo + backend-per-repo |
|---|---|---|
| **Collaboration 50 KS** | 1 PR review chung; dễ thấy cross-service change | 8 repo song song, ít conflict hơn per-repo |
| **Cách ly credentials/state** | ❌ cùng backend/credentials (chỉ khác key workspace) | ✅ backend + IAM riêng per repo/env |
| **Compliance/audit** | Audit log pha trộn, khó tách per-service | ✅ repo/backend/CloudTrail namespace riêng per service |
| **Blast radius** | Sai sót 1 place ảnh hưởng nhiều service | ✅ lỗi 1 repo chỉ gói trong 1 service |
| **Onboarding** | Nhanh (1 repo) | Chậm hơn (8 repo + 8 backend config) |
| **Drift giữa env** | Workspace không cách ly credentials → rủi ro | Backend-per-repo + directory tách env → cách ly tốt |
| **Chi phí bảo trì** | Thấp (1 pipeline) | Cao hơn (8 pipeline, 8 state backend) |

- **Chọn: multi-repo (hoặc ít nhất monorepo nhưng tách directory + backend-per-repo per service/env), KHÔNG dùng workspace cho prod.** Lý do: 50 kỹ sư + **compliance bắt buộc audit riêng** → theo Bảng 2 PART 9, "prod tách hẳn (SOX/compliance)" và credentials phải cách ly. Workspace chỉ cách ly state-key, vẫn chia sẻ credentials/backend — không đạt yêu cầu compliance.
- **Khuyến nghị thực tế**: 8 services × env → mỗi service 1 module repo dùng chung (platform team maintain) + root config per env tách directory hoặc repo; S3 bucket/key namespace per service+env (`<service>/<env>/terraform.tfstate`), IAM role per env. Dev+staging cùng loại service có thể vẫn dùng workspace **trong phạm vi 1 service** nếu đã có prompt guardrail + CI tách env — nhưng prod luôn tách backend.
- **Khi chọn monorepo+workspace**: tổ chức nhỏ hơn, không compliance chặt, dev+staging cùng loại, chấp nhận rủi ro nhầm env đã có guardrail.

### D. Câu mở Staff (1 câu)

**Câu 11 — Cân bằng "module chung" vs "team tự do tạo resource": nguyên tắc, metric, ngưỡng cảnh báo:**
*Đáp án mẫu (chấm theo rubric — không có 1 đáp án duy nhất):*

**Nguyên tắc thiết lập:**
1. **Golden path, không phải đường duy nhất**: module chung là *đường được khuyến nghị* (onboarding nhanh, best practices baked in), không phải gate cứng chặn mọi thứ — trừ resource critical (network, IAM, data) bắt buộc qua module/platform team.
2. **Tiered ownership**: Tier-1 (network, IAM, state backend) = platform team, chỉ qua module; Tier-2 (service infra) = team tự chủ trong guardrail (tags bắt buộc, SCP, billing alarm); Tier-3 (ephemeral/test) = tự do cao nhưng tự dọn.
3. **Module là API nội bộ có SLA** (PART 11.4): versioning, docs, deprecation policy, test, maintainer rõ ràng — "viết module chung" là commit sản phẩm.
4. **Over-engineering rule** (Bảng 3): interface đổi >2 lần/tháng → module còn non; copy-paste >3 lần → extract; team <5 → cẩn thận deep module.

**Metric đo lường:**
- **Drift rate**: số resource tạo ngoài pipeline / tháng (mục tiêu: giảm dần về ~0; đo qua drift job + inventory diff).
- **Lead time**: request → resource sẵn sàng; nếu >1 ngày dev sẽ tạo tay (PART 11.2) → đo bằng pipeline metrics.
- **Onboarding time**: dev mới deploy được service đầu tiên (Case A: 2 ngày → 2 giờ nhờ module VPC).
- **Module adoption rate**: % resource dùng module chung vs copy-paste.
- **Change failure rate / apply error rate** từ CI.

**Ngưỡng cảnh báo (ví dụ):**
- Drift rate > 5 resource/tháng hoặc tăng 2 tuần liên tiếp → incident review + tăng guardrail (SCP, billing alarm).
- Lead time > 1 ngày → ưu tiên tự phục vụ (self-service module/portal).
- Module interface breaking change > 2 lần/tháng → freeze interface, gom feedback trước.
- Onboarding time tăng > 50% → audit docs/module DX.
- Resource ngoài pipeline > 0 trong Tier-1 → block ngay (fail-closed policy).

**Rubric câu 11 (10 điểm):** Nguyên tắc (golden path/tiered) 3 · Metric cụ thể có định nghĩa 3 · Ngưỡng cảnh báo định lượng 2 · Nối drift=van hóa + over-engineering trade-off 2.

---

## PART 10 — Labs: gợi ý / đáp án + Rubric

### Lab 54.1 — "Phòng thí nghiệm Drift" (config drift + state drift + import)

**Ước lượng thời gian: 30–45 phút** (setup PART 3.1 + init/apply 10' · thí nghiệm 1 config drift 8' · thí nghiệm 2 state drift 10' · thí nghiệm 3 import 10' · viết drift-report 7').

**Gợi ý / đáp án chính:**

1. **Setup**: `terraform init && terraform apply -auto-approve` với config random_pet + local_file như PART 3.1 → file `hosts/<pet>.txt` được tạo, state chứa 2 resource.
2. **Thí nghiệm 1 — Config drift**: `sed -i 's/length = 2/length = 3/' main.tf` → `terraform plan -detailed-exitcode` exit **2** (có diff: đổi length → resource random_pet update/recreate) → `apply` → plan lại exit **0**. *Nhận xét:* đây là desired ≠ state, fix bằng apply.
3. **Thí nghiệm 2 — State drift**: `rm hosts/*.txt` → plan exit **2** (`local_file.hostname`: 1 to **add** — state vẫn tin file tồn tại) → `terraform apply -refresh-only` cập nhật state theo thực tế (state biết file mất) → plan **vẫn exit 2** (state muốn recreate file) → `apply` → exit **0**. *Nhận xét:* refresh-only không tự tạo lại file, chỉ sync state; plan sau refresh vẫn muốn create = state drift được "thừa nhận" nhưng chưa fix.
4. **Thí nghiệm 3 — Import**: `touch hosts/ghost-file.txt` + thêm resource `local_file.ghost` → `terraform import local_file.ghost hosts/ghost-file.txt` (hoặc import block ≥1.5) → `terraform state list` chứa `local_file.ghost` → plan "No changes" (code khớp file thật). *Nhận xét:* import = adopt tài sản có thật vào state.
5. **drift-report.md**: điền đúng 3 mục định nghĩa (config drift / state drift / vì sao `rm` làm plan muốn create) theo mẫu PART 10.

**Rubric Lab 54.1 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (60)** | 15 | Config drift: plan exit 2 sau đổi code, exit 0 sau apply (kèm `echo $?` log) |
| | 15 | State drift: `rm file` → plan exit 2 với "1 to add"; sau apply file được recreate, plan clean |
| | 15 | Import: `terraform state list` chứa `local_file.ghost`, plan không đề nghị tạo lại |
| | 10 | `terraform state list`/`state show` hoạt động, state JSON đọc được (`json.tool`) |
| | 5 | Drift report có đủ 3 mục, giải thích đúng "state chưa biết file bị xóa" |
| **Performance (15)** | 9 | Toàn bộ lab hoàn thành ≤45 phút, các lệnh init/plan/apply chạy không timeout |
| | 6 | `terraform fmt`/`validate` pass trước khi chốt bằng chứng |
| **Code quality (25)** | 10 | Config đúng pattern PART 3.1 (required_providers pin `~>`), không hardcode path tuyệt đối |
| | 8 | Drift report rõ ràng, phân biệt 2 loại drift, có ví dụ cụ thể từ lab |
| | 7 | Bằng chứng exit code được ghi lại (log/ảnh); apply có chủ đích, không `apply -auto-approve` mù trên thứ không hiểu |

### Lab 54.2 — "Module hóa + Workspaces 3 môi trường"

**Ước lượng thời gian: 45–60 phút** (tạo module 15' · root + workspaces 15' · apply 2 env + so sánh state 10' · prevent_destroy 5' · test 10' · fmt/validate 5').

**Gợi ý / đáp án chính:**

1. **Module `app_config`**: `variables.tf` có validation `contains(["dev","staging","prod"], var.environment)`; `main.tf` render config heredoc + `local_file` theo environment; `outputs.tf` xuất `rendered_config`, `config_file`.
2. **Root**: dùng `terraform.workspace` → `instance_size = env=="prod" ? "m6i.xlarge" : "t3.micro"`, `enable_monitoring = env=="prod"`; gọi `module "app_config"`.
3. **Workspaces**: `terraform init` → `workspace new dev` + apply → `workspace new prod` + apply.
   - Expected output dev: `instance_size=t3.micro`, `monitoring=false`.
   - Expected output prod: `instance_size=m6i.xlarge`, `monitoring=true`.
   - State key: `env:/dev/terraform.tfstate` vs `env:/prod/terraform.tfstate` (kiểm tra bằng `terraform workspace show` + nội dung state/backend).
4. **So sánh state**: `workspace select dev/prod` rồi `terraform state list` — mỗi workspace có resource riêng (filename `config-dev.txt` vs `config-prod.txt`).
5. **prevent_destroy**: thêm lifecycle vào module → đổi config prod → `terraform plan` cảnh báo "Cannot destroy, prevent_destroy = true" khi plan muốn destroy (lưu ý: chỉ trigger khi plan muốn *destroy* resource đó, không phải mọi change).
6. **Test**: `tests/validation.tftest.hcl` với `expect_failures = [var.environment]` cho `environment = "qa"` → `terraform test` pass (test *đúng là* reject happen).
7. **Ghi chú acceptance cuối**: bổ sung `backend "local" { path = "state/${terraform.workspace}.tfstate" }` để tách state path per workspace trong lab local, minh họa workspace không cách ly credentials.

**Rubric Lab 54.2 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 12 | `terraform validate` + `terraform fmt -check` pass |
| | 12 | `workspace list` có dev + prod; 2 state key/state path khác nhau (bằng chứng) |
| | 12 | Output config khác nhau: dev `t3.micro`/monitoring=false, prod `m6i.xlarge`/monitoring=true (`terraform output`) |
| | 10 | `terraform test` chạy, test reject `qa` pass đúng như kỳ vọng (expect_failures) |
| | 9 | prevent_destroy: plan prod sau khi đổi config hiện cảnh báo Cannot destroy |
| **Performance (15)** | 9 | Hoàn thành ≤60 phút; init/apply 2 workspace không lỗi lock |
| | 6 | State tách biệt: xóa/apply 1 workspace không ảnh hưởng workspace kia (kiểm chứng bằng state list) |
| **Code quality (25)** | 10 | Module tách file variables/main/outputs đúng chuẩn; có description + validation |
| | 8 | Root dùng `terraform.workspace` + ternary rõ ràng; version pin `required_providers` |
| | 7 | Test file `.tftest.hcl` đúng cú pháp; fmt sạch; có ghi chú workspace KHÔNG cách ly credentials |

### Lab 54.3 (tùy chọn, stretch) — "Backend S3 với LocalStack/MinIO"

**Ước lượng thời gian: 40–70 phút** (Docker MinIO 10' · aws cli tạo bucket 5' · backend config + init 10' · test lock 2 terminal 20' · force-unlock + ghi chú 10' — thêm thời gian nếu cài aws cli/LocalStack DynamoDB).

**Gợi ý / đáp án chính:**

1. **MinIO**: `docker run -d --name minio -p 9000:9000 -p 9001:9001 -e MINIO_ROOT_USER=minioadmin -e MINIO_ROOT_PASSWORD=minioadmin minio/minio server /data --console-address ":9001"` → `aws --endpoint-url http://localhost:9000 s3 mb s3://tfstate`.
2. **Backend**: block `backend "s3"` với `endpoint = "http://localhost:9000"`, `skip_credentials_validation`, `skip_metadata_api_check`, `skip_requesting_account_id` (bắt buộc cho MinIO), `region = us-east-1`.
3. **Lock test**: Terminal 1 `terraform apply` giữ lock; Terminal 2 `terraform apply` → **Error locking state** với LOCK_ID → kill Terminal 1 → `terraform force-unlock <LOCK_ID>` → Terminal 2 retry thành công.
4. **Ghi chú**: DynamoDB lock chưa bật trong lab này (comment `dynamodb_table`) — lock conflict ở đây mô phỏng bằng cơ chế backend; production thật cần DynamoDB conditional PutItem (PART 5.2).

**Rubric Lab 54.3 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 15 | MinIO chạy, bucket `tfstate` tạo được, `terraform init` với backend s3 thành công |
| | 20 | Lock conflict: terminal 2 báo Error locking state kèm LOCK_ID (bằng chứng log) |
| | 12 | `force-unlock <ID>` sau khi kill terminal 1 → apply lại thành công |
| | 8 | State được ghi vào MinIO (kiểm tra qua console/`aws s3 ls` endpoint) |
| **Performance (15)** | 9 | Hoàn thành ≤70 phút; 2 terminal không deadlock treo lab |
| | 6 | `terraform plan` sau unlock sạch, không corrupt state |
| **Code quality (30)** | 12 | Backend config đúng skip_* flags cho MinIO; không commit credential thật |
| | 10 | Ghi chú rõ: lock mô phỏng, production cần DynamoDB; phân biệt force-unlock an toàn vs nguy hiểm |
| | 8 | Cleanup được (docker stop minio), lab tái chạy được |

### Tổng kết ước lượng thời gian 3 lab

| Lab | Ước lượng | Bắt buộc? |
|---|---|---|
| Lab 54.1 — Phòng thí nghiệm Drift | **30–45 phút** | Bắt buộc |
| Lab 54.2 — Module + Workspaces | **45–60 phút** | Bắt buộc |
| Lab 54.3 — S3 backend MinIO/LocalStack | **40–70 phút** | Nâng cao (optional) |
| **Tổng (Lab 54.1 + 54.2, theo completion criteria)** | **~1,5–2 giờ** | — |
| **Tổng cả 3 lab** | **~2–3 giờ** | — |

> Completion criteria (PART 14): hoàn thành Lab 54.1 (exit code 2→0) + Lab 54.2 (2 workspace, 2 state key, module validate + test) là đạt. Lab 54.3 cho học viên muốn hiểu backend production.

---

## Tự kiểm — Đáp án flashcards (PART 13, chấm theo "nhớ ≥6/8")

| # | Câu hỏi | Đáp án chốt |
|---|---|---|
| F1 | State lưu gì, vì sao không phải ground truth? | Map resource→ID, metadata, outputs, cache; ground truth là cloud API → state là "nhận thức" gần nhất, lệch = drift. |
| F2 | `refresh` vs `apply -refresh-only` vs `refresh=true`? | Refresh cập nhật state theo thực tế (plan mặc định có refresh); `-refresh-only` chỉ cập nhật state, không đổi infra. |
| F3 | DynamoDB lock mechanism? | Conditional PutItem trên item lock → chỉ 1 client tạo được; giá trị chứa LockID/OperationInfo. |
| F4 | Workspace đổi gì trong backend? | Chỉ đổi key/prefix (`env:/<name>/terraform.tfstate`) → cùng backend, credentials, code. |
| F5 | Khi nào `state mv` vs `mv` cloud + rm/import? | Đổi địa chỉ trong code (refactor) → `state mv`. Đổi tài nguyên thật → sửa code rồi import/replace có kiểm soát. |
| F6 | `.terraform.lock.hcl` lock gì? | Phiên bản **provider** (checksums), KHÔNG lock module → module pin bằng `version=` trong source. |
| F7 | Dấu hiệu "workspace sai cách ly"? | Credentials/backend/variable file dùng chung; chỉ đổi bằng lệnh select → rủi ro apply nhầm env. |
| F8 | 3 lớp bảo vệ state production? | Encrypt at rest (SSE/KMS) + IAM least-privilege/bucket policy + locking + versioning/backup + audit (CloudTrail). |

**Chấm:** ≥6/8 đúng → đạt tiêu chí flashcards; kết hợp ≥8/11 câu PART 12 (mức đạt) + qua Lab 54.1 & 54.2 → hoàn thành bài 54.

**Bảng quy đổi nhanh PART 12:** Câu ngắn 2đ/câu (5×2=10) · Tình huống 4đ/câu (3×4=12) · Phân tích 5đ/câu (2×5=10) · Luận Staff 6đ (11) = **38đ**; ≥30đ (≈8/11 câu đúng ở mức đạt) là ngưỡng pass gợi ý.

---

**Liên kết:** Bài trước `answers/lesson_53.md` (GitOps) · Bài sau `answers/lesson_55.md` (Secrets Management — state plaintext → chuyển sang secrets manager).
