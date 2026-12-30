# Lesson 54 — Terraform Infrastructure as Code: State, Modules, Drift & Workspaces

**Stage 5 — Infrastructure & DevOps | Bài trước: lesson_53 (CI/CD & GitOps) | Bài sau: lesson_55 (Secrets Management)**

> *"Infra của bạn 'nghĩ' nó có gì, chứ không phải 'thấy' nó có gì"*

---

## PART 1 — Learning Objectives

Sau bài này, học viên sẽ:

1. Giải thích được **state** trong Terraform là gì, tại sao nó là "nguồn sự thật" (source of truth) và cấu trúc bên trong (`resources`, `outputs`, `serial`, `lineage`).
2. Viết được **module** tái sử dụng với input/output/versioning, hiểu semantic versioning của module registry.
3. Phát hiện và xử lý **configuration drift** bằng `terraform plan/refresh/import`, phân biệt *config drift* vs *state drift*.
4. Vận hành **workspaces** cho nhiều môi trường (dev/staging/prod) và biết khi nào nên tách repo/state thay vì dùng workspace.
5. Thiết kế backend an toàn (S3 + DynamoDB locking, versioning, encryption) và quy trình `state mv/rm` đúng cách.
6. Trả lời được câu hỏi Staff-level: "Khi nào module hóa là over-engineering?"

**Completion criteria:** học viên chạy được `terraform init/plan/apply`, mô phỏng drift, tạo module tái sử dụng, chọn đúng chiến lược state backend cho team.

---

## PART 2 — Problem First (mở đầu bằng sự cố)

### Câu chuyện: 14 EC2 instance "ma"

Đêm thứ Sáu, team 3 người cùng `terraform apply` từ 3 laptop. Sáng thứ Hai, AWS Console cho thấy **14 EC2 instance "ma"** — đắt tiền, không thuộc resource nào trong code, không ai khai báo. Trong khi đó Terraform plan lại báo *"No changes"* — nghĩa là state nói "mọi thứ hoàn hảo" trong khi thực tế infra đang cháy tiền.

Ba câu hỏi mở:

- Vì sao Terraform nói "No changes" mà thực tế có 14 máy thừa?
- State lưu ở đâu, ai có quyền ghi, chuyện gì xảy ra khi 2 người apply đồng thời?
- Sửa bằng cách delete tay 14 máy có phải là cách bền vững không? (Không — drift sẽ tái diễn.)

**Roadmap giải quyết:** State (phần 3–4) → Modules (phần 5) → Drift (phần 7–8) → Workspaces (phần 9).

---

## PART 3 — Runnable Code First

### 3.1 Setup local nhanh (dùng local provider — không cần cloud)

```bash
mkdir tf-lab && cd tf-lab

cat > main.tf <<'EOF'
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

resource "random_pet" "server" {
  length = 2
}

resource "local_file" "hostname" {
  filename = "${path.module}/hosts/${random_pet.server.id}.txt"
  content  = "host=${random_pet.server.id}\n"
}

output "hostname" {
  value = random_pet.server.id
}
EOF

terraform init && terraform apply -auto-approve
```

**Cách chạy:**
1. Đảm bảo đã cài Terraform >= 1.5.0 (`terraform version`)
2. Chạy khối lệnh trên
3. Kiểm tra file được tạo: `ls hosts/`

**Expected output (minh họa):**
```
random_pet.server: Creating...
random_pet.server: Creation complete after 0s [id=glad-kookaburra]
local_file.hostname: Creating...
local_file.hostname: Creation complete after 0s

Apply complete! Resources: 2 added, 0 changed, 0 destroyed.

Outputs:
hostname = "glad-kookaburra"
```

**Giải thích:**
- `random_pet` tạo tên ngẫu nhiên (ví dụ "glad-kookaburra")
- `local_file` tạo file text với nội dung chứa tên đó
- `output` in giá trị ra màn hình
- State được lưu tự động trong `terraform.tfstate`

### 3.2 Mô phỏng drift (tay can thiệp ngoài Terraform)

```bash
# Xem state
cat terraform.tfstate | python3 -m json.tool | head -40

# Xóa file BÊN NGOÀI Terraform
rm hosts/*.txt

# Kiểm tra drift
terraform plan
# → local_file.hostname: 1 to add (file bị recreate) → DRIFT
```

**Điều gì xảy ra:**
- State vẫn ghi nhớ file tồn tại với nội dung cũ
- Thực tế file đã bị xóa
- Terraform phát hiện sự khác biệt → muốn tạo lại file

### 3.3 Xem state, di chuyển resource

```bash
# Liệt kê tất cả resource trong state
terraform state list

# Xem chi tiết 1 resource
terraform state show local_file.hostname

# Đổi tên resource an toàn (chỉ đổi address trong state)
terraform state mv local_file.hostname local_file.alias

# Verify: plan phải sạch
terraform plan
# → No changes. Your infrastructure matches the configuration.
```

**Quan trọng:** `state mv` chỉ đổi "địa chỉ" trong state, không thay đổi infra thực tế. Dùng khi refactor code.

### 3.4 Module tái sử dụng

**Cấu trúc thư mục:**
```
modules/labels/
├── main.tf         # logic chính
├── variables.tf    # input variables
├── outputs.tf      # output values
└── versions.tf     # provider requirements

root/
└── main.tf         # gọi module
```

**modules/labels/variables.tf:**
```hcl
variable "name" {
  type        = string
  description = "Tên resource"
}

variable "environment" {
  type        = string
  description = "Môi trường: dev, staging, prod"
  
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev|staging|prod."
  }
}

variable "owner" {
  type        = string
  default     = "platform-team"
  description = "Team sở hữu"
}
```

**modules/labels/outputs.tf:**
```hcl
output "tags" {
  description = "Map tags chuẩn"
  value = {
    Name        = var.name
    Environment = var.environment
    Owner       = var.owner
    ManagedBy   = "terraform"
  }
}
```

**root main.tf — gọi module:**
```hcl
module "web_labels" {
  source      = "./modules/labels"
  name        = "web"
  environment = "prod"
  owner       = "backend-team"
}

output "web_tags" {
  value = module.web_labels.tags
}
```

**Cách chạy:**
```bash
terraform init
terraform plan
terraform apply
```

**Lợi ích của module:**
- Tái sử dụng logic across nhiều project
- Encapsulation: ẩn chi tiết implementation
- Validation: kiểm tra input tại boundary
- Versioning: kiểm soát thay đổi interface

### 3.5 Backend an toàn (S3 + DynamoDB lock) — mẫu production

```hcl
terraform {
  backend "s3" {
    bucket         = "acme-tfstate-prod"
    key            = "networking/terraform.tfstate"
    region         = "ap-southeast-1"
    encrypt        = true
    dynamodb_table = "acme-tf-locks"
    use_fips_endpoint = true
  }
}
```

**Cách chạy:**
```bash
# Khởi tạo backend mới (sẽ hỏi migrate state nếu có state cũ)
terraform init -migrate-state
```

**Giải thích từng field:**
- `bucket`: tên S3 bucket chứa state file
- `key`: đường dẫn đến state file trong bucket
- `region`: AWS region
- `encrypt`: bật encryption at rest (SSE-S3 hoặc SSE-KMS)
- `dynamodb_table`: bảng DynamoDB dùng cho state locking
- `use_fips_endpoint`: dùng FIPS endpoint (compliance)

**Yêu cầu pre-setup:**
1. Tạo S3 bucket với versioning enabled
2. Tạo DynamoDB table với partition key `LockID` (String)
3. IAM policy cho phép read/write bucket và DynamoDB

**Verify toàn bộ:**
```bash
terraform fmt          # format code
terraform validate     # kiểm tra syntax
terraform plan -out=tfplan  # tạo plan file
terraform apply tfplan # apply từ plan file (an toàn hơn)
```

---

## PART 4 — First Principles

### 4.1 IaC = declarative reconciliation loop

Terraform không "thực hiện các bước" mà so sánh:
- **Desired state** (HCL config) — bạn muốn gì
- **Observed state** (state file + provider API) — thực tế có gì
- **Diff** — cần thay đổi gì

State là "bộ nhớ" để so sánh, không phải bản ghi tài sản tuyệt đối.

### 4.2 Vì sao cần state?

Ba lý do chính:

**(a) Map resource address → remote object ID**
- Code: `aws_instance.web` → AWS: `i-0abc123def456`
- Không có state, Terraform không biết resource nào tương ứng với code nào

