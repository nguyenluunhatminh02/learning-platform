# Answer Key — Lesson 53: CI/CD Pipelines and GitOps (Quality Gates, ArgoCD, Flux)

> Instructor-only. Dùng để chấm PART 12 (11 câu), Lab PART 10 (3 lab + rubric), và tự kiểm flashcards.
> Không sửa HTML bài học; file này là đáp án đi kèm.

---

## PART 12 — Đáp án Knowledge Assessment (11 câu)

### A. Trắc nghiệm (5 câu)

**Câu 1 — Nguồn sự thật về trạng thái cluster trong GitOps:**
**Đáp án: (B) Git repository.**
*Giải thích:* Nguyên lý cốt lõi của GitOps (PART 4.1): Git là single source of truth; cluster chỉ là *projection* của Git. kube-apiserver cache (A) là trạng thái *actual*, `kubectl get` (C) là cửa sổ nhìn actual, Grafana (D) là monitoring — đều phản ánh hiện tại, không phải trạng thái mong muốn.

**Câu 2 — Dev sửa tay Deployment prod, selfHeal bật:**
**Đáp án: (A) ArgoCD ghi nhận OutOfSync và tự apply lại manifest từ Git, đưa trạng thái về đúng Git.**
*Giải thích:* Vòng reconcile: observe (GET actual) → diff (actual ≠ Git) → act (apply patch từ Git). selfHeal nghĩa là "robot có thẩm quyền cuối cùng" — Git thắng lệnh tay (B sai vì `kubectl` không có special privilege; C sai vì không tự pause; D sai vì selfHeal *sửa* chứ không *xóa*).

**Câu 3 — Gate chặn merge PR vs gate chặn promote sang prod:**
**Đáp án: (A) Merge: lint + unit test + coverage; Prod: image scan + ký (cosign) + approval.**
*Giải thích:* Gates sớm (cheap, trên diff) chặn merge; gates trên artifact đã build (scan, sign) + human approval chặn release/promote. (B đảo ngược; (C) e2e trên prod thì quá trễ; (D) thiếu gate ở merge = không fail-closed).

