# Lesson 53: CI/CD Pipelines and GitOps — Quality Gates, ArgoCD, Flux

> **Stage 5 – Infrastructure & DevOps (Senior Backend → Staff) | Bài trước: [Lesson 52 – Kubernetes Core](lesson_52.html) · Bài sau: [Lesson 54 – Terraform Infrastructure as Code](lesson_54.html)**
> **CI/CD & GitOps từ Zero đến Production: Quality Gates, ArgoCD & Flux — Pipeline tự tin, hạ tầng tự đồng bộ**
> Ngôn ngữ/tech: GitHub Actions · ArgoCD · Flux · cosign · Trivy · SOPS · kind · kustomize
> Estimated time: 90–120 phút · Từ vựng: ~4.500+ từ tiếng Việt

---

## PART 1 – Learning Objectives (Mục tiêu học tập)

**Tên bài:** *CI/CD Pipelines and GitOps: Quality Gates, ArgoCD, Flux*

**Module:** Infrastructure & DevOps (Stage 5)

Khi xong bài này, bạn sẽ:

1. **Phân biệt** push-based CI/CD (Jenkins/GitHub Actions deploy) vs pull-based GitOps (controller trong cluster đọc Git).
2. **Giải thích** "quality gate" là gì: unit test, coverage threshold, SAST, container scan, SBOM, image signing — gate nào chặn PR, gate nào chặn release.
3. **Viết** pipeline GitHub Actions đầy đủ: lint → test → build → scan → sign → push, chạy lại được locally (act) và cho kết quả mong đợi.
4. **Triển khai** ArgoCD Application và Flux Kustomization/GitRepository, giải thích vòng lặp reconciliation.
5. **Nhận diện & xử lý** drift, sync failure, split-brain (kubectl apply cạnh tranh với GitOps).
6. **Đánh giá** trade-off ArgoCD vs Flux, GitHub Actions vs GitLab CI, monorepo vs polyrepo.
7. **Tiêu chí hoàn thành:** qua 3 lab + trả lời đúng ≥8/11 câu assessment + nhớ ≥8/10 flashcards.

**Prerequisites:** bài 52 (Kubernetes Core — Pod/Deployment/Service/ConfigMap), kiến thức Git branch/PR, Docker build cơ bản.

**Liên hệ bài trước/sau:**
- **Bài 52** cho bạn đối tượng chạy trong cluster (Deployment, Service, ConfigMap) — nhưng *ai tạo* chúng, *bằng cách nào*, và *ai giữ cho chúng đúng* vẫn là câu hỏi bỏ ngỏ.
- **Bài 53 (bài này)** trả lời: lớp *điều khiển* phía trên — CI kiểm chứng artifact, GitOps controller giữ trạng thái cluster khớp Git.
- **Bài 54** mở rộng: Terraform điều khiển hạ tầng *ngoài* cluster (network, cluster itself) — "GitOps điều khiển app, Terraform điều khiển nền tảng".

**Checklist objectives** (tick được khi học xong):

- [ ] Giải thích được push vs pull deploy model
- [ ] Liệt kê được 7 quality gate và gate nào chặn PR / chặn release
- [ ] Viết được 1 pipeline GitHub Actions có ≥5 gate
- [ ] Giải thích vòng reconcile observe → diff → act
- [ ] Phát hiện & xử lý drift, split-brain, prune sai
- [ ] Chọn được ArgoCD vs Flux cho một scenario cụ thể

---

## PART 2 – Problem First (Mở đầu bằng vấn đề)

### Kịch bản: "Thứ Sáu đen"

Đội platform 12 người vận hành 3 môi trường: dev, staging, prod. Mỗi lần deploy, một kỹ sư chạy tay:

```bash
kubectl apply -f k8s/prod/payment-api.yaml   # file local trên laptop, KHÔNG phải từ Git
```

Sự thật sau 11 tháng:
- File `payment-api.yaml` trên máy prod lead **lệch 11 tháng** so với Git — replica=1 (Git ghi 3), resource limit không có, image tag `:latest`.
- Một dev nửa đêm `kubectl edit` sửa `image` trực tiếp trên cluster để "chữa cháy" một lỗi — không ai biết, không có audit.
- Pipeline CI chỉ chạy unit test. Image base chứa CVE critical — không ai scan. Không có ký (signing), không có SBOM.
- Đêm sự cố: rollback = chạy lại lệnh tay lúc 2 giờ sáng. Không ai nhớ lệnh đó là gì. File apply lần cuối ở đâu?

**Số liệu minh họa (case study mô phỏng từ mô hình vận hành phổ biến, không trích dẫn báo cáo):** trước GitOps — 40 deploy/ngày, trung bình 45 phút mỗi lần rollback; sau 6 tháng áp dụng GitOps + quality gates — 0 incident config drift, rollback trung bình <3 phút (revert commit + sync).

**Câu hỏi mở (Socratic):**

1. **Vì sao "pipeline xanh nhưng prod vẫn cháy"?** Unit test pass ≠ image an toàn ≠ config đúng. Gate duy nhất là test → lỗ hổng lọt.
2. **Nếu hạ tầng là file trên Git, vì sao lại vẫn drift?** Vì không có *controller* buộc Git thành nguồn sự thật — Git chỉ là "kho lưu trữ tham khảo", cluster vẫn là thứ mọi người sửa tay.
3. **Ai có quyền `kubectl apply` prod — con người hay robot?** Câu trả lời quyết định khả năng rollback: robot (GitOps controller) có audit trail, idempotent, revert được bằng revert commit; con người thì… phụ thuộc trí nhớ lúc 2 giờ sáng.

**Kết nối bài 52:** bạn đã biết Pod/Deployment/Service. Bài này thêm lớp *điều khiển*: ai tạo đối tượng đó, bằng cách nào, và ai giữ cho chúng đúng.

---

## PART 3 – Runnable Code First (Code chạy được trước lý thuyết)

### 3.1 Ví dụ 1 — GitHub Actions pipeline với quality gates

File `.github/workflows/ci.yml`:

```yaml
name: ci-quality-gates
on:
  pull_request: { branches: [main] }
  push: { branches: [main] }
jobs:
  quality-gates:
    runs-on: ubuntu-22.04
    permissions: { contents: read, security-events: write }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: "17" }
      - name: Unit tests + coverage gate
        run: mvn -B verify -Dcoverage.line.minimum=80
      - name: SAST (Semgrep)
        uses: semgrep/semgrep-action@v1
        with: { config: "p/security-audit" }
      - name: Build image
        run: docker build -t app:${{ github.sha }} .
      - name: Trivy scan (chặn CVE critical/high)
        run: trivy image --exit-code 1 --severity HIGH,CRITICAL app:${{ github.sha }}
      - name: Sign image with cosign
        run: cosign sign --yes app:${{ github.sha }}
      - name: Push to registry
        run: echo "push app:${{ github.sha }}"
```