**(b) Cache metadata để plan nhanh**
- Không cần gọi API liên tục để lấy thông tin resource
- State lưu attributes (IP, size, tags...) để plan chỉ so sánh

**(c) Giữ ordering dependency (graph)**
- Terraform xây dựng dependency graph từ config
- State giúp biết thứ tự tạo/sửa/xóa resource

**Mất state = Terraform mất khả năng nhận biết tài sản đã tạo.**

### 4.3 State là single point of truth nhưng không phải ground truth

- **Ground truth**: cloud API (AWS, GCP, Azure...) — thực tế infra có gì
- **State**: nhật ký nhận thức của Terraform — Terraform "nghĩ" infra có gì
- **Drift**: khi hai thứ lệch nhau

Ví dụ:
- State ghi: "có 3 subnet"
- Cloud thực tế: "có 5 subnet" (ai đó tạo tay 2 cái)
- → State drift

### 4.4 Modules = lập trình hóa infra

Modules áp dụng nguyên lý lập trình vào infra:
- **Encapsulation**: biến đầu vào, đầu ra rõ ràng
- **Reuse**: viết 1 lần, dùng nhiều nơi
- **Testing surface**: có thể test module độc lập
- **Abstraction**: ẩn chi tiết phức tạp

**Nguyên lý DRY áp dụng cho *cấu hình*, không cho *dữ liệu state*.**

### 4.5 Workspaces vs directories

- **Workspace**: đổi *backend key* (`env:/dev/terraform.tfstate`), không đổi code
- **Directory**: tách code thành thư mục riêng (env/dev, env/prod)
- **Repo**: tách hoàn toàn thành repo riêng

Cùng 1 graph, nhiều instance state → workspace.
Nhiều graph, nhiều state → directory/repo.

---

## PART 5 — Deep Technical Exploration

### 5.1 Anatomy của terraform.tfstate (JSON, ví dụ rút gọn)

```json
{
  "version": 4,
  "terraform_version": "1.9.8",
  "serial": 14,
  "lineage": "b8f2c1e0-1234-5678-abcd-ef0123456789",
  "outputs": {
    "hostname": {
      "value": "glad-kookaburra",
      "type": "string"
    }
  },
  "resources": [
    {
      "mode": "managed",
      "type": "local_file",
      "name": "hostname",
      "provider": "provider[\"registry.terraform.io/hashicorp/local\"]",
      "instances": [
        {
          "schema_version": 0,
          "attributes": {
            "filename": "/path/to/hosts/glad-kookaburra.txt",
            "content": "host=glad-kookaburra\n"
          }
        }
      ]
    }
  ]
}
```

**Các field quan trọng:**

- **`serial`**: tăng mỗi lần ghi → phát hiện write conflict
  - Client A đọc state (serial=14)
  - Client B ghi state (serial=15)
  - Client A ghi → bị reject vì serial cũ
  
- **`lineage`**: UUID của state
  - State mới hoàn toàn có lineage khác
  - Nếu lineage thay đổi → cảnh báo state bị thay thế ngoài luồng
  
- **`resources`**: danh sách resource đang quản lý
  - `mode`: "managed" (Terraform tạo) hoặc "data" (chỉ đọc)
  - `type`: loại resource (aws_instance, local_file...)
  - `name`: tên trong code
  - `instances`: các instance (với count/for_each)
  
- **`outputs`**: giá trị đầu ra
  - Lưu cả sensitive output (nhưng không encrypt trong state!)

**Partial state**: một số provider ghi sensitive data tách riêng (ví dụ RDS password) để tránh lộ secret trong tfstate. Nhưng không phải provider nào cũng làm vậy → cẩn thận.

### 5.2 Backend types & locking

| Backend | Locking | Versioning | Phù hợp |
|---|---|---|---|
| **local** | file lock (chậm, cùng máy) | không (trừ `.backup`) | lab cá nhân |
| **S3** | DynamoDB conditional PutItem | bucket versioning | production AWS |
| **Terraform Cloud/Enterprise** | built-in | built-in | team lớn, policy as code |
| **HTTP** | tùy provider | tùy | self-host |
| **GCS** | native locking | bucket versioning | production GCP |
| **Azure Blob** | native locking | soft delete | production Azure |

**Cơ chế locking với S3 + DynamoDB:**

```hcl
# DynamoDB table schema
{
  "TableName": "acme-tf-locks",
  "KeySchema": [
    { "AttributeName": "LockID", "KeyType": "HASH" }
  ],
  "AttributeDefinitions": [
    { "AttributeName": "LockID", "AttributeType": "S" }
  ],
  "BillingMode": "PAY_PER_REQUEST"
}
```

**Quy trình lock:**
1. Client A bắt đầu apply → tạo item trong DynamoDB với `LockID = "state-key"`
2. Client B bắt đầu apply → cố tạo item cùng LockID → bị reject (conditional PutItem fail)
3. Client A hoàn thành → xóa item lock
4. Client B retry → thành công

**Atomicity:** lock giữ trong quá trình apply. Nếu apply crash giữa chừng, lock có thể bị "zombie".

**Force unlock:**
```bash
# Chỉ khi chắc chắn apply đã chết
terraform force-unlock <LOCK_ID>

# Lấy LOCK_ID từ error message khi bị lock
```

**Cảnh báo:** force-unlock khi apply vẫn đang chạy → corrupt state.

### 5.3 Refactor state an toàn

**Tình huống 1: Đổi tên resource trong code**
```bash
# Code cũ: resource "aws_instance" "web_server" {...}
# Code mới: resource "aws_instance" "web" {...}

# KHÔNG làm: terraform destroy + apply (sẽ xóa và tạo lại instance!)
# LÀM: state mv
terraform state mv 'aws_instance.web_server' 'aws_instance.web'

# Verify
terraform plan  # → No changes
```

**Tình huống 2: Tách resource ra khỏi Terraform quản lý**
```bash
# Muốn giữ instance chạy nhưng không để Terraform quản lý nữa
terraform state rm 'aws_instance.legacy'

# CHÚ Ý: chỉ xóa khỏi state, KHÔNG xóa infra thực tế
# Nếu muốn xóa infra: terraform destroy
```

**Tình huống 3: Đưa tài sản có thật vào state**
```bash
# Instance đã tồn tại trong AWS (tạo tay hoặc từ tool khác)
# Muốn Terraform quản lý

# Bước 1: Viết code matching với instance hiện tại
resource "aws_instance" "existing" {
  ami           = "ami-0abc123"  # phải khớp
  instance_type = "t3.micro"     # phải khớp
  # ... các attribute khác
}

# Bước 2: Import vào state
terraform import aws_instance.existing i-0abc123def456

# Bước 3: Plan để verify
terraform plan
# → Có thể có diff nếu code không khớp hoàn toàn
# → Điều chỉnh code cho khớp rồi apply
```

**Tình huống 4: Đồng bộ state theo thực tế**
```bash
# Chỉ cập nhật state, không thay đổi infra
terraform apply -refresh-only

# Hoặc (Terraform >= 1.4)
terraform refresh

# Dùng cẩn thận: nếu ai đó thay đổi infra tay, state sẽ cập nhật theo
# → Có thể mask drift thay vì fix
```

### 5.4 Module design patterns

**Pattern 1: Wrapper module (thin)**
```hcl
# modules/vpc/main.tf — chỉ wrap AWS module
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.1"
  
  name = var.name
  cidr = var.cidr
  # ... pass-through variables
}
```

**Ưu:** linh hoạt, dễ thay đổi  
**Nhược:** ít abstraction, mỗi team dùng 1 kiểu

**Pattern 2: Deep module (nhiều abstraction)**
```hcl
# modules/network/main.tf — encapsulate best practices
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.1"
  
  name = var.name
  cidr = var.cidr
  
  # Hard-coded best practices
  enable_dns_hostnames = true
  enable_dns_support   = true
  
  # Standardized subnet layout
  public_subnets  = [for az in var.azs : cidrsubnet(var.cidr, 8, index(var.azs, az))]
  private_subnets = [for az in var.azs : cidrsubnet(var.cidr, 8, index(var.azs, az) + 10)]
  
  # Standard tags
  public_subnet_tags  = { Tier = "public" }
  private_subnet_tags = { Tier = "private" }
}
```

**Ưu:** consistency cao, ẩn complexity  
**Nhược:** khó thay đổi, interface phải ổn định

**Khi nào chọn deep module?**
- Team > 5 người
- Interface đã ổn định (ít thay đổi)
- Cần enforce best practices
- Có dedicated platform team maintain