**Câu 4 — Vì sao digest an toàn hơn tag:**
**Đáp án: (A) Digest là băm SHA của nội dung — bất biến, tag có thể bị ghi đè.**
*Giải thích:* Immutable artifact (PART 4.6): digest trỏ đúng binary đã test; tag (`:latest`, `v1.2.3`) là mutable alias — ghi đè tag = rollback "giữ tag" nhưng nội dung đổi (failure #3 PART 8). (B) sai — digest không nhanh hơn; (C) sai; (D) sai — tag dùng được nhiều lần chính là rủi ro.

**Câu 5 — Flux vs ArgoCD:**
**Đáp án: (B) cả hai pull-based, Flux modular toolkit vs ArgoCD ứng dụng tích hợp.**
*Giải thích:* Cả hai là controller *trong cluster* đọc Git (pull-based) — (A) sai (push là model CI truyền thống). ArgoCD hỗ trợ Helm lẫn Kustomize (C sai); Flux hỗ trợ multi-cluster (D sai). Khác biệt thật: packaging — ArgoCD = 1 ứng dụng có UI/AppProject/ApplicationSet; Flux = bộ controller lắp rời (source/kustomize/helm/notification/image-automation).

### B. Câu ngắn (3 câu)

**Câu 6 — Vì sao "CI xanh" vẫn cháy prod; 2 gate ngoài unit test:**
*Đáp án mẫu:* Vì unit test chỉ kiểm chứng *màu xanh của code*, không kiểm chứng *artifact* hay *config*: image vẫn có thể chứa CVE critical, secret vẫn có thể leak, tag `:latest` vẫn mutable, manifest prod vẫn lệch Git. Pipeline chỉ có 1 gate = lỗ hổng lọt qua gate duy nhất.
*2 gate ngoài unit test (chọn bất kỳ 2, mỗi gate nêu được lớp chặn):*
1. **Trivy container scan** — chặn merge khi có CVE HIGH/CRITICAL (chặn *artifact*).
2. **Cosign image signing + admission policy (Kyverno verifyImages)** — chỉ image đã ký được vào cluster (chặn *trên đường vào cluster*).
*(Gate thay thế hợp lệ: SAST/Semgrep, coverage threshold, gitleaks secret scan, SBOM/SLSA provenance.)*

**Câu 7 — 3 bước vòng reconciliation, chỉ ra observe/diff/act trong lab:**
*Đáp án mẫu:*
1. **Observe** — ArgoCD: `application-controller` gọi kube-apiserver GET trạng thái actual; trong Lab 2, `argocd app get payment-api` hiển thị trạng thái hiện tại. Flux: `Kustomization` đọc `GitRepository` (desired) + cluster (actual); `flux get kustomizations -w`.
2. **Diff** — so sánh desired (render từ Git bởi repo-server) vs actual. Trong lab: `argocd app diff payment-api` (khi `kubectl edit replicas 5` → diff hiện `-replicas: 2 / +replicas: 5`); Flux log `HealthCheck failed`/`Reconciling`.
3. **Act** — apply patch đưa actual về desired: selfHeal tự apply lại manifest (replicas về 2 trong ≤60s); `flux reconcile kustomization payment-api` khi cần force. Kết thúc: ArgoCD `Synced + Healthy` / Flux `Ready`.

**Câu 8 — Degraded do PreSync hook fail, xử lý không đụng prod bằng tay:**
*Đáp án mẫu (quy trình):*
1. **Đọc log hook:** `argocd app get payment-api` + `argocd app logs payment-api` / xem Pod của hook job để xác định lỗi (ví dụ migration SQL fail).
2. **Không `kubectl edit/apply` tay** — mọi can thiệp phải qua Git: revert commit gây lỗi trên Git (rollback = `git revert` + sync), hoặc fix forward bằng commit mới.
3. **Đánh giá state half-applied:** với migration dùng `failurePolicy: abort`, hook fail thì các resource sau không apply — kiểm tra lại bằng `argocd app diff`.
4. **Nguyên nhân gốc:** migration phải backward-compatible (expand-contract, nối bài database-migration); thêm alert cho hook failure.
5. **Sync lại có kiểm soát:** sau khi commit fix/revert → `argocd app sync` (hoặc chờ auto-sync) → xác nhận `Synced + Healthy` rồi mới close incident.

### C. Tình huống (2 câu)

**Câu 9 — Flapping do Jenkins + ArgoCD cùng viết; migration 3 giai đoạn kèm rủi ro:**
*Đáp án mẫu — 3 giai đoạn (rút gọn từ bảng migration PART 7 + failure #2 PART 8):*

| Giai đoạn | Hành động | Rủi ro | Biện pháp giảm rủi ro |
|---|---|---|---|
| **1 — Chặn split-brain ngay** | Tắt/rút `kubectl apply` của Jenkins khỏi prod (chỉ GitOps có RBAC write); Jenkins giữ nguyên build artifact | CI cũ fail / dev quen đường cũ bị chặn | Duy trì job build; thông báo trước; `argocd app diff` để chứng minh GitOps đã khớp |
| **2 — GitOps làm nguồn chính ở staging trước** | ArgoCD auto-sync+selfHeal cho staging; thêm quality gates (scan/sign) vào CI | False positive làm blocked PR; staging lệch prod | Tune ruleset SAST (bảng 5.1), waiver CVE có hạn, theo dõi CI flaky rate <2% |
| **3 — Prod chuyển GitOps hoàn toàn + decommission** | Prod dùng ArgoCD, Jenkins chỉ build + commit bump digest; xóa deploy job cũ, thu hồi token/quota | Dual-write nếu còn sót đường cũ; token/quota rò rỉ | Checklist xóa mọi pipeline cũ, rotate credential, audit `kubectl` RBAC không còn nhân quyền prod |

*Chốt điểm:* sau mỗi giai đoạn phải có 1 tiêu chí "dừng" (ví dụ: 7 ngày không flapping, 0 drift alert) trước khi sang giai đoạn sau.

**Câu 10 — Secret trong lịch sử Git 4 tháng; thứ tự hành động:**
*Đáp án mẫu — thứ tự ưu tiên:*
1. **Rotate credential NGAY** (đầu tiên, không chờ gì khác): secret đã bị ai đó clone repo/mirror là coi như burned — thu hồi, cấp mới ở Vault/KMS, cập nhật consumer. *Vì sao:* giá trị cũ vẫn sống trong history + bất kỳ backup/log nào; revoke mới làm secret cũ vô dụng.
2. **Xác định blast radius:** secret gì (scope, quyền), bao nhiêu người/CI có access repo, có bị fork/mirror không (`git log` tìm commit, audit log).
3. **Revoke/audit phía bên cung cấp secret** (cloud IAM key rotate, token invalidate) — không chỉ xoá file.
4. **Xoá khỏi history:** `git filter-repo`/BFG + force push có kế hoạch, thông báo mọi collaborator re-clone; ghi nhớ mọi fork/backup cũ vẫn còn.
5. **Thêm gate chống tái diễn:** gitleaks/trufflehog secret scan trong CI (merge-block, fail closed) + pre-commit hook; chuyển sang SOPS/External Secrets để không còn plaintext.
6. **Incident review:** thêm policy-as-code tương ứng (dòng chảy incident → policy, PART 11).

*Vì sao revert file không đủ:* `git revert` chỉ thêm commit mới, blob secret vẫn nằm mãi trong history — `git log -p` vẫn đọc được; clone cũ/backup/mirror không bị ảnh hưởng. Revert = che mắt, không phải vô hiệu hóa.

### D. Câu luận (1 câu)

**Câu 11 — Chọn ArgoCD hay Flux: 8 team, 12 cluster, đã dùng GitHub Actions; kèm điều kiện dừng:**
*Đáp án mẫu (lập luận có cấu trúc — không có 1 đáp án duy nhất, chấm theo rubric):*

**Tiêu chí đánh giá:**
- **Onboarding:** ArgoCD thắng — UI + ApplicationSet template, team product điền vào golden path (PART 11); Flux phẳng hơn nhưng cần người hiểu CRD.
- **Multi-tenancy (8 team × 12 cluster):** ArgoCD có AppProject deny-by-default + namespace isolation sẵn; Flux dùng `spec.serviceAccountName` impersonation — được nhưng tự dựng nhiều hơn.
- **Image automation:** Flux thắng tự nhiên (ImageRepository → ImagePolicy → ImageUpdateAutomation tự commit digest); ArgoCD phải lắp ghép (notification + external automation hoặc Argo Rollouts image updater).
- **Progressive delivery:** ArgoCD thắng — Argo Rollouts cùng hệ, canary/blue-green theo Prometheus SLO; Flux không có delivery layer tích hợp.
- **Chi phí vận hành:** Flux nhẹ, modular, Kubernetes-native (ước minh họa ~100m CPU/256Mi/controller); ArgoCD nặng hơn (repo-server, Redis, dex) nhưng tiết kiệm thời gian onboarding/duyệt UI.

**Kết luận đề xuất (có điều kiện):** Với 8 team cần multi-tenancy + onboarding nhanh + progressive delivery trên 12 cluster → **chọn ArgoCD** (ApplicationSet làm template per-team, AppProject per-namespace, Rollouts cho canary). Bù điểm image automation bằng CI commit digest (GitHub Actions đã có) hoặc chấp nhận gắn thêm công cụ automation.

**Điều kiện dừng / when NOT to:**
- **Không dùng GitOps cả hai** cho: cluster ephemeral ngắn hạn, ML training job 1 lần, vendor SaaS (PART 11) — đừng biến mọi thứ thành CRD.
- **Chuyển sang Flux khi:** tổ chức chuẩn hóa kustomize, muốn image automation native trong Git, team platform nhỏ ưa modular thay vì 1 app lớn, hoặc không cần UI/SSO.
- **Chuyển sang ArgoCD khi:** cần onboarding nhanh, SSO/AppProject/ApplicationSet/Rollouts "mua sắm một lần".
- **Cả hai đều fail closed:** nếu gate quá nhiều bị game (skip label, rerun flaky) → về gate tối thiểu ổn định + metrics CI như SLA (PART 11).

**Rubric câu luận (10 điểm):** Onboarding 2 · Multi-tenancy 2 · Image automation 1.5 · Progressive delivery 1.5 · Chi phí 1 · Kết luận kèm when-NOT-to 2.

---

## PART 10 — Labs: gợi ý / đáp án + Rubric

### Lab 1 — Pipeline quality gates với GitHub Actions

**Ước lượng thời gian: 60–90 phút** (setup 15' · viết workflow 25' · 2 run PASSED/FAILED 20' · branch protection + bằng chứng 10' · nếu chưa quen JaCoCo/cosign +20').

**Gợi ý / đáp án chính:**

1. **Workflow skeleton** (7 gate, `fail closed` — mỗi step fail → job fail → branch protection chặn merge):
   ```yaml
   name: ci-quality-gates
   on:
     pull_request: { branches: [main] }
     push: { branches: [main] }
   jobs:
     quality-gates:
       runs-on: ubuntu-22.04
       permissions: { contents: read, security-events: write, id-token: write }
       steps:
         - uses: actions/checkout@v4
         - uses: actions/setup-java@v4
           with: { distribution: temurin, java-version: "17" }
         - name: Secret scan (gitleaks)
           uses: gitleaks/gitleaks-action@v2
         - name: Lint
           run: mvn -B checkstyle:check
         - name: Unit tests + coverage gate
           run: mvn -B verify -Dcoverage.line.minimum=80
         - name: SAST (Semgrep)
           uses: semgrep/semgrep-action@v1
           with: { config: "p/owasp-top-ten" }
         - name: Build image
           run: docker build -t app:${{ github.sha }} .
         - name: Trivy scan
           run: trivy image --exit-code 1 --severity HIGH,CRITICAL app:${{ github.sha }}
         - name: SBOM (CycloneDX)
           run: cyclonedx-py requirements > sbom.json || true   # hoặc plugin Maven cyclonedx
         - name: Sign with cosign (keyless OIDC)
         - run: cosign sign --yes app:${{ github.sha }}
         - name: Push
         - run: echo "push app:${{ github.sha }}"
   ```
2. **Coverage 62% bị chặn:** `pom.xml` bật JaCoCo `LINE` minimum 0.80; PR giảm test (xóa 1 test class) → `mvn verify` fail ở jacoco-check → job red. Branch protection: Settings → Branches → Require status check `quality-gates` → Cannot merge.
3. **CVE bị block:** chạy local với `FROM ubuntu:16.04` (hoặc `FROM node:12`) → `trivy image ... --exit-code 1 --severity HIGH,CRITICAL` exit 1 → job FAILED. Expected log chứa dòng `Trivy exit code: 1`.
4. **Cosign verify:** `cosign verify --identity-token-issuer=https://token.actions.githubusercontent.com --identity-token-subject=repo:OWNER/REPO:ref:refs/heads/main app:${SHA}` → kết quả Verified.
5. **Không plaintext trong log:** bật Secret scanning của GitHub; tuyệt đối không `echo $SECRET`; dùng OIDC (id-token) thay access token lâu dài.
6. **Thời gian <8 phút:** bật `actions/cache` cho `~/.m2`, dùng `mvn -B -DskipTests=false` đúng chỗ, tránh build lại image 2 lần; shard test nếu >5'.

**Rubric Lab 1 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (55)** | 20 | Workflow có ≥5 gate chạy xanh trên PR PASSED (bằng chứng log/ảnh) |
| | 15 | Fail có chủ đích đúng 2 loại: coverage <80% blocked (a), CVE HIGH Trivy exit 1 (b) |
| | 10 | `cosign verify` thành công (c); SBOM được sinh ra |
| | 5 | Branch protection thực sự chặn merge khi job red |
| | 5 | gitleaks chạy trong pipeline; không secret plaintext trong log (e) |
| **Performance (20)** | 12 | Pipeline <8 phút trên runner 2 vCPU (d) — kèm timestamp run |
| | 8 | Có cache Maven/dependency; không step thừa lặp build |
| **Code quality (25)** | 10 | `permissions:` tối thiểu (contents: read + id-token cho OIDC), không long-lived key |
| | 8 | Step đặt đúng thứ tự (scan sau build, sign sau build), fail-closed (không `continue-on-error` ở gate) |
| | 7 | YAML sạch, có tên step mô tả, secret qua `secrets.*`/OIDC; dễ đọc lại |

### Lab 2 — ArgoCD GitOps với drift detection & rollback

**Ước lượng thời gian: 75–120 phút** (kind + install ArgoCD 20' · manifest Application + app 25' · 3 tình huống demo 30' · script demo.sh + log 20').

**Gợi ý / đáp án chính:**

1. **Setup:** `kind create cluster --name staging` → cài ArgoCD (`kubectl create ns argocd && kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml`) → `argocd admin initial-password`.
2. **Manifest:** `clusters/staging/payment-api/` gồm Deployment 2 replicas (`image: ghcr.io/acme/payment-api@sha256:<digest>`), Service, ConfigMap + probe theo bài 52; Application với:
   ```yaml
   syncPolicy:
     automated: { prune: true, selfHeal: true }
     syncOptions: ["CreateNamespace=true"]
   ```
3. **Tình huống (a) — drift bị selfHeal:** `kubectl edit deploy payment-api -n payment-api` → replicas 5 → `argocd app get` hiện **OutOfSync** → trong **≤60s** tự về replicas=2, lại **Synced**. Log sync reason ghi `ComparisonError`/`ResourceUpdated` (selfHeal).
4. **Tình huống (b) — bump image trên Git:** commit đổi digest → webhook/polling → App Synced với `revision main@sha1:<hash mới>` → pod rolling update theo `kubectl rollout status`.
5. **Tình huống (c) — history + rollback:** `argocd app history payment-api` → đúng 2 revisions; `argocd app rollback payment-api 1` → <2 phút, pod chạy lại digest revision 1.
6. **Tình huống (d) — prune:** xóa ConfigMap/test resource khỏi Git → sync → resource bị xóa trong cluster (prune=true).
7. **Tình huống (e) — bằng chứng sync reason:** `argocd app get payment-api -o json` → `operationState.message` chứa lý do (webhook/polling/selfHeal).
8. **demo.sh:** script chạy lần lượt các lệnh trên, `set -euo pipefail`, in timestamp từng tình huống, lưu log vào `logs/`.

**Rubric Lab 2 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (60)** | 15 | (a) selfHeal: sửa tay replicas=5 → về 2 trong ≤60s, bằng chứng log/`app get` |
| | 12 | (b) commit đổi image → Synced revision mới + pod rolling update |
| | 12 | (c) `app history` đúng 2 revisions; rollback <2 phút chạy được |
| | 10 | (d) xóa resource trên Git → prune xóa trong cluster |
| | 6 | (e) log/`operationState` chứng minh sync reason (webhook hoặc polling) |
| | 5 | Application đúng cấu trúc: auto-sync + selfHeal + prune + CreateNamespace |
| **Performance (15)** | 9 | Thời gian sync/drift revert nằm trong ngưỡng acceptance (≤60s drift, <2 phút rollback) — có timestamp |
| | 6 | kind cluster + ArgoCD chạy ổn định, không CrashLoop trong demo |
| **Code quality (25)** | 10 | Manifest sạch: theo convention `clusters/staging/`, probe đúng bài 52, image by digest (không `:latest`) |
| | 8 | `demo.sh` tái chạy được (idempotent), có log lưu bằng chứng |
| | 7 | Không can thiệp prod bằng tay ngoài 2 lệnh demo drift; mọi thay đổi đi qua Git |

### Lab 3 — Flux + image automation + SOPS (nâng cao, optional)

**Ước lượng thời gian: 90–150 phút** (bootstrap Flux 20' · Kustomization + healthChecks 20' · image automation 30' · SOPS+age 25' · chứng minh 4 acceptance 25').

**Gợi ý / đáp án chính:**

1. **Bootstrap:** `flux bootstrap github --owner=acme --repository=gitops-infra --path=clusters/staging` → tạo GitRepository + Kustomization flux-system.
2. **Kustomization app** (như ví dụ 3): có `interval: 2m`, `prune: true`, `healthChecks` trỏ Deployment `payment-api` → `flux get kustomizations` dòng `payment-api Ready True Applied revision main@sha1:<hash>`.
3. **Image automation (a):**
   - `flux create image repository app --image=ghcr.io/acme/payment-api --interval=1m`
   - `flux create image policy app --image-ref=app --select-semver=">=1.0.0" --tag-semver="v1.x.y"`
   - `flux create image update app --git-repo=infra --path=clusters/staging --push-image` + update Kustomization ref theo ImagePolicy.
   - Push tag `app:v1.2.0` → **≤3 phút** có commit tự động bump digest trong Git + pod chạy digest mới (kiểm tra `git log`, `flux get kustomizations`).
4. **Reconcile (b):** `kubectl delete deploy payment-api -n payment-api` (hoặc resource bất kỳ) → `flux reconcile kustomization payment-api` → Ready True trở lại (prune/kustomize apply recreate).
5. **SOPS (c):**
   ```bash
   age-keygen -o key.txt
   export SOPS_AGE_KEY_FILE=key.txt
   sops --age age1... --encrypt --encrypted-regex '^(data|stringData)$' secret.yaml > secret.enc.yaml
   # trong Git chỉ thấy ENC[AES256_GCM,...]
   sops -d secret.enc.yaml | kubectl apply -f -
   kubectl get secret <name> -o jsonpath='{.data.password}' | base64 -d   # giải mã đúng
   ```
6. **Phân biệt lỗi (d):**
   - **Lỗi source:** GitRepository `NotReady` / `FailedClone` (sai URL, token, network) → `flux get sources git` + `kubectl -n flux-system describe gitrepository infra`.
   - **Lỗi apply:** Kustomization `Stalled` / `BuildFailed` (manifest sai, healthCheck timeout) → `flux get ks` + `kubectl -n flux-system describe kustomization payment-api`.
   - Nguyên tắc: source fail thì chưa có manifest để apply; source OK mà Stalled thì lỗi ở render/apply/health.

**Rubric Lab 3 (100 điểm):**

| Hạng mục | Điểm | Tiêu chí |
|---|---|---|
| **Functional (60)** | 15 | (a) push tag mới → commit tự động ≤3 phút + pod chạy digest mới |
| | 15 | (b) `flux reconcile` sau khi xóa tay → Ready True trở lại |
| | 15 | (c) `sops -d` giải mã đúng; file trong Git không plaintext (chỉ `ENC[...]`) |
| | 10 | (d) chứng minh được phân biệt GitRepository NotReady vs Kustomization Stalled qua log |
| | 5 | Kustomization có healthChecks đúng Deployment |
| **Performance (15)** | 9 | Image automation trong ≤3 phút; reconcile thành công không timeout |
| | 6 | `flux get all` toàn bộ Ready, không flap |
| **Code quality (25)** | 10 | GitOps repo tổ chức theo `clusters/<env>/`, secret mã hoá đúng pattern, key không commit |
| | 8 | Manifest Flux chuẩn API version `source.toolkit.fluxcd.io/v1`, `kustomize.toolkit.fluxcd.io/v1` |
| | 7 | Tách bạch namespace/tenant; không commit credential; log demonstration rõ ràng |

### Tổng kết ước lượng thời gian 3 lab

| Lab | Ước lượng | Bắt buộc? |
|---|---|---|
| Lab 1 — GitHub Actions quality gates | **60–90 phút** | Bắt buộc |
| Lab 2 — ArgoCD drift + rollback | **75–120 phút** | Bắt buộc |
| Lab 3 — Flux + image automation + SOPS | **90–150 phút** | Nâng cao (optional) |
| **Tổng (Lab 1+2, theo completion criteria)** | **~2,5–3,5 giờ** | — |
| **Tổng cả 3 lab** | **~4–6 giờ** | — |

> Đề bài ghi Estimated time bài học 90–120 phút (lý thuyết); lab là phần thực hành thêm — hoàn thành Lab 1 + Lab 2 là đạt completion criteria.

---

## Tự kiểm — Đáp án flashcards (PART 13, chấm theo "nhớ ≥8/10")

| # | Câu hỏi | Đáp án chốt |
|---|---|---|
| Q1 | GitOps là gì? | Git là nguồn sự thật duy nhất; controller trong cluster liên tục reconcile trạng thái mong muốn. |
| Q2 | Quality gate? | Chính sách bắt buộc pass trước merge/release (test, coverage, SAST, scan, sign) — fail closed. |
| Q3 | selfHeal trong ArgoCD? | Tự động sync lại khi cluster bị sửa ngoài Git (Git thắng lệnh tay). |
| Q4 | prune? | Xóa resource không còn trong Git khi sync. |
| Q5 | Synced/OutOfSync/Degraded/Progressing? | Đã khớp / lệch Git / lỗi health / đang tiến hành. |
| Q6 | Vì sao promote bằng digest? | Digest bất biến, tránh tag bị ghi đè, rollback đúng binary đã test. |
| Q7 | SLSA + cosign? | Chứng minh nguồn gốc build + ký image để admission chỉ nhận image đã ký. |
| Q8 | Split-brain? | 2 tác nhân cùng viết cluster → flapping; chỉ GitOps controller được write. |
| Q9 | Flux image automation? | Quan sát registry, tag mới → tự commit bump digest vào Git. |
| Q10 | SOPS dùng để gì? | Mã hóa Secret trong Git (AES-GCM, khóa age/KMS), decrypt khi apply. |

**Chấm:** ≥8/10 đúng → đạt tiêu chí flashcards; kết hợp ≥8/11 câu PART 12 + qua Lab 1 & Lab 2 → hoàn thành bài 53.

**Bảng quy đổi nhanh PART 12:** Trắc nghiệm 1đ/câu (5) · Câu ngắn 2đ/câu (6) · Tình huống 4đ/câu (8) · Luận 6đ (11) = **25đ**; ≥20đ (≈8/11 câu đúng ở mức đạt) là ngưỡng pass gợi ý.