**Cách chạy:**
- Đẩy branch lên GitHub repo mẫu, mở PR → job chạy tự động.
- Hoặc chạy local: `act pull_request` (cần cài [act](https://github.com/nektos/act)).

**Expected output:**
- Job `quality-gates` **PASSED**, 7 bước xanh.
- Nếu hạ coverage xuống 62% → bước `Unit tests + coverage gate` **FAILED**; branch protection chặn merge PR (cần cấu hình Settings → Branches → require status checks).
- Nếu inject CVE vào base image (ví dụ `FROM ubuntu:16.04`) → Trivy step **FAILED exit 1** → job fail, PR bị chặn.

**Giải thích ngắn:** pipeline này *fail closed* — bất kỳ gate nào fail thì job fail, merge bị chặn. Không có "bỏ qua để đỡ trễ task".

### 3.2 Ví dụ 2 — ArgoCD Application

File `gitops/apps/payment-api.yaml`:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: payment-api
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/acme/gitops-infra.git
    targetRevision: main
    path: clusters/prod/payment-api
  destination:
    namespace: payment-api
    server: https://kubernetes.default.svc
  syncPolicy:
    automated: { prune: true, selfHeal: true }
    syncOptions: ["CreateNamespace=true"]
```

**Cách chạy:**
```bash
kubectl apply -f gitops/apps/payment-api.yaml
argocd app wait payment-api --health
# Thử "chữa cháy" tay:
kubectl edit deployment payment-api -n payment-api   # đổi replicas 2 → 5
```

**Expected output:**
- `argocd app get payment-api` → **Synced + Healthy**.
- Sau khi sửa tay: trạng thái **OutOfSync** → controller detect → **selfHeal** kéo về replicas=2 theo Git trong **<30s**.

**Giải thích:** `selfHeal: true` là "robot có thẩm quyền cuối cùng" — cluster phải khớp Git, không phải khớp lệnh tay gần nhất.

### 3.3 Ví dụ 3 — Flux Kustomization

`clusters/staging/flux-system/gotk-components.yaml` (bootstrap) + resource:

```yaml
apiVersion: source.toolkit.fluxcd.io/v1
kind: GitRepository
metadata: { name: infra, namespace: flux-system }
spec:
  interval: 1m
  url: https://github.com/acme/gitops-infra.git
  ref: { branch: main }
---
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata: { name: payment-api, namespace: flux-system }
spec:
  interval: 2m
  path: ./clusters/staging/payment-api
  prune: true
  sourceRef: { kind: GitRepository, name: infra }
  timeout: 5m
  healthChecks:
    - apiVersion: apps/v1
      kind: Deployment
      name: payment-api
      namespace: payment-api
```

**Cách chạy:**
```bash
kind create cluster --name staging
flux bootstrap github --owner=acme --repository=gitops-infra --path=clusters/staging
flux get kustomizations -w
```

**Expected output:** dòng `payment-api  Ready  True  Applied revision main@sha1:<hash>`; sửa file trên Git → trong ~2m dòng revision đổi theo.

### 3.4 Script kiểm chứng drift (gate trước khi promote)

```bash
#!/usr/bin/env bash
set -euo pipefail
kustomize build clusters/prod/payment-api > /tmp/desired.yaml
kubectl diff -f /tmp/desired.yaml || true   # exit 1 = có drift
# Nếu có diff → in ra từng dòng -/+ và script exit 1 để CI fail trước khi promote
```

**Expected:** không có diff → in "no drift"; có diff → hiển thị từng dòng `-`/`+` và exit 1.

---

## PART 4 – First Principles (Nguyên lý gốc)

1. **Git là nguồn sự thật duy nhất (single source of truth):** trạng thái mong muốn sống trong Git; cluster là *projection* của Git, không phải ngược lại.
2. **Declarative > Imperative:** khai báo "tôi muốn gì", controller lo "làm thế nào" → idempotent, audit được, diff được. `kubectl apply -f` 10 lần = kết quả như 1 lần.
3. **Reconciliation loop** (mượn từ Kubernetes): observe → diff → act → repeat; ArgoCD/Flux chỉ là Kubernetes controller áp dụng mô hình này cho Git.
4. **Shift-left quality:** càng sớm phát hiện lỗi càng rẻ — chi phí sửa tăng theo giai đoạn (PR ~1x, staging ~10x, prod ~100x — trình bày như nguyên lý kinh nghiệm, không trích số nghiên cứu cụ thể).
5. **Least privilege + machine identity:** con người không có quyền prod; robot (CI OIDC, Flux service account) có quyền tối thiểu, gắn với audit trail.
6. **Immutable artifacts:** build 1 lần, promote cùng digest qua các môi trường — không rebuild ở mỗi env (rebuild = biến mọi thứ không tái lập).
7. **Fail closed:** gate không chạy được (CI chết, scanner lỗi) = chặn, không phải "bỏ qua để đỡ trễ task".

---

## PART 5 – Deep Technical Exploration

### 5.1 Quality Gates — từng cổng một

- **Gate 1 – Static:** linter (Checkstyle/ESLint), format, typecheck; chạy <1 phút, chặn sớm.
- **Gate 2 – Unit + coverage:** ngưỡng coverage line/branch (ví dụ 80%) — coverage là *ceiling của confidence*, không phải mục tiêu; mutant testing (PIT) như gate nâng cao.
- **Gate 3 – SAST:** Semgrep/CodeQL trên diff; tuning rule set để giảm false positive:

| Rule set | Mức rủi ro | FP rate ước lượng (minh họa) | Nên chặn? |
|---|---|---|---|
| `p/security-audit` | Cao | ~30–40% | Merge-block, cần review |
| `p/owasp-top-ten` | Trung bình | ~15–25% | Merge-block |
| `p/secrets` | Cao | ~5–10% | Merge-block, fail closed |
| Custom (team) | Theo chủ đích | ~5–15% | Merge-block sau tuning |

- **Gate 4 – Dependency & container scan:** Trivy/Grype; policy: block HIGH/CRITICAL có fix version, exception cần CVE waiver có hạn.
- **Gate 5 – SBOM & provenance:** CycloneDX SBOM mỗi build; SLSA L2/L3 — ký predicate để downstream verify.
- **Gate 6 – Image signing (cosign)** + policy admission (Kyverno/OPA Gatekeeper: "chỉ nhận image đã ký từ registry của ta") — gate *trên đường vào cluster*, nối CI với PART 5.3.
- **Gate 7 – Integration/e2e:** testcontainers cho integration; e2e trên ephemeral namespace.

**Thứ tự & parallelization:** lint/test song song với build; scan sau build; sign sau push.

**Quality gate ≠ test suite:** gate là *chính sách* (policy) gắn với điều kiện merge/release; test là dữ liệu đầu vào. Gate nói "test phải pass"; test đưa ra pass/fail.

### 5.2 ArgoCD — kiến trúc chi tiết

**Components:**
- **repo-server:** clone repo, render (kustomize/helm/directory) → manifest.
- **application-controller:** reconcile — so sánh desired (từ Git) vs actual (từ cluster).
- **server/API + UI:** web UI, CLI (`argocd`), REST API.
- **dex/SSO:** đăng nhập OAuth/OIDC.
- **Redis:** cache kết quả diff.
- **ApplicationSet:** generator multi-tenancy (một template → nhiều Application).
- **AppProject:** RBAC + source/destination whitelist (deny-by-default).

**Sync mechanisms:**
- UI/CLI/`argocd app sync` (manual).
- Webhook (GitHub/GitLab → repo-server, push notification).
- Polling (mặc định 180s).
- Auto-sync + `selfHeal` + `prune`.

**Diffing:** standard vs directory vs kustomize vs helm; 3-way merge khi `CreateNamespace`/server-side apply.

**Progressive delivery:** Argo Rollouts cùng hệ (canary/blue-green, metric analysis Prometheus) — lớp kế tiếp của delivery.

**Multi-cluster:** cluster creds (in-cluster token, cert, AWS IAM Authenticator) — mỗi cluster 1 Application destination.

### 5.3 Flux — kiến trúc chi tiết

**Controllers (modular toolkit):**
- **source:** GitRepository / HelmRepository / OCIRepository.
- **kustomize:** Kustomization (áp dụng manifest từ source).
- **helm:** HelmRelease.
- **notification:** alert (Slack/PagerDuty/GitHub).
- **image automation:** ImageRepository → ImagePolicy → ImageUpdateAutomation — tag mới tự commit vào Git ("auto-merge có kiểm soát").

**Secret:** SOPS + age/MKS encryption cho Secret trong Git; External Secrets Operator như alternative.

**Điểm khác cốt lõi:** Flux là *modular toolkit* bạn lắp từng mảnh; ArgoCD là *một ứng dụng* có UI, RBAC, ApplicationSet sẵn.

### 5.4 Drift, sync failure, split-brain

**Các loại drift:**
- Resource bị sửa tay → selfHeal xử lý.
- Resource bị *xóa* ngoài Git → prune handling.
- Object thuộc controller khác (CRD ownership) → conflict.
- Namespace sai / thiếu → Apply fail.

**Sync failure modes:**
- Webhook bị bỏ lỡ + polling interval dài → cửa sổ sync trễ.
- repo-server OOM với monorepo lớn → shard / tăng `--repo-server-timeout`.
- Hook deploy fail (PreSync/Sync/PostSync của ArgoCD, `SkipHooks`).
- Health check timeout → App "Progressing" kẹt.

**Split-brain:** CI deploy image mới bằng `kubectl set image` trong khi ArgoCD selfHeal kéo về digest cũ → "flapping". **Nguyên tắc:** 1 đường vào cluster duy nhất = GitOps controller; CI chỉ *đẩy artifact + commit Git*, không chạm cluster.

Drift detection scheduling & `argocd app diff` trong CI làm "pre-merge visibility".

### 5.5 Security & supply chain

- OIDC từ GitHub Actions → cloud/registry (không long-lived key).
- Cosign keyless signing.
- Kyverno ClusterPolicy `verifyImages`.
- Branch protection + CODEOWNERS cho `gitops/` path (2 người approve khi đổi prod).
- Audit: `git log` cho ai đổi gì + Flux/Argo events cho ai sync lúc nào.
- Secret không để trần trong Git: SOPS encrypted file, External Secrets → cloud KMS/Vault.
- History Git đã lỡ leak → **rotate credential** (không chỉ revert file).

---

## PART 6 – Visual Explanation (Mermaid — 3 sơ đồ)

### 6.1 Flowchart — Quality-gate pipeline

```mermaid
flowchart TD
    A[Developer push / PR] --> B[Lint + Unit test<br/>+ Coverage gate]
    B -->|FAILED| X1[Block merge<br/>PR red]
    B -->|PASSED| C[Build image]
    C --> D[Trivy scan<br/>HIGH/CRITICAL]
    D -->|FAILED| X2[Block merge<br/>CVE found]
    D -->|PASSED| E[Sign image cosign<br/>+ SBOM CycloneDX]
    E --> F[Push to registry<br/>by digest]
    F --> G[Git commit GitOps<br/>bump digest]
    G --> H[ArgoCD/Flux controller<br/>reconcile]
    H --> I[Cluster: Deployment<br/>image by digest]
    I --> J{Admission<br/>Kyverno verifyImages}
    J -->|unsigned| X3[Reject Pod]
    J -->|signed OK| K[Pod running]
    style X1 fill:#ff6b6b,color:#fff
    style X2 fill:#ff6b6b,color:#fff
    style X3 fill:#ff6b6b,color:#fff
```

### 6.2 SequenceDiagram — Vòng lặp GitOps reconcile (ArgoCD selfHeal)

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant Git as Git Repo
    participant RS as repo-server
    participant AC as application-controller
    participant API as kube-apiserver
    participant UI as ArgoCD UI

    Dev->>Git: commit image digest mới
    Git-->>RS: poll/webhook (180s)
    RS->>RS: clone + render manifest
    RS-->>AC: desired state
    AC->>API: GET actual state
    AC->>AC: diff desired vs actual
    alt diff rỗng
        AC-->>UI: Synced + Healthy
    else có diff
        AC->>API: apply patch (selfHeal)
        API-->>AC: applied
        AC-->>UI: OutOfSync → Synced
    end

    Note over Dev,API: Nhánh drift — dev sửa tay
    Dev->>API: kubectl edit replicas 2→5
    API-->>AC: actual lệch Git
    AC->>API: revert về replicas=2 theo Git
    AC-->>UI: OutOfSync → Synced (selfHeal)
```

### 6.3 Flowchart — So sánh ArgoCD vs Flux trong cùng pipeline CI

```mermaid
flowchart LR
    CI[CI: build + test + scan + sign] --> A1
    CI --> B1
    subgraph ArgoCD [ArgoCD — ứng dụng tích hợp]
        A1[Application] --> A2[UI / AppProject / ApplicationSet]
        A2 --> A3[Argo Rollouts<br/>canary/blue-green]
    end
    subgraph Flux [Flux — modular toolkit]
        B1[GitRepository] --> B2[Kustomization]
        B2 --> B3[Image automation<br/>ImageRepository→Policy→Update]
        B3 --> B4[Notification]
    end
    A3 --> CL[Cluster]
    B4 --> CL
```

**Bảng trạng thái sync:**

| ArgoCD | Ý nghĩa | Flux | Ý nghĩa |
|---|---|---|---|
| Synced | Đã khớp Git | Ready | Đã apply + health OK |
| OutOfSync | Lệch Git | Reconciling | Đang reconcile |
| Degraded | Lỗi health | Stalled | Apply lỗi / timeout |
| Progressing | Đang tiến hành | NotReady | Chưa sẵn sàng |

---

## PART 7 – Real-World Engineering

- **Branch & env strategy:** trunk-based + env folders trong Git (`clusters/dev|staging|prod`) + promote bằng PR đổi image digest trong file; release branch (v1.x) khi cần backport.
- **Monorepo vs polyrepo cho gitops-infra:** monorepo = diff một PR thấy tất cả env nhưng cần path filter + CODEOWNERS chặt; polyrepo = tách theo team, tách quyền & rate limit.
- **Progressive delivery:** Argo Rollouts canary 10% → 50% → 100% dựa trên Prometheus SLO (error rate, latency p99) — nối tiếp bài 52 (Deployment strategies).
- **Secrets & config:** SOPS+age cho GitOps repo; External Secrets Operator cho dynamic; configmap giữ giá trị "dumb", logic giữ trong code.
- **Multi-tenancy:** Argo AppProject namespace isolation; Flux impersonation `spec.serviceAccountName` per tenant.
- **Observability của pipeline:** DORA metrics (deploy frequency, lead time, CFR, MTTR) như *đo chất lượng* pipeline; GitHub Actions cache/remote runner để giảm CI time; job concurrency group tránh 2 deploy prod cùng lúc.
- **Migrating từ Jenkins** — 4 phase:

| Phase | Hành động | Rủi ro |
|---|---|---|
| 1 | Jenkins giữ build artifact, thêm GitOps sync cho staging | Staging lệch prod |
| 2 | Thêm quality gates (scan/sign) vào CI | False positive gây blocked PR |
| 3 | Prod chuyển GitOps, Jenkins chỉ build | Dual-write nếu chưa xóa đường cũ |
| 4 | Decommission Jenkins deploy job | Pipeline cũ còn token/quota |

---

## PART 8 – Failure Scenarios (Kịch bản thất bại)

Mỗi tình huống: **triệu chứng → nguyên nhân → phát hiện → khắc phục**.

1. **Drift "vô hình":** dev `kubectl edit` prod lúc nửa đêm, selfHeal bật nhưng ArgoCD controller đang crash → prod chạy config sai 6 giờ.
   - *Phát hiện:* App health + alert `argocd_appinfo.sync.status != Synced`.
   - *Khắc phục:* alert on controller crashloop, watchdog ngoài cluster.

2. **Flapping/split-brain:** job CI legacy còn `kubectl apply` → controller selfHeal kéo về → CI push lại → lặp vô hạn, CPU apiserver tăng.
   - *Khắc phục:* xóa đường deploy cũ, chỉ GitOps có quyền write (RBAC).

3. **`:latest` tag trong prod:** image tag không digest → rollback "giữ nguyên tag" nhưng nội dung đã đổi.
   - *Khắc phục:* reference bằng digest, image automation chỉ bump digest đã ký.

4. **Webhook chết lặng:** GitHub webhook fail 500, polling 180s bình thường vẫn OK — đến khi repo-server cache lỗi → sync trễ 10 phút giữa sự cố.
   - *Khắc phục:* alert webhook delivery, giảm interval cho cluster quan trọng.

5. **Sync hook fail giữa chừng:** PreSync migration SQL fail → App Degraded, half-applied.
   - *Khắc phục:* hook `failurePolicy: abort`, migration backward-compatible (expand-contract) — nối bài database-migration.

6. **Prune quét nhầm:** đổi tên path trong Kustomization → resource cũ bị prune + resource mới chưa ready → downtime.
   - *Khắc phục:* `prune: false` khi rename, review diff trước, `argocd app diff` trong PR.

7. **Monorepo repo-server OOM:** 5.000 manifests → memory limit 1Gi, repo-server CrashLoop.
   - *Khắc phục:* tăng resources, split path, sparse checkout.

8. **Secret leak trong lịch sử Git:** commit plaintext → dù revert vẫn trong history.
   - *Khắc phục:* rotate ngay (credential mới), rewrite history + force push có kế hoạch, audit bằng gitleaks trong CI (gate mới).

9. **AppProject RBAC sai:** team B deploy được resource team A (destination namespace sai).
   - *Khắc phục:* deny-by-default, test policy bằng CI.

10. **Clock/timing trong canary:** metric server chậm → Rollouts promote sớm khi error đang tăng.
    - *Khắc phục:* `maxSurge`, interval/matches ngưỡng chặt, abort condition.

---

## PART 9 – Engineering Trade-offs (bảng bắt buộc)

| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi… | Chọn B khi… |
|---|---|---|---|---|
| GitOps controller | ArgoCD: UI mạnh, AppProject, ApplicationSet, Rollouts sẵn | Flux: modular, lõi Kubernetes-native, image automation tự nhiên | Team cần onboarding nhanh, multi-cluster UI, SSO | Đã quen kustomize, muốn lắp từng mảnh, tự động bump image |
| CI platform | GitHub Actions: OIDC native, marketplace | GitLab CI: integrated, runner tự host | Repo trên GitHub | Đã dùng GitLab, cần runner on-prem |
| Deploy model | Push: CI chạy kubectl | Pull: controller trong cluster | Cluster ít, firewall đơn giản | Prod nhiều cluster, cần audit + least privilege |
| Env topology | Folder-per-env trong 1 repo | Repo per env/team | Team nhỏ, đổi 1 PR thấy all | Đa team, tách quyền & rate limit |
| Promote image | Digest promote (build 1 lần) | Rebuild per env | Đúng "immutable artifact" | Build flag/env khác nhau (cẩn thận: diverge) |
| Secret store | SOPS trong Git (đơn giản) | Vault/External Secrets (dynamic, rotation) | Team nhỏ, ít secret | Secret nhiều, cần lease/rotation |
| Delivery | Rolling (bài 52) | Canary qua Argo Rollouts | Risk thấp | Muốn guardrail theo SLO |
| Gate coverage | Ngưỡng cố định 80% | Ratchet (không giảm so với baseline) | Dự án mới | Code legacy đang tăng coverage |

---

## PART 10 – Hands-on Labs (3 lab, mỗi lab có acceptance criteria)

### Lab 1 — Pipeline quality gates với GitHub Actions

**Task:** viết `ci.yml` gồm lint → unit test + coverage gate ≥80% → docker build → Trivy scan block HIGH/CRITICAL → cosign ký → output SBOM; thêm secret scanning (gitleaks); cấu hình branch protection bắt job xanh.

**Deliverable:** 1 file workflow + 1 ảnh/log run PASSED + 1 log run FAILED có chủ đích (inject test fail / giảm coverage / thêm CVE).

**Acceptance criteria:**
- (a) PR với coverage 62% bị chặn merge;
- (b) image chứa CVE HIGH bị Trivy block exit 1;
- (c) `cosign verify` trên image vừa ký thành công;
- (d) thời gian pipeline <8 phút trên runner 2 vCPU;
- (e) không có secret plaintext trong log.

**Starter (Java 17 + Maven):** `pom.xml` bật JaCoCo với `line.minimum=80`; test class mẫu `PaymentServiceTest` với assertion branch coverage đủ.

### Lab 2 — ArgoCD GitOps với drift detection & rollback

**Task:** kind cluster + ArgoCD install; tạo Application cho app `payment-api` (Deployment 2 replicas + Service + ConfigMap) theo path `clusters/staging/`; bật auto-sync + selfHeal + prune; tạo thay đổi trên Git (bump image digest) và thay đổi trực tiếp trên cluster.

**Deliverable:** script demo `demo.sh` + log `argocd app get/diff/wait` cho 3 tình huống.

**Acceptance criteria:**
- (a) sau khi `kubectl edit` replicas=5, trong ≤60s cluster quay về 2 theo Git;
- (b) commit đổi image → App Synced với revision mới, pod restart theo rolling update;
- (c) `argocd app history` cho thấy đúng 2 revisions, rollback về revision 1 chạy được trong <2 phút;
- (d) xoá 1 resource khỏi Git → prune xoá trong cluster;
- (e) webhook/polling được ghi nhận (log sync reason).

**Starter manifest (`clusters/staging/payment-api/deployment.yaml`):** Deployment 2 replicas, image `ghcr.io/acme/payment-api@sha256:<digest>`, liveness/readiness probe theo bài 52.

### Lab 3 — Flux + image automation + SOPS (nâng cao)

**Task:** Flux bootstrap repo; 1 Kustomization cho staging có healthChecks; bật image automation để tag `app:v1.x.y` mới tự tạo commit bump digest; mã hoá 1 Secret bằng SOPS+age trong Git.

**Deliverable:** `flux get all` + log image automation commit + secret encrypted nhưng `kubectl get secret` giải mã đúng.

**Acceptance criteria:**
- (a) push tag mới → ≤3 phút có commit tự động trong Git và pod chạy digest mới;
- (b) `flux reconcile` sau khi xoá tay resource → trạng thái Ready trở lại;
- (c) `sops -d` giải mã đúng, file trong Git không chứa plaintext;
- (d) tách biệt được lỗi source (GitRepository NotReady) vs lỗi apply (Kustomization Stalled) qua log.

---

## PART 11 – Staff Engineer Perspective

- **Golden path vs ad-hoc:** platform team cung cấp template pipeline + template ApplicationSet; team product chỉ điền app — guardrail bằng template, không bằng wiki nhắc nhao.
- **Khi nào KHÔNG cần GitOps:** cluster ephemeral ngắn hạn, ML training job 1 lần, vendor SaaS — đừng biến mọi thứ thành CRD.
- **Debate thật trong tổ chức:** gate quá nhiều → developer tìm cách "cải thiện" (skip label, flaky-test rerun 3 lần) → measurement gaming. Giải pháp: gate tối thiểu ổn định + metrics CI (flaky rate <2%, CI time p95) được review như SLA.
- **Scale tổ chức:** 50 team dùng cùng 1 ArgoCD instance cần AppProject + resource quota; hoặc hub-spoke (control cluster per business unit).
- **Incident review:** mọi prod incident có nguyên nhân config → thêm gate/policy tương ứng (dòng chảy: incident → policy-as-code), giống lỗi đã xảy ra ở PART 2 nhưng có kỷ luật.
- **Cost lens:** runner minutes, repo-server/Flux overhead (ước lượng minh họa: controller ~100m CPU/256Mi), thời gian developer chờ CI — tối ưu cache, test shard, nhưng không cắt gate an ninh.
- **Đánh giá ứng viên Staff:** hỏi "team bạn deploy 40 lần/ngày mà không ai có quyền prod — bạn xây những gì?" → mong đợi trả lời qua policy, identity, reconciliation, không phải "dùng Jenkins".

### Case study đa-team: chuẩn hoá GitOps cho 8 team, 12 cluster (NovaPay)

**Scenario** (mô phỏng, số liệu minh họa): NovaPay — fintech thanh toán, 48 kỹ sư chia 8 team (Payments, Merchant API, Mobile, Risk, Data, Growth, Platform, QA), 12 cluster prod/staging + 3 cluster ephemeral cho ML. Pipeline hiện tại: GitHub Actions + `kubectl apply` trực tiếp bằng service account CI; release manager bấm tay. Quý trước đo được: **5 incident config-drift** (3 do manifest prod lệch Git sau sửa tay), rollback trung bình **45 phút**, **32–40 deploy/ngày**, nhưng chỉ 2 người có quyền `cluster-admin` (break-glass) — dev tự xin quyền đó bằng Slack. Hỏi lên bàn Principal: *"Chuẩn hoá GitOps cho 8 team trong 2 quý?"* — vì nó ràng buộc ít nhất 4 team với deadline, budget và risk tolerance khác nhau, và chuyển sang pull-based nghĩa là tước đi quyền "sửa prod bằng tay" mà vài team đang lạm dụng.

**4 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|---|---|---|
| **Payments** | 9 eng | Cần deploy đúng **tuần 6** cho đối tác ngân hàng (SLA hợp đồng **$10K/ngày phạt** nếu trễ); muốn gate mạnh nhưng sợ CI chậm |
| **Platform / Infra** | 7 eng | Nhân sự on-call 2 người; muốn gom `kubectl apply` tay + pipeline 5 team về GitOps để tự chủ, nhưng không có capacity migrate 12 cluster cùng lúc |
| **Mobile BFF** | 6 eng | Đang thử nghiệm trong cửa hàng ứng dụng — muốn **deploy hotfix trong 5 phút**, ghét gate chờ; coi ArgoCD là "bảo thủ" |
| **Risk (fraud)** | 5 eng | Model score cần rollout theo tỷ lệ — muốn progressive delivery, không hài lòng với deploy binary |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|---|---|---|---|
| Timeline migrate | Payments: migrate cluster payments trước tuần 6 (SLA $10K/ngày) | Platform: migrate cluster theo thứ tự rủi ro, không thể vội | Chưa ai quantify **giá của mỗi ngày chậm** ở hai phía |
| Gate vs tốc độ | Payments + Risk: gate mạnh (scan, sign, approval) | Mobile: hotfix 5 phút, gate dài = lỡ campaign | Gate chung cho mọi loại thay đổi — không phân biệt hotfix/feature |
| Ai trả tiền migrate? | Platform: GitOps là investment chung | Finance: budget Q3 đã duyệt, không có dòng migrate | Chưa ai tính **TCO của status quo** (5 incident + 45 phút rollback) |
| Quyền prod | Platform: chỉ GitOps controller có write, dev dùng PR | 3 team: giữ break-glass `cluster-admin` cho khi cần | Break-glass chưa có quy trình: ai approve, ghi log gì, bao lâu phải PR backfill |

**Cách resolve — 6 bước, Principal làm decider-facilitator:**

1. **Classify:** one-way door (đổi mô hình deploy, tước quyền tay) + multi-team → bắt buộc RFC, Principal làm decider-facilitator — không để team nào tự chốt vì mọi team đều có lý do chính đáng.
2. **Tách quyết định theo reversibility** (không gộp 3 quyết định có reversibility khác nhau thành 1):
   - (a) **Gate mới cho 2 cluster prod đầu tiên** — reversible (tắt feature flag), chốt trong 1 tuần → làm ngay;
   - (b) **Migrate 12 cluster theo cohort** — one-way door, cần RFC + plan theo quý;
   - (c) **Chính sách break-glass** — quyết định tổ chức, cần Principal + Security cùng ký.

   Gộp 3 quyết định = deadlock. Tách ra thì mỗi team thắng ở phần việc của mình.
3. **Consultation:** 1 tiếng/team, nhưng **bắt buộc** hỏi team sẽ *mất* lợi ích (Mobile mất hotfix 5 phút) — đó là devil's advocate rẻ nhất; câu trả lời "gate 2 phút, không phải 20 phút" đổi được chính sách hotfix.
4. **Chấm điểm TRƯỚC khi họp** (scorecard + band ở mục dưới, điền trước): gate mới = S4 × F5 × B3 = **60 → band PAY NOW** — reversible, team tự chốt trong 1 tuần; migration 12 cluster = S4 × F5 × B5 = **100 → band PAY NOW theo score, nhưng one-way door → quy trình = RFC quý này, execute theo cohort**. Score cao ≠ big-bang — nó nghĩa là "đừng để thêm một quý trôi", không phải "làm tất cả ngay".
5. **Quantify cost of delay CẢ HAI HƯỚNG** (bảng TCO bên dưới): chậm migrate 1 quý ≈ 3–5 incident drift + 45 phút/incident + on-call stress; migrate vội = SLA $10K/ngày bị đe doạ khi Payments đổi công cụ đúng tuần 6.
6. **Decision record 1 trang + kill criteria:** 1 approver duy nhất (Principal Platform), RFC async 3 ngày cho 4 team — silence = consent; kill criteria: `reconcile > 90s` hoặc CI time p95 > 15 phút → tự động xem lại; revisit date = sau 6 tháng.

**Kết quả (mô phỏng, 90 ngày):**

- Gate mới cho 2 cluster prod bật đúng **tuần 2**: 0 incident drift sau khi bật (trước đó 5/quý); 1 lần gate chặn CVE-2025-xxxx thật — chính sách trả giá bằng 30 giây CI, không phải bằng incident.
- Mobile giữ được hotfix <5 phút: **hotfix lane** chỉ cần 1 reviewer + SAST nhanh, không qua full gate; **deploy tay trên 2 cluster prod đã bật GitOps = 0** sau tuần 4 (đo bằng `kubectl` audit log) — cluster chưa migrate vẫn deploy tay, nên dòng deploy tay trong bảng TCO giảm dần chứ không về 0.
- Migrate 6/12 cluster trong 90 ngày (Payments + 2 cluster prod trước, đúng thứ tự risk); **rollback trung bình 45 → 12 phút** (−73%) vì rollback = revert commit, không phải re-apply manifest tay.
- On-call pages liên quan config: **4/tháng → 1/tháng (−75%)** — khớp dòng on-call trong bảng TCO (4/tháng) và CoD (3–5/tháng); 2 `cluster-admin` còn lại chỉ dùng cho break-glass có ticket, mọi lần dùng đều có PR backfill trong 24h.
- **Anti-pattern đã tránh:** "migrate big-bang 12 cluster trong 1 sprint" — phương án B trong bảng TCO dưới *đắt hơn cả status quo* vì cost of delay nuốt hết tiết kiệm.

### Phân tích định lượng: cost of delay, TCO 6 tháng, sensitivity

Principal không bàn "GitOps tốt hay xấu" — bàn *giá của việc chậm, tổng chi phí 6 tháng, và quyết định có robust trước sai lệch không*. Số liệu NovaPay (mô phỏng; loaded cost **$90/h**; 1 quý = 13 tuần; TCO tính trong 6 tháng):

**1. Cost of delay (CoD) — giá của việc KHÔNG quyết định:**

```
CoD/quý = incident drift × (giờ điều tra + giờ rollback) + on-call pages + SLA bị đe doạ

Trạng thái hiện tại (đo 1 quý):
  incident drift    = 5/quý × (4h điều tra + 0.75h rollback) = 23.75h ≈ $2.1K
  on-call pages     = 3–5/tháng × 1.5h × $90 ≈ $0.5K/tháng ≈ $1.5K/quý
  cost of delay = ≈ $3.6K/quý — "status quo rẻ" là ảo giác: nó chỉ rẻ
    nếu không tính giờ developer chờ CI và incident lặp lại

Hướng migrate vội (phương án B):
  CoD ≈ rủi ro SLA Payments $10K/ngày nếu đổi công cụ đúng tuần 6
        + migrate 12 cluster 1 quý → on-call overload → incident khác
Cả hai hướng đều tốn tiền — câu hỏi không phải "GitOps có nên không"
mà là "migrate bao nhiêu cluster, theo thứ tự nào, gate nào giữ"
```

**2. TCO 6 tháng — 3 phương án:**

| Thành phần (6 tháng) | A: Giữ status quo | B: Migrate big-bang 12 cluster trong 1 quý | C: Cohort 2 cluster + hotfix lane — **đã chọn** |
|---|---|---|---|
| Principal migrate (giờ) | — | 320h = $28.8K | 120h = $10.8K |
| Incident drift (giờ) | 5/quý × 4.75h × 2 = 47.5h = $4.3K | ~10h = $0.9K | ~25h = $2.3K |
| On-call pages (giờ) | 4/tháng × 1.5h × 6 = 36h = $3.2K | 10h = $0.9K | 18h = $1.6K |
| Rollback (giờ) | 3 incident × 45 phút × 2 = 4.5h = $0.4K | 2h = $0.2K | 2.5h = $0.2K |
| Deploy/release tay + chờ approve (giờ) | 200h = $18.0K | 80h = $7.2K | 36h = $3.2K |
| Delay SLA (rủi ro) | $0 | **$20K** (2 ngày chậm × $10K) | $0 |
| **TCO 6 tháng** | **≈ $25.9K** | **≈ $58.0K** | **≈ $18.1K** ✓ |

**Đọc bảng**: dòng **deploy/release tay** là dòng hay bị quên khi trình bày — $18.0K của A (200 giờ bấm tay/release chờ trong 6 tháng) khiến "status quo rẻ" là ảo giác; tính đủ thì A = $25.9K. Phương án B (migrate vội) *đắt hơn cả hai*: $28.8K principal + $20K rủi ro SLA = **$58.0K**. Phương án C thắng vì lấy lãi cao nhất trước: 2 cluster prod đầu tiên = ~70% incident drift, với 120h thay vì 320h. **Break-even C so với A**: $10.8K principal ÷ tiết kiệm ~$3.1K/tháng (A chạy $4.3K/tháng, C không tính principal chạy $1.2K/tháng) ≈ **3.5 tháng** — dưới 1 quý; trong khi B *không bao giờ hòa vốn* — chỉ riêng $28.8K principal đã lớn hơn cả $7.8K chênh lệch A−C trong 6 tháng, chưa kể $20K SLA.

**3. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|---|---|---|---|
| Incident drift ±40% | 5 → 3 hoặc 7/quý | A: $24.2K–$27.6K; C: $17.2K–$19.0K | **C vẫn thắng A** ở mọi mức — kể cả incident = 0 (A = $21.6K > C = $15.8K), dòng deploy tay $18K vẫn khiến status quo đắt hơn |
| SLA rủi ro = $0 | Negotiate được hoãn SLA Payments | B rơi xuống ≈ $38.0K | B vẫn thua C ($18.1K) — migrate vội không thắng kể cả khi CoD = 0 |
| Hotfix lane không được duyệt | Mobile phải qua full gate | Đổi cấu trúc: cần RFC riêng cho hotfix, C mở rộng | **Đổi quy trình, không đổi recommendation** — đây chính là lý do phải tách (c) break-glass ra RFC riêng |
| Chỉ migrate được 3 cluster/quarter | Capacity Platform giảm một nửa | C kéo dài 8 tháng; TCO 6 tháng ≈ $17K (< A $25.9K) | C vẫn thắng, nhưng **revisit mỗi quý** — kill criteria "reconcile > 90s" quyết định dừng sớm hơn |
| Loaded cost $90 ± 30% | $63–$117/h | Thứ tự A/B/C giữ nguyên | Không — chi phí lao động scale đồng đều mọi phương án |

> **Quy tắc sensitivity cho Principal:** Nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu (đo incident drift thật, verify SLA contract, spike 1 cluster) rồi chốt, đừng tin điểm số. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date + kill criteria vào decision record. Trường hợp C ở trên: thắng trên mọi trục hợp lý = chắc chắn; ngoại lệ "hotfix lane bị từ chối" chính là lý do phải tách break-glass policy ra RFC riêng thay vì gộp vào migration.

### Framework: Decision Scorecard — chấm điểm TRƯỚC khi họp

Áp dụng cho mọi quyết định đa-team trong PART 11 (gate mới, migrate cluster, đổi tool, break-glass policy): điền scorecard *trước* khi họp, gửi kèm RFC — chống reverse-engineering kết quả sau khi đã có phe thắng. Đây chính là scorecard được trỏ tới ở bước 4 case study.

```text
════════════════════════════════════════════════════════
DECISION SCORECARD — điền cho mỗi quyết định đa-team
════════════════════════════════════════════════════════
ID: DEC-____  Date: __/__  Author: ________  Decider: ________
Title: ______________________________
Reversibility: two-way (tắt được) / one-way (đóng options)

Severity (S) 1–5 — giá của việc KHÔNG làm gì?
  1 = bất tiện nội bộ            2 = developer phàn nàn
  3 = feature/SLA bị ảnh hưởng  4 = incident định kỳ prod
  5 = mất tiền / data / compliance

Frequency (F) 1–5 — tần suất tác động tích lũy nếu giữ nguyên?
  1 = vài lần/năm   2 = mỗi quý   3 = mỗi tháng
  4 = mỗi tuần      5 = mỗi ngày (cửa sổ xảy ra liên tục)

Blast radius (B) 1–5 — ai bị ảnh hưởng?
  1 = 1 dev / 1 service    2 = 1 team    3 = 2 cluster prod / 2 team
  4 = nhiều team           5 = org-wide / multi-cluster

SCORE = S × F × B  (thang 1–125)

Priority band:
  ≥ 60    → PAY NOW    (khẩn — bắt đầu hành động trong sprint này)
  25–59   → SCHEDULED  (RFC, lịch trong quý)
  10–24   → MONITOR    (đo 1 quý rồi xem lại)
  < 10    → ACCEPT     (ghi nhận, không làm — ghi lý do)

Quy tắc kèm (bắt buộc):
  - one-way door → BẤT KỲ band nào cũng cần RFC + decider.
    Band quyết định MỨC KHẨN; reversibility quyết định QUY TRÌNH.
  - two-way + PAY NOW → team tự chốt trong 1 tuần, không cần RFC.
  - score cao ≠ big-bang — nghĩa là "đừng để thêm một quý trôi",
    không phải "làm tất cả ngay".
════════════════════════════════════════════════════════
```

**Áp dụng ngay cho 2 quyết định của NovaPay** (điền trước khi họp — số ở bước 4):

| Quyết định | S | F | B | Score | Band | Quy trình |
|---|---|---|---|---|---|---|
| Gate mới cho 2 cluster prod | 4 — incident drift định kỳ prod | 5 — cửa sổ mỗi ngày (ai cũng `kubectl` được) | 3 — 2 cluster prod | **60** | **PAY NOW** | two-way → team chốt trong 1 tuần |
| Migrate 12 cluster theo cohort | 4 — incident drift định kỳ prod | 5 — pain status quo tích lũy mỗi ngày | 5 — org-wide, 8 team | **100** | **PAY NOW theo score** | **one-way door → RFC quý này, execute theo cohort** |

### Template: RFC 1 trang cho quyết định pipeline/GitOps

Decision record 1 trang — điền được cho mọi quyết định đa-team (dán vào issue tracker; mỗi team chủ động viết RFC của mình, Principal tổng hợp):

```
════════════════════════════════════════════════════════
RFC 1 TRANG — QUYẾT ĐỊNH CI/CD / GITOPS
════════════════════════════════════════════════════════
ID: RFC-____  Date: __/__  Author: ________  Decider: ________
Title: ______________________________

1. MÔ TẢ (2 câu): vấn đề gì, ai bị ảnh hưởng?
2. MỤC TIÊU ĐO ĐƯỢC (2–4 chỉ số, có baseline):
   - deploy frequency hiện tại: ____/ngày
   - lead time commit→prod: ____ phút
   - incident config-drift: ____/quý
   - rollback time: ____ phút
3. PHƯƠNG ÁN (tối thiểu 2, kèm "không làm gì"):
   A: ____________  cost: ____h  reversibility: one-way / two-way
   B: ____________  cost: ____h  reversibility: one-way / two-way
   C (status quo): ____________  cost ẩn: ____________
4. COST OF DELAY (giá của việc KHÔNG quyết định): $____/quý
   (incident + giờ chờ CI + SLA/rủi ro — điền số, không điền cảm nhận)
5. RỦI RO CHÍNH + CÁCH GIẢM (mỗi rủi ro 1 dòng):
   - ____________ → ____________
6. TEAM BỊ ẢNH HƯỢNG (ai mất lợi ích? bắt buộc hỏi họ):
   ____________  (chữ ký / comment trong 3 ngày = consent)
7. KILL CRITERIA + REVISIT DATE:
   - Dừng nếu: ____________ (vd: reconcile > 90s, CI p95 > 15')
   - Xem lại ngày: ____
════════════════════════════════════════════════════════
```

### Framework: quyết định gate/policy — 6 câu hỏi

Áp dụng cho mọi đề xuất gate mới, policy-as-code, hay đổi tool pipeline — thay cho tranh luận cảm tính "gate này có nên có không":

1. **Incident nào gate này ngăn?** (phải trích được incident thật ở PART 8 hoặc incident log — nếu không có, gate là optional)
2. **Đặt sớm nhất có thể?** (merge gate rẻ hơn prod gate — mỗi phút chờ CI ở prod đắt hơn ở merge)
3. **Fail-closed hay fail-open?** (gate an ninh = fail-closed; gate tiện ích = fail-open — ghi rõ trong policy)
4. **False positive bao nhiêu %?** (quy tắc tổ chức: FP > 5% → sửa gate, không sửa developer)
5. **Ai được override, override ghi log ở đâu?** (break-glass phải có ticket + PR backfill ≤ 24h)
6. **Chỉ số nào chứng minh gate đang hoạt động?** (block rate, MTTR sau block, flaky rate — không measure thì không improve)

### Framework: metrics CI/CD cho tổ chức (DORA + chi phí)

4 metric DORA + 3 chỉ số vận hành — đây là ngôn ngữ chung để Platform trình bày với VP Eng và để Principal defend budget:

| Metric | Đo thế nào | Target NovaPay (mô hình) | Cảnh báo (leo thang lên Principal) |
|---|---|---|---|
| **Deploy frequency** | số deploy prod/ngày (mọi team) | ≥ 30/ngày, ổn định | Giảm > 30% trong 2 tuần → gate mới đang chặn luồng |
| **Lead time** | commit → prod (p50/p95) | p50 ≤ 4h, p95 ≤ 24h | p95 > 48h → tối ưu cache/test shard, *không* cắt gate |
| **Change failure rate** | % deploy gây incident rollback/hotfix | ≤ 15% | > 25% → gate yếu hoặc flaky test, không phải "team cẩu thả" |
| **MTTR** | thời gian phục hồi (p50) | ≤ 30 phút | > 60 phút → thiếu runbook/rollback tự động |
| **Flaky rate** | % test fail rồi pass lại không sửa code | < 2% | > 5% → developer bắt đầu rerun 3 lần = measurement gaming |
| **CI time p95** | thời gian pipeline đầy đủ | ≤ 12 phút | > 20 phút → developer chuyển sang skip gate |
| **Runner minutes/tháng** | chi phí CI (đơn giá × phút) | budget $X/tháng | vượt 120% → tối ưu cache + shard trước khi cắt test |

> **Bài học: 3 lớp gate = 3 chủ sở hữu.** Đừng để 1 team chịu mọi gate: **merge gate** (owner: team sản phẩm — lint/unit/coverage), **release gate** (owner: Platform — scan/sign/approval), **cluster gate** (owner: Security/Platform — admission policy, image đã ký). Mỗi lớp 1 SLA riêng (vd: merge gate ≤ 8 phút, release gate ≤ 3 phút chờ approval). Khi sự cố xảy ra, blame không đổ vào "team deploy" mà vào *lớp gate thiếu* — và incident → policy-as-code có kỷ luật thay vì đổ lỗi.

---

## PART 12 – Knowledge Assessment (KHÔNG đáp án)

**5 câu trắc nghiệm (4 lựa chọn):**

1. Trong GitOps, nguồn sự thật về trạng thái cluster là gì?
   (A) kube-apiserver cache (B) Git repository (C) output của `kubectl get` (D) dashboard Grafana.

2. Dev sửa trực tiếp Deployment prod, ArgoCD selfHeal bật. Điều gì xảy ra trong vòng reconcile tiếp theo?
   (A) ArgoCD ghi nhận OutOfSync và tự apply lại manifest từ Git, đưa trạng thái về đúng Git
   (B) ArgoCD chấp nhận thay đổi vì được thực hiện bằng `kubectl`
   (C) ArgoCD pause sync cho đến khi dev commit thay đổi tương ứng
   (D) ArgoCD xóa Deployment vì lệch Git.

3. Gate nào nên chặn merge PR và gate nào chặn promotion sang prod? (chọn cặp đúng nhất trong 4 cặp).
   (A) Merge: lint + unit test + coverage; Prod: image scan + ký (cosign) + approval
   (B) Merge: image scan + ký; Prod: lint + unit test
   (C) Merge: e2e trên prod; Prod: coverage 80%
   (D) Merge: không gate; Prod: SAST.

4. Vì sao promote bằng image digest an toàn hơn tag `v1.2.3`/`:latest`?
   (A) Digest là băm SHA của nội dung — bất biến, tag có thể bị ghi đè
   (B) Digest ngắn hơn tag nên pull nhanh hơn
   (C) Digest cho phép chạy offline không cần registry
   (D) Tag chỉ dùng được một lần, digest dùng được nhiều lần.

5. Phân biệt chính xác nhất về Flux vs ArgoCD:
   (A) Flux push, Argo pull
   (B) cả hai pull-based, Flux modular toolkit vs ArgoCD ứng dụng tích hợp
   (C) Argo chỉ cho Helm
   (D) Flux không hỗ trợ multi-cluster.

**3 câu ngắn:**

6. Giải thích tại sao "CI xanh" vẫn có thể dẫn đến sự cố prod; nêu 2 gate ngoài unit test.

7. Viết 3 bước của vòng reconciliation và chỉ ra mỗi bước quan sát/diff/act trong code ArgoCD/Flux mà em đã chạy ở lab.

8. Khi `argocd app get` báo Degraded do hook PreSync fail, quy trình xử lý của em là gì (không đụng prod bằng tay)?

**2 tình huống:**

9. Team em có 2 đường deploy cùng lúc: job Jenkins cũ còn `kubectl apply` và ArgoCD selfHeal — prod flapping. Lập kế hoạch migration 3 giai đoạn kèm rủi ro mỗi giai đoạn.

10. Sau 1 sự cố, phát hiện Secret trong lịch sử Git 4 tháng. Danh sách hành động ưu tiên theo thứ tự, giải thích vì sao revert file là không đủ.

**1 câu luận:**

11. Trình bày lập luận chọn ArgoCD hay Flux cho công ty 8 team, 12 cluster, đã dùng GitHub Actions; tiêu chí: onboarding, multi-tenancy, image automation, progressive delivery, chi phí vận hành — kết luận phải kèm điều kiện dừng (when NOT to).

---

## PART 13 – Flashcards (10)

1. **Q:** GitOps là gì? **A:** Mô hình vận hành nơi Git là nguồn sự thật duy nhất, controller trong cluster liên tục reconcile trạng thái mong muốn.
2. **Q:** Quality gate? **A:** Chính sách bắt buộc phải pass trước khi merge/release (test, coverage, SAST, scan, sign) — fail closed.
3. **Q:** selfHeal trong ArgoCD? **A:** Tự động sync lại khi trạng thái cluster bị sửa ngoài Git.
4. **Q:** prune? **A:** Xoá resource không còn trong Git khi sync.
5. **Q:** Phân biệt Synced/OutOfSync/Degraded/Progressing (ArgoCD)? **A:** Đã khớp / lệch / có lỗi health / đang tiến hành.
6. **Q:** Vì sao promote bằng digest? **A:** Digest bất biến, tránh tag bị ghi đè, rollback đúng binary đã test.
7. **Q:** SLSA + cosign trong pipeline? **A:** Chứng minh nguồn gốc build + ký image để admission controller chỉ nhận image đã ký.
8. **Q:** Split-brain trong deploy? **A:** 2 tác nhân cùng viết cluster → flapping; giải pháp: chỉ GitOps controller có quyền write.
9. **Q:** Flux image automation làm gì? **A:** Quan sát registry, khi có tag mới tự commit bump digest vào Git (Git là nơi thay đổi duy nhất).
10. **Q:** SOPS dùng để gì? **A:** Mã hoá Secret trong Git (AES-GCM, khoá age/KMS), decrypt khi apply.

---

## PART 14 – Summary & Completion Criteria

**Tóm tắt 5 ý cốt lõi:**

1. **CI kiểm chứng *artifact*; GitOps kiểm soát *trạng thái cluster*** — hai nửa, cùng một đường đi từ commit đến production.
2. **Quality gate là policy fail-closed**, đặt càng sớm càng rẻ; gate trên đường vào cluster (admission + signature) là lớp cuối.
3. **ArgoCD và Flux cùng là reconciliation controller**; khác nhau ở packaging (ứng dụng tích hợp vs modular toolkit) và tính năng phụ (ApplicationSet/Rollouts vs image automation/OCI).
4. **Drift, split-brain, prune sai, tag mutable là 4 thất bại kinh điển** — mọi thiết kế phải trả lời trước.
5. **Đo pipeline bằng DORA + flaky rate + CI time**; tối ưu nhưng không cắt gate an ninh.

**Completion criteria (checklist localStorage):**

- [ ] Viết được 1 pipeline GitHub Actions có ≥5 gate và demo 1 lần fail có chủ đích.
- [ ] Chạy được ArgoCD Application với auto-sync/selfHeal, chứng minh drift bị revert ≤60s.
- [ ] Chạy được Flux Kustomization + 1 cơ chế image automation hoặc SOPS.
- [ ] Chỉ ra được 3 thất bại (PART 8) và cách phát hiện/khắc phục tương ứng.
- [ ] Trả lời assessment 11 câu (tự chấm theo đáp án instructor) và nhớ ≥8/10 flashcards.
- [ ] Hoàn thành Lab 1 + Lab 2 theo acceptance criteria; Lab 3 optional nâng cao.

**Tiếp nối:** [Lesson 54 – Terraform Infrastructure as Code](lesson_54.html) — IaC cho hạ tầng *ngoài* cluster: network, cluster itself — "GitOps điều khiển app, Terraform điều khiển nền tảng".

---

*Ghi chú nội dung: các số liệu (40 deploy/ngày, 45 phút rollback, FP rate, CPU/RAM ước lượng) là minh họa từ mô hình case study phổ biến, không trích dẫn báo cáo nghiên cứu cụ thể. Lệnh và manifest bám theo tài liệu chính thức của GitHub Actions, ArgoCD, Flux, cosign, Trivy, SOPS tại thời điểm viết.*