**Version pinning:**
```hcl
module "vpc" {
  source  = "terraform-aws-modules/vpc/aws"
  version = "~> 5.1"  # >= 5.1.0, < 6.0.0
}
```

**Lưu ý:** `.terraform.lock.hcl` pin *provider*, KHÔNG pin *module*. Module version pin bằng tham số `version=` trong source.

**Testing module:**
```hcl
# tests/vpc.tftest.hcl
run "creates_3_subnets" {
  command = plan
  
  variables {
    name = "test"
    cidr = "10.0.0.0/16"
    azs  = ["us-east-1a", "us-east-1b", "us-east-1c"]
  }
  
  assert {
    condition     = length(module.vpc.private_subnets) == 3
    error_message = "expected 3 private subnets"
  }
}

run "validates_cidr" {
  command = plan
  
  variables {
    name = "test"
    cidr = "invalid"
    azs  = ["us-east-1a"]
  }
  
  expect_failures = [
    var.cidr,
  ]
}
```

**Chạy test:**
```bash
terraform test
```

### 5.5 Workspaces mechanics

**Cơ bản:**
```bash
# Liệt kê workspaces
terraform workspace list

# Tạo workspace mới
terraform workspace new dev
terraform workspace new staging
terraform workspace new prod

# Chuyển workspace
terraform workspace select prod

# Xem workspace hiện tại
terraform workspace show
```

**State key tự động đổi:**
```
default → terraform.tfstate
dev     → env:/dev/terraform.tfstate
staging → env:/staging/terraform.tfstate
prod    → env:/prod/terraform.tfstate
```

**Dùng `terraform.workspace` trong code:**
```hcl
locals {
  env = terraform.workspace  # "dev" | "staging" | "prod"
  
  instance_type = local.env == "prod" ? "m6i.xlarge" : "t3.micro"
  
  enable_monitoring = local.env == "prod" ? true : false
}

resource "aws_instance" "web" {
  ami           = "ami-0abc123"
  instance_type = local.instance_type
  
  tags = {
    Environment = local.env
  }
}
```

**Cảnh báo quan trọng:**

Workspace **KHÔNG** cách ly:
- Credentials (vẫn dùng cùng AWS account)
- Backend (vẫn cùng S3 bucket)
- Variable files (vẫn dùng cùng `.tfvars`)

**Rủi ro:** developer select nhầm workspace → apply code dev lên state prod.

**Giải pháp:**
1. Hiển thị workspace trên prompt shell:
   ```bash
   export PS1="[\W \$(terraform workspace show)]\$ "
   ```

2. Dùng backend config per env (xem phần 9)

3. CI không dùng workspace → tách directory/repo

---

## PART 6 — Visual Explanation (Mermaid)

### 6.1 Reconciliation loop & vai trò của state

```mermaid
flowchart LR
    A[HCL Config<br/>desired state] --> D[Terraform Core<br/>graph + diff]
    B[State file<br/>last known state] --> D
    C[Provider Plugin<br/>AWS/local API] --> D
    
    D --> E[plan<br/>diff]
    E --> F[apply<br/>RPCs]
    F --> C
    C --> G[Real infra<br/>ground truth]
    G -->|refresh| B
    
    style B fill:#1f6feb,color:#fff
    style G fill:#d29922,color:#000
```

**Giải thích:**
1. Terraform Core đọc HCL config (desired state)
2. Đọc state file (last known state)
3. Gọi provider API để lấy thông tin thực tế (refresh)
4. So sánh 3 nguồn → tạo plan (diff)
5. Apply: gọi provider API để thay đổi infra
6. Cập nhật state file

### 6.2 Drift types

```mermaid
flowchart TB
    subgraph SC["State vs Config (config drift)"]
        C1[State: r4.large] --> X1{plan}
        C2[Code: r6i.large] --> X1
        X1 --> R1["1 to change<br/>sửa bằng terraform apply"]
    end
    
    subgraph SR["State vs Real (state drift)"]
        S1[State: 3 subnets] --> X2{refresh + plan}
        S2["Cloud: 5 subnets<br/>(ai đó tạo tay)"] --> X2
        X2 --> R2["phát hiện qua plan/refresh<br/>import nếu muốn Terraform quản lý"]
    end
```

**Config drift:** code thay đổi nhưng chưa apply  
**State drift:** infra thay đổi ngoài Terraform (tay, console, tool khác)

### 6.3 Workspaces & backend key

```mermaid
flowchart LR
    CODE[1 bộ code HCL] --> WS1["workspace dev<br/>env:/dev/terraform.tfstate"]
    CODE --> WS2["workspace staging<br/>env:/staging/terraform.tfstate"]
    CODE --> WS3["workspace prod<br/>env:/prod/terraform.tfstate"]
    
    WS1 --> S3[(S3 bucket +<br/>DynamoDB lock)]
    WS2 --> S3
    WS3 --> S3
```

**Điểm chính:**
- Cùng 1 code, 3 state riêng biệt
- Cùng backend, cùng credentials
- Cách ly ở tầng state, không phải tầng code hay access

### 6.4 CI/CD integration (nối lesson 53)

```mermaid
sequenceDiagram
    participant Dev as Dev (PR)
    participant CI as CI (GitHub Actions)
    participant S3 as State backend
    participant Cloud as AWS
    
    Dev->>CI: push HCL changes
    CI->>S3: terraform init (role OIDC, no long-lived keys)
    CI->>CI: fmt + validate + test + plan → PR comment
    
    Note over Dev,CI: PR review & approve
    
    Dev->>CI: merge to main
    CI->>S3: lock
    CI->>Cloud: terraform apply (gated approval)
    CI->>S3: unlock
```

**Best practices:**
- Dùng OIDC role, không access key static (liên quan lesson 55)
- Plan trong PR, apply chỉ từ main
- Required review trước merge
- Drift detection job chạy hàng đêm

---

## PART 7 — Real-World Engineering

### Case A — Fintech VN (team 12, 3 env)

**Vấn đề:**
- State lưu trên laptop developer
- 3 người cùng apply → overwrites lẫn nhau
- Laptop hỏng → mất state

**Giải pháp:**
- Chuyển state sang S3 + DynamoDB
- Bật versioning, encryption
- CI/CD dùng OIDC role

**Kết quả:**
- 0 vụ "state mất sau laptop hỏng"
- Apply đồng thời bị chặn đúng (lock conflict thay vì overwrites)
- Thời gian onboard dev mới: 2 ngày → 2 giờ nhờ module VPC dùng chung

### Case B — Startup over-engineering

**Vấn đề:**
- 6 module depth-4 cho stage 2 người
- Mỗi thay đổi infra mất 3 PR (sửa module → bump version → update root)

**Quyết định Staff:**
- Gộp về 1 module "network" interface 4 biến
- Trade-off: mất tính linh hoạt, đổi lấy tốc độ

**Bài học:**
- Module depth phải tương xứng với team size
- Over-engineering = chi phí bảo trì > chi phí copy-paste

### Case C — Drift incident

**Tình huống:**
- Team data khoái tay `aws s3api create-bucket` trong lúc hỏa tốc
- 3 tuần sau Terraform destroy xóa bucket có dữ liệu thật
- Bucket không nằm trong state nhưng code có bucket name trùng

**Bài học:**
- Mọi tài sản phải đi qua pipeline
- Dùng SCP (Service Control Policies) chặn tạo resource ngoài Terraform
- Billing alarm phát hiện resource ngoài quản lý

### Production checklist

- [ ] State encrypted at rest + bucket versioning + lifecycle rule chuyển version cũ sang Glacier
- [ ] CI dùng OIDC role, không access key static (liên quan lesson 55)
- [ ] `prevent_destroy` lifecycle cho resource có dữ liệu
- [ ] `terraform plan` bắt buộc trong PR; apply chỉ từ main có required review
- [ ] Drift detection job chạy hàng đêm (`plan -detailed-exitcode`, exit 2 = có drift → alert Slack)
- [ ] Quarterly DR drill: restore state từ S3 version cũ vào workspace `drift-test`, chạy plan

---

## PART 8 — Failure Scenarios (phần quan trọng — "khi nào thì đau")

### 8.1 State bị ghi đè do không có lock

**Tình huống:**
- 2 người apply đồng thời
- Không có DynamoDB lock
- State bị ghi đè → resource này bị 2 bên tạo, một bên "thừa" không ai biết

**Triệu chứng:**
- Console có máy trùng tên
- Plan clean (vì state chỉ biết về 1 máy)

**Fix:**
- DynamoDB lock + `serial` check
- Force-unlock chỉ khi chắc chắn apply đã chết

### 8.2 State loss / corrupt

**Tình huống:**
- Laptop hỏng, backup `.terraform.tfstate.backup` không còn
- State file bị corrupt (JSON invalid)

**Fix:**
- S3 versioning cứu: restore từ version cũ
- `terraform state pull > backup.json` trước khi thao tác nguy hiểm
- Quarterly DR drill để đảm bảo runbook hoạt động

### 8.3 Drift kéo dài rồi destroy

**Tình huống:**
- Code đổi `name_prefix` → apply destroy resource cũ trong state
- Resource mới bị tạo tay chưa vào state
- Destroy cuối cùng xóa thứ đang chạy

**Fix:**
- Luôn plan review, không apply blind
- Cấm `apply -auto-approve` trên prod từ laptop
- Drift detection job phát hiện sớm

### 8.4 `terraform state rm` nhầm vs `rm` infra

**Tình huống:**
- Muốn xóa resource khỏi Terraform quản lý nhưng giữ infra chạy
- Nhầm `terraform state rm` thành `terraform destroy`
- → Data loss

**Rule:**
- `state rm` + `import` phải có checklist 2 người review
- Test trên dev/staging trước
- Backup state trước khi thao tác

### 8.5 Workspace "prod" bị select nhầm trên local

**Tình huống:**
- Developer vô tình apply code dev lên state prod
- Chỉ phát hiện khi thấy resource prod thay đổi

**Fix:**
- Tách backend config per env (`-backend-config=env.hcl`)
- Tên workspace hiện trên prompt shell
- CI không dùng workspace mà tách directory/repo

### 8.6 Module source đổi / registry yanked

**Tình huống:**
- `source` trỏ về git tag bị force-push
- Module registry yanked version đang dùng
- `terraform init` fail hoặc logic thay đổi ngầm

**Fix:**
- Pin version: `version = "~> 5.1"`
- Commit `.terraform.lock.hcl`
- Mirror internal registry cho critical modules

### 8.7 Sensitive data trong tfstate

**Tình huống:**
- tfstate chứa password RDS ở plaintext
- Partial state chỉ che một số provider
- State bucket bị leak → secret lộ

**Fix:**
- Không đặt secret trong resource attributes
- Dùng secrets manager (lesson 55)
- IAM restrict `s3:GetObject` trên state bucket
- Encrypt state at rest (SSE-KMS)

### 8.8 `refresh-only` / `import` sai lệch

**Tình huống:**
- Import tạo resource với attribute mặc định ≠ thực tế
- Plan toàn thay đổi không mong muốn
- Apply blind → infra thay đổi ngoài ý muốn

**Fix:**
- Import rồi `terraform plan` đọc kỹ
- Điều chỉnh code cho khớp thực tế trước khi apply
- Không apply blind sau import

---

## PART 9 — Engineering Trade-offs (bảng bắt buộc)

### Bảng 1 — State backend

| Tiêu chí | Local file | S3 + DynamoDB | Terraform Cloud |
|---|---|---|---|
| **Collaboration** | tệ (copy tay) | tốt | rất tốt |
| **Locking** | file lock cùng máy | conditional write | built-in |
| **Cost** | 0 | ~0.02$/GB + request | free tier → trả phí |
| **Blast radius** | laptop mất = state mất | versioning + IAM | managed |
| **Audit** | không | CloudTrail + Access Logs | built-in audit log |
| **Phù hợp** | lab, 1 dev | team AWS production | multi-cloud, cần audit/policy |

**Khuyến nghị:**
- Lab cá nhân: local file OK
- Team < 5 người, AWS only: S3 + DynamoDB
- Multi-cloud hoặc cần policy as code: Terraform Cloud/Enterprise

### Bảng 2 — Workspaces vs Separate directory vs Separate repo

| | Workspaces | Tách directory (env/dev, env/prod) | Tách repo |
|---|---|---|---|
| **Cách ly code** | ❌ cùng code | ⚠️ cùng repo, có thể drift cấu hình | ✅ hoàn toàn |
| **Cách ly credentials** | ❌ | ⚠️ | ✅ |
| **Chi phí bảo trì** | thấp | trung bình | cao |
| **Rủi ro nhầm env** | cao (chỉ đổi lệnh) | trung bình | thấp |
| **Drift giữa env** | không thể | có thể | không thể |
| **Onboarding** | nhanh | trung bình | chậm |
| **Khuyến nghị** | cùng loại env, vài env | 2–3 env cần cấu hình khác | prod tách hẳn (SOX/compliance) |

**Quy tắc ngón tay:**
- Dev + staging cùng loại → workspace OK
- Prod khác biệt nhiều (size, region, compliance) → tách directory
- Prod cần audit riêng, team riêng → tách repo

### Bảng 3 — Module abstraction depth

| | Module mỏng (wrapper) | Module sâu (deep) | Copy-paste |
|---|---|---|---|
| **Tốc độ thay đổi nhanh** | cao | thấp (phải qua interface) | cao nhất |
| **Consistency** | cao | rất cao | thấp |
| **Over-engineering risk** | thấp | cao khi team < 5 | n/a |
| **Testing** | dễ | `terraform test` được | khó |
| **Onboarding** | nhanh | chậm (phải học interface) | nhanh |
| **Bảo trì** | thấp | cao (phải maintain interface) | cao (sửa N nơi) |

**Quy tắc ngón tay Staff:**
- Nếu interface module đổi > 2 lần/tháng → module còn non, chưa chốt
- Nếu copy-paste > 3 lần → đã đến lúc extract
- Nếu team < 5 người → cẩn thận over-engineering

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 54.1 — "Phòng thí nghiệm Drift" (30–45 phút)

**Mục tiêu:** mô phỏng và chẩn đoán cả 2 loại drift.

**Bước chuẩn bị:**
```bash
mkdir drift-lab && cd drift-lab

# Tạo cấu hình như PART 3.1
cat > main.tf <<'EOF'
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

resource "random_pet" "server" {
  length = 2
}

resource "local_file" "hostname" {
  filename = "${path.module}/hosts/${random_pet.server.id}.txt"
  content  = "host=${random_pet.server.id}\n"
}

output "hostname" {
  value = random_pet.server.id
}
EOF

terraform init
terraform apply -auto-approve
```

**Thí nghiệm 1: Config drift**
```bash
# Sửa code
sed -i 's/length = 2/length = 3/' main.tf

# Plan
terraform plan -detailed-exitcode
echo $?  # → 2 (có drift)

# Apply
terraform apply -auto-approve

# Verify
terraform plan -detailed-exitcode
echo $?  # → 0 (sạch)
```

**Thí nghiệm 2: State drift**
```bash
# Xóa file bên ngoài Terraform
rm hosts/*.txt

# Plan
terraform plan -detailed-exitcode
echo $?  # → 2 (drift: file bị xóa)

# Refresh (cập nhật state theo thực tế)
terraform apply -refresh-only -auto-approve

# Plan lại
terraform plan -detailed-exitcode
echo $?  # → 2 (vẫn drift: state biết file không tồn tại, muốn tạo lại)

# Apply để fix
terraform apply -auto-approve
```

**Thí nghiệm 3: Import resource "ma"**
```bash
# Tạo file tay
touch hosts/ghost-file.txt

# Viết code cho resource mới
cat >> main.tf <<'EOF'

resource "local_file" "ghost" {
  filename = "${path.module}/hosts/ghost-file.txt"
  content  = "ghost\n"
}
EOF

# Import
terraform import local_file.hosts/ghost-file.txt hosts/ghost-file.txt

# Note: cú pháp import có thể khác tùy version Terraform
# Terraform >= 1.5 có thể dùng import block trong code

# Verify
terraform state list  # phải chứa local_file.ghost
terraform plan        # → No changes
```

**Báo cáo drift-report.md:**
```markdown
# Drift Report

## Config drift vs State drift

### Config drift
- **Định nghĩa:** code thay đổi nhưng chưa apply
- **Phát hiện:** `terraform plan` cho thấy diff
- **Fix:** `terraform apply`
- **Ví dụ:** đổi `length = 2` → `length = 3`

### State drift
- **Định nghĩa:** infra thay đổi ngoài Terraform
- **Phát hiện:** `terraform plan` hoặc `terraform refresh` + `plan`
- **Fix:** `terraform apply` (recreate) hoặc `terraform import` (adopt)
- **Ví dụ:** xóa file tay, tạo resource tay

### Tại sao `rm file` làm plan muốn create?
- State ghi file tồn tại
- Thực tế file không tồn tại
- Terraform muốn đưa thực tế về đúng state → create file
```

**Acceptance criteria:**
- [ ] `terraform plan` trả exit code 2 khi có drift, 0 khi sạch (chạy `echo $?` xác nhận)
- [ ] Sau `terraform apply`, file trùng nội dung với code, `plan` clean
- [ ] File "ma" được import thành công: `terraform state list` chứa nó, plan không đề nghị tạo lại
- [ ] Giải thích được vì sao `rm file` làm plan muốn *create* (state chưa biết file đã bị xóa ngoài)

### Lab 54.2 — "Module hóa + Workspaces 3 môi trường" (45–60 phút)

**Mục tiêu:** xây module `app_config` tái sử dụng và chạy dev/prod bằng workspace.

**Bước 1: Tạo module**
```bash
mkdir -p modules/app_config

cat > modules/app_config/variables.tf <<'EOF'
variable "environment" {
  type        = string
  description = "Môi trường: dev, staging, prod"
  
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be dev|staging|prod."
  }
}

variable "instance_size" {
  type        = string
  description = "Kích thước instance"
  default     = "t3.micro"
}

variable "enable_monitoring" {
  type        = bool
  description = "Bật monitoring"
  default     = false
}
EOF

cat > modules/app_config/main.tf <<'EOF'
locals {
  config = <<-EOT
    environment=${var.environment}
    instance_size=${var.instance_size}
    monitoring=${var.enable_monitoring}
  EOT
}

resource "local_file" "config" {
  filename = "${path.module}/config-${var.environment}.txt"
  content  = local.config
}
EOF

cat > modules/app_config/outputs.tf <<'EOF'
output "rendered_config" {
  description = "Config đã render"
  value       = local.config
}

output "config_file" {
  description = "Đường dẫn file config"
  value       = local_file.config.filename
}
EOF
```

**Bước 2: Root module gọi module**
```bash
cat > main.tf <<'EOF'
terraform {
  required_version = ">= 1.5.0"
  required_providers {
    local = {
      source  = "hashicorp/local"
      version = "~> 2.5"
    }
  }
}

locals {
  env = terraform.workspace
  
  instance_size = local.env == "prod" ? "m6i.xlarge" : "t3.micro"
  enable_monitoring = local.env == "prod" ? true : false
}

module "app_config" {
  source = "./modules/app_config"
  
  environment       = local.env
  instance_size     = local.instance_size
  enable_monitoring = local.enable_monitoring
}

output "config" {
  value = module.app_config.rendered_config
}
EOF
```

**Bước 3: Tạo workspaces và apply**
```bash
terraform init

# Dev
terraform workspace new dev
terraform apply -auto-approve
terraform output config

# Prod
terraform workspace new prod
terraform apply -auto-approve
terraform output config
```

**Bước 4: So sánh 2 state**
```bash
terraform workspace select dev
terraform state list

terraform workspace select prod
terraform state list
```

**Bước 5: Thêm prevent_destroy**
```bash
# Sửa modules/app_config/main.tf
cat > modules/app_config/main.tf <<'EOF'
locals {
  config = <<-EOT
    environment=${var.environment}
    instance_size=${var.instance_size}
    monitoring=${var.enable_monitoring}
  EOT
}

resource "local_file" "config" {
  filename = "${path.module}/config-${var.environment}.txt"
  content  = local.config
  
  lifecycle {
    prevent_destroy = true
  }
}
EOF

# Thử đổi config prod
terraform workspace select prod
# Đổi instance_size trong main.tf
terraform plan
# → Cảnh báo: Cannot destroy, prevent_destroy = true
```

**Bước 6: Viết test**
```bash
mkdir -p tests

cat > tests/validation.tftest.hcl <<'EOF'
run "rejects_invalid_environment" {
  command = plan
  
  module {
    source = "./modules/app_config"
  }
  
  variables {
    environment = "qa"
  }
  
  expect_failures = [
    var.environment,
  ]
}
EOF

terraform test
```

**Acceptance criteria:**
- [ ] `terraform validate` pass; `terraform fmt -check` pass
- [ ] `terraform workspace list` có dev + prod; state key khác nhau (`env:/dev/...` vs `env:/prod/...`)
- [ ] Output config khác nhau giữa 2 workspace (dev: `instance_size=t3.micro`, prod: `m6i.xlarge`) — trích xuất bằng `terraform output`
- [ ] `terraform test` (1 `.tftest.hcl`) assert biến validation reject giá trị `qa` — test fail đúng như kỳ vọng
- [ ] Ghi chú: workspace *không* cách ly credentials — bổ sung bằng `backend "local" { path = "state/${terraform.workspace}.tfstate" }` trong lab local

### Lab 54.3 (tùy chọn, stretch) — "Backend S3 với LocalStack/MinIO"

**Mục tiêu:** mô phỏng backend S3 + DynamoDB lock locally.

**Chạy MinIO:**
```bash
docker run -d \
  --name minio \
  -p 9000:9000 \
  -p 9001:9001 \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=minioadmin \
  minio/minio server /data --console-address ":9001"

# Tạo bucket
aws --endpoint-url http://localhost:9000 \
  s3 mb s3://tfstate
```

**Cấu hình backend:**
```hcl
terraform {
  backend "s3" {
    bucket                      = "tfstate"
    key                         = "terraform.tfstate"
    region                      = "us-east-1"
    endpoint                    = "http://localhost:9000"
    skip_credentials_validation = true
    skip_metadata_api_check     = true
    skip_requesting_account_id  = true
    
    # DynamoDB lock (dùng localstack hoặc bỏ qua)
    # dynamodb_table = "tf-locks"
  }
}
```

**Test lock:**
```bash
# Terminal 1
terraform apply  # giữ lock

# Terminal 2
terraform apply  # → Error locking state

# Force unlock
terraform force-unlock <LOCK_ID>
```

**Acceptance:**
- [ ] Lock conflict message xuất hiện
- [ ] `terraform force-unlock <ID>` giải quyết được sau khi kill terminal 1

---

## PART 11 — Staff Engineer Perspective

### 11.1 State là ranh giới trách nhiệm (ownership boundary), không phải file

**Câu hỏi interview:** "Ai sở hữu tfstate của prod?"

**Câu trả lời đúng:** Team platform, qua IAM + backend key namespace, không phải "anh X có file trên máy".

**Ý nghĩa:**
- State không phải "file của dev"
- State là tài sản của tổ chức
- Access control qua IAM, không qua "ai có file"

### 11.2 Drift là tín hiệu văn hóa, không chỉ kỹ thuật

**Drift chronic = quy trình thay đổi infra ngoài pipeline.**

**Staff xử lý bằng:**
- Guardrail: SCP, required tags, drift alert
- Không phải bằng la mắng
- Root cause: tại sao dev tạo resource tay? (quy trình chậm? không biết cách? emergency?)

**Metric:**
- Drift rate: số resource tạo ngoài pipeline / tháng
- Lead time: thời gian từ request đến khi resource sẵn sàng
- Nếu lead time > 1 ngày → dev sẽ tạo tay

### 11.3 Khi nào KHÔNG dùng Terraform

**Trường hợp:**
- Resource thay đổi tay hàng ngày bởi team khác (xem datasource/import)
- Infra ephemeral per-request (dùng Pulumi/CDK/CloudFormation hợp hơn)
- Team không có kỹ năng IaC (cần training trước)

**Chọn công cụ theo:**
- Tốc độ thay đổi
- Team vận hành
- Không theo hype

### 11.4 Cost của abstraction

**Mỗi module là 1 API nội bộ cần:**
- Versioning
- Documentation
- Deprecation policy
- Testing
- Support

**"Chúng ta sẽ viết module chung" là commit sản phẩm, không phải việc phụ.**

**Câu hỏi cần trả lời:**
- Ai maintain module?
- Khi nào breaking change?
- Cách migrate như thế nào?
- SLA là gì?

### 11.5 Case study đa-team: chuẩn hóa Terraform trước PCI audit tại NovaMart

**Scenario** (mô phỏng, số liệu minh hoạ): NovaMart — e-commerce VN, **95 kỹ sư, 7 team**, AWS ~**1,400 resources**. Terraform đã dùng 3 năm nhưng **mỗi team tự xử lý**: Payments giữ `terraform.tfstate` trong git repo riêng và apply prod từ laptop; Search dùng Terraform Cloud free tier (drift 4 tháng không ai xem); Data hay `aws s3api create-bucket` lúc hỏa tốc; Mobile-BFF còn CloudFormation song song. FinOps mới phát hiện **31 resource "ma"** (**$4.2K/tháng**), và **PCI-DSS audit rơi vào 10 tuần nữa** — auditor yêu cầu evidence "mọi thay đổi infra đi qua review". Đây là quyết định Principal-level: 7 team, đụng compliance deadline, và sai thì đắt cả hai hướng.

**Các team liên quan:**

| Team | Quy mô | Quan tâm chính | Vị trí ban đầu |
|---|---|---|---|
| **Payments** | 14 eng | PCI scope, không đổi prod lúc audit | "State trong git chính là audit trail của chúng tôi" |
| **Platform / Infra** | 9 eng | Một backend chuẩn + module registry | "2 state incident/tháng là không thể chấp nhận" |
| **Data / ML** | 10 eng | Tạo bucket/pipeline nhanh khi hỏa tốc | "SCP chặn console sẽ giết incident response" |
| **Search & Discovery** | 11 eng | Index real-time, không downtime | "TF free đang chạy, đổi làm gì" |
| **Mobile BFF** | 8 eng | Push notification, CFN 2 năm nay ổn | "Đừng migrate khi chưa thấy giá trị" |
| **FinOps** | — | $4.2K ghost + license mới | "Không approve chi phí lặp lại mới không có số" |
| **Compliance** | — | Evidence 90 ngày thay đổi infra | "Log trên laptop không phải evidence" |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| State ở đâu | Payments: git state = review được | Platform: S3 backend chuẩn, cấm git state | Chưa ai định nghĩa ownership (11.1); git state cho diff nhưng không cho lock/audit trail tập trung |
| Deadline vs migration | Compliance: phải xong trước audit | Platform: migrate Payments cần freeze 1 đêm | Chưa ai quantify cost of delay của việc KHÔNG migrate |
| Guardrail | Platform: SCP deny ngay | Data: cần break-glass khi incident | SCP cứng = incident response chết; chưa có break-glass flow |
| Budget | Platform: 0.25 FTE ongoing + $30K migration | FinOps: license $0, budget $0 mới | Chưa ai so TCO status quo (ghost + firefighting) với investment |

**Cách resolve — 6 bước, Principal làm decider-facilitator:**

1. **Classify:** compliance deadline + 7 team → bắt buộc RFC, Principal làm decider-facilitator (không phải team nào tự chốt).
2. **Tách quyết định theo reversibility** (bước phá deadlock — cùng khung Lesson 44):
   - (a) **Backend chuẩn cho team MỚI + repo mới** — reversible, chốt trong 1 tuần;
   - (b) **Migrate state Payments sang S3** — one-way door: backup + plan `state mv` + freeze window 1 đêm;
   - (c) **SCP alert-only 30 ngày rồi mới deny** — reversible theo phase;
   - (d) **Mobile BFF giữ CloudFormation** — có ADR ghi "không migrate, xem lại Q+1".

   Gộp 4 quyết định có reversibility khác nhau thành 1 = deadlock. Tách ra: Compliance có kế hoạch audit ở (b), Data có break-glass ở (c), Mobile không bị đụng ở (d), Platform có backend chuẩn ngay ở (a).
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** gặp team sẽ *mất* lợi ích nhiều nhất (Payments bị cấm git state, Data bị SCP) — devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm** (chống reverse-engineer kết quả): Audit readiness 30% · Drift & control 25% · Team velocity 20% · TCO 12 tháng 15% · Exit cost 10%.
5. **Chấm điểm + phân tích tài chính** (bảng scoring và TCO ở 11.6) — thay cho thương lượng cảm tính "đắt/rẻ".
6. **Decision record 1 trang:** RFC async **5 ngày, silence = dissent**; revisit date sau 6 tháng; **kill criteria:** drift rate không giảm 50% sau 90 ngày HOẶC ghost cost > $1.5K/tháng → tự động mở lại RFC.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: Status quo | B: Central platform (chọn) | C: TF Cloud Enterprise |
|---|---|---|---|---|
| Audit readiness | 30% | 1/5 | 5/5 | 5/5 |
| Drift & control | 25% | 2/5 | 5/5 | 4/5 |
| Team velocity | 20% | 5/5 | 3/5 | 3/5 |
| TCO 12 tháng | 15% | 4/5 | 4/5 | 2/5 |
| Exit cost | 10% | 5/5 | 3/5 | 2/5 |
| **Weighted total** | **100%** | **2.90** | **4.25** | **3.60** |

```mermaid
flowchart TD
    A["31 ghost resource<br/>+ audit PCI 10 tuần"] --> B{Classify:<br/>compliance + 7 team?}
    B -- "Yes" --> C["Principal viết<br/>RFC 1 trang"]
    C --> D["Consultation:<br/>bắt buộc Payments + Data"]
    D --> E["Agree tiêu chí<br/>+ weighted scoring"]
    E --> F["TCO 12 tháng<br/>+ sensitivity"]
    F --> G["RFC review 5 ngày<br/>silence = dissent"]
    G --> H["ADR Accepted<br/>+ revisit + kill criteria"]
    H --> I["Measure 6 tháng<br/>hoặc Supersede"]
    B -- "No" --> J["ADR nửa trang,<br/>Tech Lead approve"]
```

**Kết quả (mô phỏng, 6 tháng):**

- PCI audit: **0 finding** về change control (năm trước: 4 finding).
- Drift rate: **38 → 5 resource/tháng (−87%)**; ghost cost **$4.2K → $0.6K/tháng**.
- State incident (apply đồng thời / ghi đè): **2/tháng → 0**.
- Lead time request → resource sẵn sàng: **3.5 ngày → 6 giờ** — dưới ngưỡng 1 ngày ở 11.2, dev hết lý do tạo tay.
- Onboard dev mới lên chuẩn: **5 ngày → 1 ngày** nhờ module VPC/RDS dùng chung.
- **Anti-pattern đã tránh:** big-bang migrate cả 7 team trước audit — freeze 2 tuần làm 6 team blocker, và 1 lỗi `state mv` sẽ xảy ra đúng lúc compliance đang nhìn.

**Bài học cho Principal:**

- Deadlock thường do **một quyết định lớn bị gộp từ nhiều quyết định có reversibility khác nhau** — hãy tách nó ra (khung Lesson 44).
- Guardrail không có break-glass = team bị hại sẽ né guardrail → drift tăng. Đúng như 11.2: drift là tín hiệu văn hóa, không phải lỗi đạo đức.
- Đặt **revisit date + kill criteria** ngay từ đầu — biến "one-way door" thành "one-way door có cửa thoát có plan".

### 11.6 Phân tích định lượng: TCO · ROI · Cost of delay · Org metrics

Principal không bàn "chuẩn hóa hay không" bằng cảm tính — bàn *tốn bao nhiêu, tiết kiệm bao nhiêu, quyết định có robust trước sai lệch không*. Số liệu case NovaMart (mô phỏng; loaded cost **$100/giờ**; mọi giả định publicize).

**Bước 1 — Chi phí status quo (A), đo trước khi bàn:**

| Thành phần | Số tiền/năm | Cách tính |
|---|---|---|
| Ghost / unmanaged resources | $50,400 | 31 resource × trung bình $135/tháng × 12 |
| Drift firefighting | $36,000 | 30h/tháng × $100 × 12 |
| State overwrite incidents | $18,000 | 1.5/tháng × 10h × $100 × 12 |
| Audit evidence thủ công | $10,000 | 40h × 2 đợt × $100 |
| **Tổng A** | **$114,400** | ≈ $9,533/tháng |

**Bước 2 — TCO 12 tháng cho 3 phương án:**

| Hạng mục (12 tháng) | A: Status quo | B: Central platform (chọn) | C: TF Cloud Enterprise |
|---|---|---|---|
| Migration (one-time) | — | $30,000 (8 eng-weeks) | $20,000 |
| Ongoing platform | — | $50,000 (0.25 FTE) | $40,000 (0.2 FTE) |
| License | — | — | $25,200 ($35/user × 60) |
| Ghost (residual) | $50,400 | $7,200 | $7,200 |
| Firefighting | $36,000 | $9,600 (8h/tháng) | $9,600 |
| State overwrite | $18,000 | $0 | $0 |
| Audit evidence | $10,000 | $1,200 | $1,200 |
| **TCO 12 tháng** | **$114,400** | **$98,000** ✓ | **$103,200** |

**Bước 3 — Sensitivity:** quyết định chỉ vững nếu thắng dưới sai lệch hợp lý của giả định:

| Kịch bản sai lệch | A | B | Winner |
|---|---|---|---|
| Base case | $114,400 | $98,000 | B (+$16,400) |
| Migration overrun ×2 ($60K) | $114,400 | $128,000 | A (năm 1) — nhưng B thắng lại từ **tháng 16** |
| Ghost baseline chỉ $2K/tháng | $88,000 | $95,600 | A (+$7,600) — cờ vàng |
| Platform cần 0.4 FTE (+$30K) | $114,400 | $128,000 | A (+$13,600) |
| Migration ×2 **VA** ghost $2K | $88,000 | $148,000 | **A** — điểm break của quyết định |

**Break-even:** B thắng A cho tới khi **≥ 2 biến xấu cùng lúc** (overrun ×2 VÀ ghost baseline < $2K/tháng, hoặc platform cần ≥ 0.38 FTE). Kể cả khi năm 1 thua, dòng chảy tháng B rẻ hơn A **$3,866/tháng** → tích lũy bắt đầu dương ở **tháng 16**. Kết luận đưa vào ADR: *"B robust với sai lệch đơn lẻ; chỉ thua khi nhiều biến xấu cùng lúc — xác suất chấp nhận được, revisit sau 90 ngày sẽ bắt."*

**Bước 4 — Cost of delay của việc KHÔNG quyết định:**

| Thành phần CoD/tháng | Số tiền | Cách tính |
|---|---|---|
| Burn đang xảy ra (ghost + firefighting + overwrite) | **$8,700** | $4.2K + $3.0K + $1.5K — số đo, confidence cao |
| Rủi ro finding PCI (rải đều) | **≈ $800** | $10K remediation ước lượng ÷ 12 tháng, confidence thấp |
| **Tổng CoD** | **≈ $9,500/tháng** | ≈ $2,180/tuần |

- Còn **10 tuần** tới audit → trì hoãn quyết định tối đa ≈ **$21.8K**, cộng rủi ro finding (không tính vào CoD vì là deadline cố định).
- **Consultation** 7 team × 1.5h × $100 = **$1,050** — bằng **3.5 ngày CoD**: tham vấn là khoản đầu tư rẻ nhất trong quyết định này.
- Nếu RFC trôi 4 tuần không chốt vì thiếu decider → mất **$38K** — *lỗi process, không phải lỗi kỹ thuật* (cùng bài học Lesson 44).

**Bước 5 — ROI của quyết định:**

```text
Tiết kiệm ròng NĂM 1 (đã gồm migration):  A − B = $114,400 − $98,000 = $16,400
Tiết kiệm NĂM 2+:                         $114,400 − $68,000  = $46,400/năm
Tích lũy 3 năm:                            $343,200 − $234,000 = $109,200
Payback (dòng chảy, tách migration 3 tháng đầu): ≈ tháng 8

Break-even nhạy nhất: dù migration overrun ×2,
B vẫn thắng tích lũy từ tháng 16 — "lỗ ngắn hạn, thắng dài hạn"
không phải lý do để hoãn, mà là lý để đặt revisit date.
```

**Bước 6 — Org governance metrics (dashboard 6 số, Principal review hàng quý):**

Drift đã có metric ở 11.2 — đây là bộ đủ cho cả quyết định này. Baseline lấy từ 3 tháng trước khi chuẩn hóa; "thực tế" là số sau 6 tháng — bằng chứng để *defend* cả practice lẫn quyết định:

| Metric | Baseline | Target 6 tháng | Thực tế 6 tháng | Cách đo |
|---|---|---|---|---|
| **Drift rate** (resource ngoài pipeline/tháng) | 38 | ≤ 6 | **5** | Nightly `plan -detailed-exitcode` + AWS Config aggregator |
| **Lead time** request → resource, median | 3.5 ngày | ≤ 1 ngày | **6 giờ** | Timestamp ticket → CI apply |
| **% resource có required tag + owner** | 41% | ≥ 95% | **97%** | AWS Config rule `required-tags` chạy hàng ngày |
| **Ghost cost/tháng** | $4,200 | ≤ $800 | **$600** | Cost Explorer, resource không match state |
| **State incident** (apply đồng thời/ghi đè) | 2/tháng | 0 | **0** | Incident log, tag `source=state` |
| **PCI finding** liên quan change control | 4/năm | 0 | **0** | Audit report |

**Cách vận hành governance quanh dashboard này:**

- **Owner:** Staff Platform duy trì; **Principal review hàng quý** — metric vượt 2 lần target → mở RFC cải thiện process (tự kiểm: governance cũng cần ADR).
- **Chống gaming:** không thưởng theo *số resource được import* (khuyến khích import rác) — thưởng drift ↓ và lead time ↓. Chất lượng đo bằng *incident không tái diễn*, không bằng độ dài runbook.
- **Nguyên tắc:** quyết định không có metric theo dõi sau khi ship = **nợ kỹ thuật chưa khai báo** — revisit date mà không có số để so sánh thì chỉ là lịch hẹn cảm tính.

### 11.7 Templates & framework cho Principal

Bullet-point chung chung không scale — Principal cần **artifact cụ thể** mà team copy-paste được ngay. (Decision ladder 6 bước và Design doc 1 trang: xem Lesson 44 — cùng khung, ở đây chỉ thêm 3 artifact chuyên biệt IaC.)

**Template A — Module RFC checklist** (tick hết mới publish lên registry):

```text
MODULE RFC CHECKLIST — trước khi publish
□ Tên + owner + Slack channel (ai support khi break?)
□ Interface: inputs ≤ 10; outputs đủ cho 3 use case thật
□ Versioning: semantic (breaking = major);
  deprecation policy: giữ ≥ 2 minor version
□ Test: terraform validate + fmt + 1 plan fixture
□ README với VÍ DỤ copy-paste được (không chỉ description)
□ Security mặc định: encryption, no public access,
  required tags (liên quan metric % tag ở 11.6)
□ Cost estimate (infracost) cho defaults — module phải
  rẻ mặc định, đắt phải opt-in
□ Migration path: consumer hiện tại upgrade bằng
  bump `source` version — có doc step-by-step
□ Rollback: pin version cũ có còn plan được không?
□ SLA: review PR module ≤ 1 ngày; incident ≤ 1 giờ
□ Ai migrate consumer cũ khi breaking change?
  (Câu trả lời "tự họ" = chưa có câu trả lời)
```

**Template B — State ownership RACI** (dán vào wiki platform, xem 11.1):

| Tài sản | R (làm) | A (chịu) | C (tham vấn) | I (biết) |
|---|---|---|---|---|
| tfstate env prod (S3 + lock) | Platform | Staff Platform | Payments, Compliance | 7 team |
| Backend key namespace / workspace layout | Platform | Staff Platform | Team TLs | 7 team |
| Module registry + versioning | Team tạo module | Staff Platform | Consumer teams | 7 team |
| SCP + break-glass flow | Security | Principal | Platform, Data | 7 team |
| Drift nightly job + alert | Platform | Staff Platform | — | FinOps |
| Quarterly state DR drill (11.8) | Platform | Staff Platform | Compliance | — |

**Quy tắc RACI:** 1 A duy nhất, không có "A chung"; team bị ảnh hưởng phải xuất hiện ở cột C; mọi thay đổi RACI đi qua PR vào repo governance — không họp miệng.

**Template C — Drift governance framework** (cadence cố định, không phải "khi nào nhớ"):

| Chu kỳ | Việc | Owner | Output |
|---|---|---|---|
| **Hàng đêm** | `terraform plan -detailed-exitcode` cho 3 env | CI | Exit 2 → alert Slack có link plan |
| **Hàng tuần** | Drift triage 30 phút: root cause theo 11.2 (quy trình? kỹ năng? emergency?) | Platform + team có resource | Ticket fix hoặc import; không blame |
| **Hàng tháng** | Ghost cost review với FinOps; tag compliance report | Platform | Dashboard cập nhật; ghost > $800 → escalation |
| **Hàng quý** | DR drill restore state (11.8) + review Module RFC đang open | Staff Platform | Drill report ≤ 1 trang |
| **Khi incident** | Break-glass: role tạm có audit log, tự revoke sau 2 giờ | On-call | Tự apply về Terraform trong 24h — không để drift ngủ |

**Khi nào dùng artifact nào** (quyết định IaC):

| Phân loại | Artifact | Thời gian | Ai approve |
|---|---|---|---|
| Reversible · 1 team (thêm module, đổi instance type) | PR + Module RFC checklist | 1 ngày | Tech Lead |
| Reversible · nhiều team (bắt đầu dùng backend chuẩn) | RFC-lite + RACI cập nhật | 3–5 ngày | Staff Platform |
| One-way · 1 team (migrate state) | Design doc 1 trang + backup plan + freeze window | 1 tuần | Staff + affected lead |
| One-way · nhiều team / đụng compliance | RFC đầy đủ + TCO/sensitivity + ADR | 2–3 tuần (review 5 ngày) | Principal (facilitator) |

### 11.8 Disaster recovery drill

**Quarterly:**
1. Restore state từ S3 version cũ vào workspace `drift-test`
2. Chạy plan
3. Đảm bảo runbook viết sẵn hoạt động

**State không được restore = chưa có DR.**

**Runbook mẫu:**
```markdown
# State Recovery Runbook

## Tình huống
State bị corrupt hoặc mất

## Các bước
1. Xác định backend key: `env:/prod/terraform.tfstate`
2. List S3 versions:
   ```bash
   aws s3api list-object-versions \
     --bucket acme-tfstate-prod \
     --key prod/terraform.tfstate
   ```
3. Download version gần nhất trước sự cố:
   ```bash
   aws s3api get-object \
     --bucket acme-tfstate-prod \
     --key prod/terraform.tfstate \
     --version-id <VERSION_ID> \
     backup.tfstate
   ```
4. Verify backup:
   ```bash
   cat backup.tfstate | python3 -m json.tool > /dev/null && echo "OK"
   ```
5. Restore:
   ```bash
   terraform state push backup.tfstate
   ```
6. Verify:
   ```bash
   terraform plan  # phải clean hoặc chỉ có drift nhỏ
   ```

## Contact
- Platform team: #platform-slack
- On-call: PagerDuty
```

### 11.9 Nối lesson 53/55

**Lesson 53 (GitOps):**
- Apply từ CI (OIDC) → state backend là điểm hội tụ duy nhất
- Plan trong PR, apply từ main

**Lesson 55 (Secrets Management):**
- Secrets trong state → chuyển sang secrets manager trước
- State đã là "bảo mật khó" → không thêm secret vào

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1 — KHÔNG đáp án)

### Câu hỏi ngắn (5 câu)

**Câu 1:** State file gồm những phần chính nào và `serial`/`lineage` dùng để làm gì?

**Câu 2:** Phân biệt *config drift* và *state drift*; mỗi loại biểu hiện trong `terraform plan` ra sao?

**Câu 3:** `terraform state rm` khác `terraform destroy` như thế nào? Khi nào dùng cái nào?

**Câu 4:** Workspaces chia sẻ những gì và không chia sẻ những gì giữa môi trường dev và prod?

**Câu 5:** Vì sao production backend nên có cả encryption, versioning VÀ locking — thiếu từng cái sẽ ra sao?

### Câu hỏi tình huống (3 câu)

**Câu 6:** Sau khi apply, đồng nghiệp báo `Error: Error acquiring the state lock` — bạn chẩn đoán và xử lý từng bước (bao gồm cả khi lock "zombie")?

**Câu 7:** Đêm qua someone tạo tay 2 EKS cluster ngoài Terraform. Sáng nay cost dashboard cảnh báo. Bạn lập kế hoạch đưa chúng vào quản lý mà không đụng đến service đang chạy (import path, verification, rollback)?

**Câu 8:** Team bạn có 4 env trong 1 workspace với `terraform.workspace` switch; 1 dev apply nhầm code staging lên state prod. Bạn thiết kế lại cách cách ly môi trường như thế nào? Trình bày trade-off đã chọn.

### Câu hỏi phân tích (2 câu)

**Câu 9:** Phân tích: vì sao "Terraform plan clean" không đồng nghĩa với "infra sạch"? Đưa ra tối thiểu 3 kịch bản plan clean nhưng reality khác.

**Câu 10:** So sánh dài hơn: monorepo+workspaces vs multi-repo+backend-per-repo cho tổ chức 50 kỹ sư, 8 services, compliance (audit log) — bạn chọn gì và tại sao?

### Câu hỏi mở Staff (1 câu)

**Câu 11:** Công ty bạn đang cân bằng giữa "mọi thứ qua Terraform module chung" và "team tự do tạo resource". Thiết lập nguyên tắc, metric đo lường (drift rate, lead time, onboarding time) và ngưỡng cảnh báo bạn sẽ đặt.

---

## PART 13 — Flashcards (≥5)

**Flashcard 1:**
- **Q:** Terraform state lưu gì và vì sao nó không phải ground truth?
- **A:** Map resource→ID, metadata, outputs, cache để plan; ground truth là cloud API → state chỉ là "nhận thức" gần nhất, lệch = drift.

**Flashcard 2:**
- **Q:** `terraform refresh` vs `terraform apply -refresh-only` vs `refresh=true`?
- **A:** Refresh cập nhật state theo thực tế (plan mặc định có refresh); `-refresh-only` apply *chỉ* cập nhật state, không đổi infra.

**Flashcard 3:**
- **Q:** DynamoDB lock trong S3 backend dùng mechanism gì?
- **A:** Conditional PutItem trên item lock → chỉ 1 client tạo được lock; giá trị chứa LockID/OperationInfo.

**Flashcard 4:**
- **Q:** Workspace đổi gì trong state backend?
- **A:** Chỉ đổi *key/prefix* (`env:/<name>/terraform.tfstate`) → cùng backend, cùng credentials, cùng code.

**Flashcard 5:**
- **Q:** Khi nào `state mv` cần, khi nào cần `mv` trên cloud + `state rm`/`import`?
- **A:** Đổi *địa chỉ* trong code (refactor) → state mv. Đổi *tài nguyên thật* (tên bucket thực tế) → thay đổi code rồi import/replace có kiểm soát.

**Flashcard 6:**
- **Q:** `.terraform.lock.hcl` lock cái gì?
- **A:** Phiên bản *provider* (checksums), KHÔNG lock phiên bản module → module version pin bằng tham số `version=` trong source.

**Flashcard 7:**
- **Q:** Dấu hiệu "workspace sai cách ly" là gì?
- **A:** Credentials/backend/variable file dùng chung; chỉ đổi bằng lệnh select → rủi ro apply nhầm env.

**Flashcard 8:**
- **Q:** 3 lớp bảo vệ state production?
- **A:** Encrypt at rest (SSE/KMS), IAM least-privilege + bucket policy, locking + versioning/backup + audit (CloudTrail/Access Logs).

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 ý chính

1. **State là bộ nhớ nhận thức của Terraform** — cần đúng (không mất), sạch (không lệch), và được khóa (không ghi trùng).

2. **Drift có 2 mặt:** code ≠ state (sửa bằng apply) và state ≠ cloud (refresh/import/đưa về pipeline) — cả hai đều là *tín hiệu quy trình*, không chỉ lỗi kỹ thuật.

3. **Modules là API nội bộ:** pin version, validate input, test bằng `terraform test`; abstraction có chi phí.

4. **Workspaces tiện cho nhiều env cùng loại;** khi credentials/compliance cần cách ly → tách backend config, directory hoặc repo.

5. **Production checklist:** S3+DynamoDB+KMS+versioning, plan trong PR, OIDC từ CI, drift job hàng đêm, runbook restore state.

### Completion criteria (đánh giá đạt)

- [ ] Giải thích được vòng lặp reconciliation (config → state → API) và chỉ ra state nằm ở đâu
- [ ] Hoàn thành Lab 54.1 với plan exit code 2 → 0 đúng quy trình
- [ ] Hoàn thành Lab 54.2: 2 workspace, 2 state key, module validate + test
- [ ] Viết được đoạn code backend S3 + DynamoDB và giải thích từng field
- [ ] Trả lời được câu 6–8 (tình huống lock, import drift, cách ly env) không cần tài liệu
- [ ] Nêu 3 lỗi production nghiêm trọng nhất của state và biện pháp phòng ngừa tương ứng

### Chuẩn bị sang lesson_55 (Secrets Management)

State hiện lưu plaintext nhiều secret → bài sau:
- Cloud KMS encryption
- Secret injection khi apply
- Không commit `.tfvars` nhạy cảm
- OIDC từ CI thay vì access key static

---

**Hết Lesson 54.**
