# Lesson 52 — Kubernetes Core: Deployment, Service, Ingress, HPA, Probes, RBAC — Đưa container lên cluster

> **Stage 5 – Infrastructure & DevOps · Module Kubernetes · Estimated time: 120–150 phút**
> Bài trước: [Lesson 51 – Docker Fundamentals](lesson_51.md) · Bài sau: [Lesson 53 – CI/CD and GitOps](lesson_53.md)
> Ngôn ngữ manifest: **Kubernetes YAML** (apps/v1, networking.k8s.io/v1, rbac.authorization.k8s.io/v1) · Code ứng dụng mẫu: **Java 17** (Spring Boot actuator) và **TypeScript/Node.js** (health endpoint)

---

## PART 1 — Learning Objectives (Mục tiêu học tập)

**Tên bài**: Kubernetes Core — đưa container lên cluster với Deployment, Service, Ingress, HPA, Probes và RBAC

**Module**: Infrastructure & DevOps (Stage 5)

**Estimated time**: 120–150 phút (đọc 45' + chạy lab 75' + assessment 30')

**Objectives (SMART)** — sau bài này bạn có thể:

1. **Giải thích** được Kubernetes giải quyết vấn đề gì mà Docker Compose không giải quyết được: orchestration trên nhiều node, self-healing, scaling, rolling update — kèm kịch bản cụ thể chứng minh.
2. **Viết** được YAML hợp lệ cho 6 đối tượng cốt lõi: Deployment, Service (ClusterIP / NodePort / LoadBalancer), Ingress, HPA, Probe (liveness / readiness / startup), RBAC (ServiceAccount / Role / RoleBinding).
3. **Giải thích** được control loop reconciliation: desired state (`spec`) vs actual state (`status`), và chỉ ra controller tương ứng cho từng object (Deployment controller, ReplicaSet, scheduler, kube-proxy, HPA controller, ingress controller, authorizer).
4. **Chẩn đoán** được Pod ở trạng thái Pending / CrashLoopBackOff / ImagePullBackOff bằng `kubectl describe`, `kubectl get events`, `kubectl logs --previous`.
5. **Nhận diện** các bẫy production: thiếu resource limits, probe sai (liveness check dependency ngoài), HPA không scale vì metrics-server thiếu, RBAC quá rộng dẫn tới privilege escalation.
6. **Nối tiếp** kiến thức: Docker (Lesson 51: image, container, network, volume) → K8s (bài này: scheduling, service discovery, ingress, autoscaling, security context) → CI/CD GitOps (Lesson 53).

**Prerequisites**: Lesson 51 Docker Fundamentals (biết `docker run`, `docker network`, `docker volume`, `docker compose`); biết đọc YAML cơ bản; có sẵn minikube hoặc kind + kubectl.

**Liên hệ bài trước — Lesson 51 (Docker)**: Docker trả lời "chạy *một* container thế nào". Khi container chết, máy chủ chết, traffic tăng 10x — Docker Compose trên 1 node không còn đủ. Bài này là câu trả lời: mô tả *desired state* cho cluster, để control plane lo phần còn lại.

**Liên hệ bài sau — Lesson 53 (CI/CD and GitOps)**: các manifest YAML viết trong bài này sẽ trở thành input của pipeline: build image → test → bump tag → Argo CD / Flux sync. Part 7 (cấu trúc repo GitOps) và Part 11 (operational maturity) của bài này chính là cầu nối sang bài 53.

**Checklist objectives** (tick được khi học xong, lưu localStorage):

- [ ] Giải thích được desired state vs actual state và chỉ ra controller cho từng object
- [ ] Viết từ memory 1 Deployment có resources + 2 probes + 1 Service + 1 Ingress hợp lệ
- [ ] Chẩn đoán được 3 lỗi: Pending, CrashLoopBackOff, ImagePullBackOff
- [ ] Phân biệt đúng liveness / readiness / startup bằng 1 ví dụ tình huống
- [ ] Giải thích được ClusterIP là virtual IP và tại sao curl từ ngoài không vào được
- [ ] Dùng `kubectl auth can-i` kiểm chứng least privilege cho ServiceAccount

---

## PART 2 — Problem First (Bắt đầu từ vấn đề)

### Tình huống mở đầu: "Tối thứ Sáu"

> Container Node.js của bạn chạy hoàn hảo trên laptop với `docker compose up`. Đặt lên server, mọi thứ tốt cho 2 ngày. Tối thứ Sáu, traffic tăng 10x → container ăn hết RAM → **OOM kill**. Bạn restart tay, 3 phút sau sập tiếp. Bạn muốn thêm server thứ hai để chia tải — nhưng không có load balancing, không có health check, không có rollback, và service B vẫn đang gọi `localhost:3000` của service A.

**Bạn trả lời được câu nào trong số này bằng Docker Compose thuần?**

| Câu hỏi | Docker Compose (1 node) | Kubernetes |
|---|---|---|
| Container chết thì sao? | `restart: always` — chạy lại trên **cùng node**; node chết = chết luôn | Self-healing trên **nhiều node**: scheduler tìm node sống khác |
| Traffic 10x thì sao? | Scale tay `docker compose up --scale`, vẫn 1 node | HPA tự scale theo metric, kèm Cluster Autoscaler cho node |
| Cần 2 node thì phân phối thế nào? | Không có — Compose không quản lý cluster | Deployment + scheduler + topologySpread |
| Ai cho service B tìm service A? | `depends_on` + network alias tĩnh | Service DNS: `web-svc.default.svc.cluster.local` |
| Rollback khi deploy lỗi? | `docker compose` không có version history | `kubectl rollout undo` — ReplicaSet history |
| Container có "sẵn sàng nhận traffic" chưa? | Không khái niệm | readinessProbe |
| Ai được làm gì trong cluster? | Container thường chạy root | ServiceAccount + RBAC least privilege |

**Lộ trình 6 khái niệm của bài chính là lời giải cho bảng trên:**

- **Deployment** — quản lý lifecycle + replicas + rolling update + rollback.
- **Service** — discovery và load balancing nội bộ (virtual IP + Endpoints + DNS).
- **Ingress** — entry point HTTP bên ngoài (host/path routing, TLS termination).
- **HPA** — tự scale theo tải (CPU / memory / custom metric).
- **Probes** — contract "healthy" với orchestrator (liveness / readiness / startup).
- **RBAC** — ai (identity) được làm gì (verb + resource) tại API server.

### Bảng đối chiếu Docker → Kubernetes

| Docker / Compose | Kubernetes | Khác biệt cốt lõi |
|---|---|---|
| `docker run` | `Deployment` (+ ReplicaSet + Pod) | Declarative, self-healing, multi-node |
| `docker network` / alias | `Service` (ClusterIP + DNS) | Virtual IP ổn định, Endpoints động |
| `ports:` host mapping | `Ingress` (L7) / `NodePort` / `LoadBalancer` | Route theo host/path, entry point tập trung |
| `docker compose up --scale` | `HPA` | Tự động theo metric, có stabilization window |
| `restart: always` (1 node) | Self-healing multi-node + PDB | Node chết → pod hồi phục nơi khác |
| Chạy bằng root (mặc định) | ServiceAccount + RBAC + securityContext | Identity + least privilege tại API server |

**Câu hỏi Socratic dẫn dắt:**

1. Nếu bạn *mô tả kết quả* ("phải luôn có 3 pod nginx chạy") thay vì *mô tả thao tác* ("docker start X, Y, Z"), ai sẽ lo phần thao tác? — Đó chính là control plane.
2. Khi container "chạy mà không phục vụ được khách" (process sống nhưng app chưa load xong model), orchestrator biết bằng cách nào?
3. "Phá" 1 pod trong 3 pod thì hệ thống vẫn sống — tại sao 1 pod lớn không làm được điều đó?

---

## PART 3 — Runnable Code First (Code chạy được trước)

### Bước 0 — tiền đề

Cần minikube (hoặc kind) + kubectl:

```bash
minikube start --cpus=2 --memory=2048
kubectl version --client
# Client Version: v1.31.x
# Kustomize Version: v5.x
```

### Code 1 — Deployment (multi-doc YAML)

File `deployment.yaml`:

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-deploy
  labels:
    app: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1
      maxUnavailable: 0
  template:
    metadata:
      labels:
        app: web
        version: v1
    spec:
      containers:
        - name: web
          image: nginx:1.27-alpine
          ports:
            - containerPort: 80
          resources:
            requests:
              cpu: "100m"
              memory: "128Mi"
            limits:
              cpu: "500m"
              memory: "256Mi"
          livenessProbe:
            httpGet:
              path: /
              port: 80
            initialDelaySeconds: 5
            periodSeconds: 10
          readinessProbe:
            httpGet:
              path: /
              port: 80
            periodSeconds: 5
```

Cách chạy & expected output:

```bash
kubectl apply -f deployment.yaml
kubectl get deploy,pods -o wide
# NAME READY UP-TO-DATE AVAILABLE AGE
# deploy/web-deploy   3/3     3        3          12s
# NAME                           READY   STATUS    RESTARTS   AGE   IP           NODE
# web-deploy-7d9f4c8b5-aaa       1/1     Running   0          12s   10.244.0.5   minikube
# web-deploy-7d9f4c8b5-bbb       1/1     Running   0          12s   10.244.0.6   minikube
# web-deploy-7d9f4c8b5-ccc       1/1     Running   0          11s   10.244.0.7   minikube
```

Giải thích nhanh: `replicas: 3` là desired state; ReplicaSet controller giữ actual = 3; `maxUnavailable: 0` + `maxSurge: 1` nghĩa là rolling update không bao giờ giảm số pod Ready xuống dưới 3.

### Code 2 — Service + Ingress

File `service-ingress.yaml`:

```yaml
apiVersion: v1
kind: Service
metadata:
  name: web-svc
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 80
  type: ClusterIP
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-ing
  annotations:
    nginx.ingress.kubernetes.io/rewrite-target: /
spec:
  rules:
    - host: web.local
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web-svc
                port:
                  number: 80
```

```bash
minikube addons enable ingress
kubectl apply -f service-ingress.yaml
minikube ip
# 192.168.49.2
echo "192.168.49.2 web.local" | sudo tee -a /etc/hosts
curl http://web.local
# => 200, nginx welcome page
kubectl exec -it deploy/web-deploy -- wget -qO- http://web-svc
# => HTML nginx welcome (ClusterIP hoạt động trong cluster)
```

### Code 3 — HPA

```bash
minikube addons enable metrics-server
kubectl autoscale deployment web-deploy --cpu-percent=70 --min=3 --max=10
kubectl get hpa
# NAME REFERENCE        TARGETS      MINPODS MAXPODS REPLICAS AGE
# web-deploy Deployment 5%/70%       3       10      3        15s
kubectl run load-gen --rm -it --image=busybox --restart=Never -- \
  /bin/sh -c "while true; do wget -qO- http://web-svc > /dev/null; done"
# sau ~60s: TARGETS 72%/70%, REPLICAS tăng 3 → 5 → ...
```

Lưu ý: HPA CPU metric yêu cầu metrics-server; nếu thiếu, TARGETS hiển thị `<unknown>/70%`.

### Code 4 — RBAC (ServiceAccount + Role + RoleBinding)

File `rbac.yaml`:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: app-reader
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: pod-reader
  namespace: default
rules:
  - apiGroups: [""]
    resources: ["pods", "pods/log"]
    verbs: ["get", "list", "watch"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: read-pods
  namespace: default
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: pod-reader
subjects:
  - kind: ServiceAccount
    name: app-reader
    namespace: default
```

```bash
kubectl apply -f rbac.yaml
kubectl auth can-i list pods --as=system:serviceaccount:default:app-reader -n default
# yes
kubectl auth can-i delete pods --as=system:serviceaccount:default:app-reader -n default
# no
kubectl run debug --rm -it --serviceaccount=app-reader --image=bitnami/kubectl -- get pods
# => danh sách pod (được phép)
```

### Code 5 — Health endpoint cho probe (Java 17 / TypeScript)

Probe cần endpoint trả 200 khi app sẵn sàng. Spring Boot đã có `/actuator/health`:

```java
// Java 17 — Spring Boot 3.x: bật health endpoint cho probe
// pom.xml: spring-boot-starter-actuator
// application.yml:
//   management:
//     endpoints:
//       web:
//         exposure:
//           include: health
//     endpoint:
//       health:
//         probes:
//           enabled: true   # sinh /health/liveness và /health/readiness
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class WebApplication {
    public static void main(String[] args) {
        SpringApplication.run(WebApplication.class, args);
    }
}
// Chạy: ./mvnw spring-boot:run
// Expected: curl localhost:8080/actuator/health/liveness => {"status":"UP"}
```

```typescript
// TypeScript/Node.js — health endpoint cho readiness/liveness
import express from "express";
const app = express();
let ready = false;
setTimeout(() => { ready = true; console.log("warmup done"); }, 15_000);

app.get("/healthz", (_req, res) => res.status(200).send("ok")); // liveness: process sống
app.get("/readyz", (_req, res) =>
  res.status(ready ? 200 : 503).send(ready ? "ready" : "warming")); // readiness
app.listen(3000, () => console.log("listening :3000"));
// Chạy: npx tsx server.ts
// Expected: curl -i localhost:3000/readyz → 503 trong 15s đầu, sau đó 200
```

YAML trỏ probe vào các endpoint này (thay `httpGet.path` tương ứng) — đây là lý do startupProbe quan trọng với app warmup 15–60s.

---

## PART 4 — First Principles (Giải thích từ nguyên lý)

### 4.1 Declarative vs Imperative

Docker CLI thiên **imperative**: `docker run`, `docker stop` — bạn khai báo *thao tác*. Kubernetes thiên **declarative**: bạn khai báo *kết quả mong muốn* (`spec`), control plane tự nghĩ cách đạt được và duy trì nó.

Đây là nguyên lý gốc của mọi thứ trong bài: **"khai báo kết quả, không khai báo thao tác"**. Hệ quả:

- Bạn không viết "tạo 3 pod, nếu chết thì tạo lại" — bạn viết `replicas: 3`.
- Bạn không viết "restart khi unhealthy" — bạn viết livenessProbe.
- Mọi diff giữa desired (`spec`) và actual (`status`) đều là *công việc phải làm* của controller — gọi là **reconciliation**.

### 4.2 Control loop của từng object

Mỗi object K8s có controller riêng chạy loop vô hạn: đọc spec → so với status → hành động → lặp.

| Object | Controller | Việc làm trong loop |
|---|---|---|
| Pod (chưa scheduled) | kube-scheduler | Bind Pod → node có đủ resources, taint/affinity phù hợp |
| ReplicaSet | kube-controller-manager | Đảm bảo đúng số pod khớp selector đang Running/Ready |
| Deployment | kube-controller-manager | Tạo/cập nhật ReplicaSet theo phiên bản, điều phối rolling update |
| Service | kube-proxy (iptables/IPVS) + Endpoints | Giữ virtual IP → chuyển traffic sang pod Ready |
| Service (DNS) | CoreDNS | `web-svc.default.svc.cluster.local` → ClusterIP |
| Ingress | ingress controller (nginx…) | Đọc rule host/path → ghi config proxy tương ứng |
| HPA | HPA controller | Đọc metric → tính desiredReplicas → scale ReplicaSet |
| RBAC | kube-apiserver authorizer | Mỗi request qua SubjectAccessReview → allow/deny |

### 4.3 Pod là đơn vị scheduling, không phải container

Pod = 1+ container **share network namespace** (nên giao tiếp qua `localhost`) + share volume. Container restart *trong* Pod ≠ Pod mới. Điều này giải thích:

- Probes đo *container* nhưng Pod là đơn vị Endpoints/Scheduling.
- Sidecar (log shipper, proxy) sống cùng Pod vì cần share network/filesystem.

### 4.4 Service & virtual IP

`ClusterIP` là IP **ảo** không gắn với NIC nào. `kube-proxy` trên mỗi node cài iptables/IPVS rule chuyển packet tới các Endpoints (IP:port của pod Ready). DNS: `web-svc.default.svc.cluster.local` → ClusterIP. Discovery nội bộ hoàn toàn chạy trong cluster, không cần service mesh.

### 4.5 Probes = contract với orchestrator

K8s không biết app bạn "sống" thế nào — bạn phải định nghĩa *healthy* bằng probe:

- **liveness**: process có chết không → FAIL ⇒ **restart container**.
- **readiness**: có sẵn sàng nhận traffic không → FAIL ⇒ **gỡ khỏi Endpoints**, traffic chờ ở pod khác — *không* restart.
- **startup**: app chậm khởi động → chặn liveness đánh giá cho tới khi startup pass, tránh restart vô hạn với JVM / load model ML.

### 4.6 HPA = feedback loop trên metric

```
desiredReplicas = ceil(currentReplicas × currentMetric / targetMetric)
```

Có stabilization window (`behavior.scaleDown.stabilizationWindowSeconds`) để tránh flapping (lên/xuống liên tục). Lưu ý nền tảng: CPU% của HPA là % của **requests.cpu**, không phải limit.

### 4.7 RBAC = least privilege tại API server

Mọi request tới API server đi qua Authentication → Authorization. Với RBAC: SubjectAccessReview (subject = user / group / ServiceAccount) + verb + resource + namespace. `Role` gắn namespace; `ClusterRole` cluster-wide. ServiceAccount là **identity của Pod** — không phải "user thật" nhưng là principal duy nhất để gán quyền cho workload.

---

## PART 5 — Deep Technical Exploration (Khám phá kỹ thuật chuyên sâu)

### 5.1 Deployment → ReplicaSet → Pod

- Selector của ReplicaSet là **immutable** — đổi selector = tạo object mới.
- `maxSurge`: số pod vượt trên `replicas` trong lúc update (pod mới). `maxUnavailable`: số pod được phép không Ready cùng lúc. `maxSurge: 1, maxUnavailable: 0` = zero-downtime, tiến chậm hơn.
- History: `kubectl rollout history deploy/web-deploy`; rollback: `kubectl rollout undo deploy/web-deploy` (Deployment tạo ReplicaSet mới trỏ lại image cũ — không "sửa tại chỗ").
- `revisionHistoryLimit` (mặc định 10) giữ số ReplicaSet cũ.

### 5.2 Service types nâng cao

| Type | Phạm vi | Dùng khi |
|---|---|---|
| ClusterIP (default) | Trong cluster | service-to-service |
| NodePort | Port 30000–32767 trên **mọi node** | dev test nhanh, không dùng production làm entry chính |
| LoadBalancer | Cloud LB gắn vào | expose public trên cloud |
| ExternalName | CNAME DNS | trỏ ra service ngoài cluster |
| Headless (`clusterIP: None`) | Không IP ảo | StatefulSet, client tự resolve từng pod IP |

### 5.3 Ingress vs Gateway API vs Service mesh

- **Ingress**: chỉ L7 HTTP/HTTPS theo host/path; cần ingress controller (ingress-nginx, traefik); TLS termination qua annotation/cert-manager.
- **Gateway API** (successor, adoption dần): model role-based (infra vs app team), hỗ trợ backendRef linh hoạt hơn.
- **Service mesh** (Istio, Linkerd): mTLS, gRPC deep, traffic policy L7/4 — khi Ingress không đủ.
- Rule thực tế: bắt đầu với ingress-nginx; cần nhiều protocol/role separation → Gateway API; cần mTLS giữa service → mesh.

### 5.4 Probe chi tiết

- `failureThreshold`, `timeoutSeconds`, `successThreshold` (chỉ readiness hỗ trợ `successThreshold > 1`).
- 3 kiểu: `httpGet`, `tcpSocket`, `exec`.
- **Anti-pattern**: liveness probe gọi DB/Redis ngoài → DB chậm ⇒ mọi pod restart cùng lúc ⇒ outage lan. Nguyên tắc: **liveness chỉ check process nội bộ; readiness mới check dependency**.

### 5.5 HPA sâu

- Metric types: `Resource` (CPU/memory), `Pods`, `External`, `Object` (ví dụ queue depth của object).
- Custom metric cần prometheus-adapter / metrics API tương ứng; `kubectl top` dùng cùng metrics-server.
- `behavior.scaleUp` / `behavior.scaleDown` (policies + stabilizationWindowSeconds).
- Tương tác với Cluster Autoscaler / Karpenter: HPA thêm pod → nếu node thiếu CPU ⇒ cluster scale node. HPA kẹt `Unschedulable` khi node không tăng kịp.

### 5.6 RBAC sâu

- Role (namespaced) vs ClusterRole; RoleBinding gán Role trong namespace, ClusterRoleBinding gán cluster-wide.
- Verbs nguy hiểm: `escalate`, `bind`, `impersonate` — gần như không bao giờ gán cho app SA.
- Aggregation label `rbac.authorization.k8s.io/aggregate-to-*` cho cluster addon.
- Audit: `kubectl auth can-i <verb> <resource> --as=system:serviceaccount:<ns>:<name>`.
- Quy tắc: app SA chỉ cần đúng verbs/resources của nó; `cluster-admin` cho SA app = sau khi compromise container, attacker leo thang toàn cluster.

### 5.7 Resource management & QoS

- **requests**: số liệu scheduler dùng để xếp pod lên node. **limits**: trần cgroup (CPU throttling / OOM kill khi vượt memory limit — exit code **137** = 128+9 SIGKILL).
- QoS classes: **Guaranteed** (requests = limits cho mọi container) → được evict cuối cùng; **Burstable**; **BestEffort** (không có requests/limits) → bị evict đầu tiên khi node thiếu RAM.
- LimitRange (mặc định cho namespace) và ResourceQuota (trần tổng namespace) ngăn team "ăn hết" node.

### 5.8 Security context

```yaml
securityContext:
  runAsNonRoot: true
  readOnlyRootFilesystem: true
  allowPrivilegeEscalation: false
  capabilities:
    drop: ["ALL"]
  seccompProfile:
    type: RuntimeDefault
```

Kết hợp PodSecurity Admission (profile `restricted`) để enforce — xem thêm ở Part 7/11.

---

## PART 6 — Visual Explanation (Mermaid)

### Sơ đồ 1 — Kiến trúc cluster & luồng request

```mermaid
flowchart TB
    User[Client] --> DNS[web.local DNS]
    DNS --> LB[Cloud LB / minikube ip]
    LB --> Ingress[Ingress Controller nginx]
    Ingress --> Svc[Service ClusterIP 10.96.x.x]
    Svc -->|iptables/IPVS + Endpoints| P1[Pod web-1]
    Svc --> P2[Pod web-2]
    Svc --> P3[Pod web-3]
    subgraph Node1[Node 1]
        P1
        P2
    end
    subgraph Node2[Node 2]
        P3
    end
    CP[Control Plane: API Server / Scheduler / Controller Manager / etcd]
    CP -.desired state.-> Deploy[Deployment/ReplicaSet]
    Deploy -.owns.-> P1
    Deploy -.owns.-> P2
    HPA[HPA controller] -.scale.-> Deploy
    KubeProxy[kube-proxy + CoreDNS] -.endpoint.-> Svc
```

### Sơ đồ 2 — Rolling update của Deployment

```mermaid
sequenceDiagram
    participant Dev as kubectl apply
    participant API as API Server
    participant DS as Deployment Controller
    participant RS1 as ReplicaSet v1 (3 pods)
    participant RS2 as ReplicaSet v2 (0 pods)
    Dev->>API: set image nginx:1.27 → 1.28
    API->>DS: spec.image = v2
    DS->>RS2: scale up maxSurge=1 → 1 pod v2
    RS2-->>DS: pod v2 Ready (readiness probe pass)
    DS->>RS1: scale down maxUnavailable=0 → 2 pod v1
    loop cho tới khi v1 = 0
        DS->>RS2: +1 pod v2
        DS->>RS1: -1 pod v1
    end
    DS-->>API: status: updatedReplicas=3, availableReplicas=3
```

### Sơ đồ 3 — Probes & Pod lifecycle

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Running: scheduled + image pulled
    Running --> Ready: readiness PASS
    Ready --> NotReady: readiness FAIL (rút khỏi Endpoints)
    NotReady --> Ready: readiness PASS lại
    Running --> Restart: liveness FAIL failureThreshold
    Restart --> Running: container restart (CrashLoopBackOff nếu lặp)
    Running --> Terminated: Pod deleted / evicted
```

### Sơ đồ 4 — RBAC authorization

```mermaid
flowchart LR
    Req[Request + ServiceAccount token] --> AuthN[Authentication]
    AuthN --> AuthZ{Authorization mode RBAC?}
    AuthZ -->|yes| SAR[SubjectAccessReview]
    SAR --> RBAC[Role/ClusterRoleBinding]
    RBAC -->|match verb+resource| Allow[Allow]
    RBAC -->|no match| Deny[403 Forbidden]
    AuthZ -->|no| AlwaysAllow[AlwaysAllow mode - KHÔNG dùng production]
```

---

## PART 7 — Real-World Engineering (Kỹ thuật thực tế)

### 7.1 Patterns khi viết manifest production

- **Labels nhất quán** theo khuyến nghị `app.kubernetes.io/*`: `name`, `instance`, `version`, `component`, `managed-by` — để `kubectl get -l`, GitOps diff, và metric grouping hoạt động.
- **Namespace theo team/env**: `team-a-dev`, `team-a-prod` — căn cứ cho RBAC và ResourceQuota.
- **ConfigMap/Secret thay env hardcode**; secret đừng commit Git (tiến tới external secret manager — nối tiếp bài 53).
- **`preStop` sleep 10s**: cho ingress/kube-proxy propagation trước khi pod chết, tránh 502 ngắn.
- **PodDisruptionBudget** cho voluntary eviction (node drain, upgrade): ví dụ `minAvailable: 2`.

### 7.2 Cấu trúc repo GitOps (mở đầu Lesson 53)

```text
k8s/
  base/            # manifest chung (deployment, service, ingress)
    kustomization.yaml
  overlays/
    dev/           # replicas=1, image tag dev, resources nhỏ
      kustomization.yaml
    prod/          # replicas=3, HPA, PDB, resource lớn
      kustomization.yaml
```

Hoặc Helm chart; **image tag bất biến** — không dùng `latest` (không rollback được, không audit được).

### 7.3 CI/CD integration (preview bài 53)

Pipeline: build image → push registry → test → bump image tag vào Git → Argo CD/flux sync → `kubectl rollout status`. Canary/blue-green: chạy song song 2 ReplicaSet, Service selector đổi dần weight (hoặc qua Argo Rollouts).

### 7.4 Observability gắn với K8s

```bash
kubectl top pods                              # CPU/RAM thực (cần metrics-server)
kubectl get events --sort-by=.lastTimestamp   # sự kiện mới nhất trước
kubectl describe pod <name>                   # Events + Last State + Exit Code
kubectl logs deploy/web-deploy --previous     # log của container vừa crash
```

Prometheus + kube-state-metrics cho custom metric HPA; logs sidecar (Fluent Bit) cho cluster-scale.

### 7.5 Case study 1 — e-commerce flash sale

Flash sale 10x traffic: HPA scale `checkout` từ 3 → 10 replicas trong ~40s (scale-up policy nhanh), PDB `minAvailable: 2` đảm bảo surge/rolling không giết hết pod cũ cùng lúc. Kết hợp `topologySpreadConstraints` để 10 pod trải đều node — 1 node chết không mất 7/10 capacity.

### 7.6 Case study 2 — multi-tenant SaaS

- Namespace per tenant; ResourceQuota `cpu: "2", memory: 4Gi` mỗi namespace.
- NetworkPolicy mặc định **deny all**, cho phép ingress theo label app.
- Role chỉ `get/list/watch` pods trong namespace của tenant — không thể đọc namespace khác.
- PodSecurity Admission `restricted`: runAsNonRoot, drop ALL capabilities.

### 7.7 Checklist ra production

- [ ] `resources.requests` + `limits` cho mọi container
- [ ] Cả 3 probe (startup nếu app khởi động >10s; liveness nội bộ; readiness có dependency)
- [ ] PDB + topologySpreadConstraints
- [ ] HPA (+ Cluster Autoscaler ở tầng node)
- [ ] NetworkPolicy default-deny
- [ ] securityContext restricted + ServiceAccount riêng từng app
- [ ] image tag immutable / digest pinning
- [ ] Manifest trong Git (GitOps — bài 53)

---

## PART 8 — Failure Scenarios (Kịch bản thất bại)

1. **CrashLoopBackOff** — app crash khi khởi động → liveness FAIL → restart → exponential backoff. Chẩn đoán: `kubectl logs --previous`, `kubectl describe pod` (Last State: Error, **Exit Code 137 = OOM kill**). Nguyên nhân thường: thiếu memory limit, exception khi kết nối DB lúc boot.

2. **Pending mãi** — node không đủ CPU/RAM theo `requests`, node bị taint, PVC chưa bound, quota hết. Fix: `kubectl describe pod` → Events: `"0/3 nodes are available: 3 Insufficient cpu"`.

3. **ImagePullBackOff** — sai tag, registry private thiếu `imagePullSecret`, image bị xóa khỏi registry. Fix: `kubectl get secret regcred`, test `docker pull` tay với cùng tag.

4. **Readiness probe fail → Endpoints trống → Service 503** — app chậm warmup, `timeoutSeconds` quá ngắn. Fix: tăng timeout, thêm `startupProbe` cho app Java/ML load model 30–60s (`failureThreshold: 30`, `periodSeconds: 10`).

5. **Liveness probe qua external dependency** — DB down → mọi pod restart cùng lúc → outage lan. Rule: liveness chỉ check process nội bộ; readiness mới check dependency.

6. **HPA không scale** — metrics-server thiếu → `kubectl top` lỗi `Metrics API not available`, HPA TARGETS `<unknown>/70%`. Ngoài ra CPU% = usage/`requests.cpu` — request đặt quá cao thì % luôn thấp, HPA không bao giờ kích hoạt. Fix: `minikube addons enable metrics-server`, cân đối requests sát usage thực.

7. **Rolling update treo 2/3** — pod mới không qua readiness → `maxUnavailable: 0` chặn tiến trình. Chẩn đoán: `kubectl rollout status deploy/...` (dừng ở `2 of 3 updated`); cân bằng probe/threshold, hoặc `kubectl rollout undo`.

8. **RBAC 403 "forbidden: User cannot get resource pods"** — thiếu RoleBinding hoặc sai namespace (Role là namespaced!). Phân biệt: **RBAC từ chối API call** (403 từ apiserver); **NetworkPolicy từ chối kết nối mạng** (timeout/drop packet) — 2 layer hoàn toàn khác.

9. **Node chết** (kubelet down) — Pod trên node NotReady; taint `node.kubernetes.io/unreachable` + eviction sau ~5 phút (pod `deletionGracePeriod`); PDB + topologySpread quyết định tốc độ hồi phục trên node sống.

10. **Crash do ConfigMap mount sai** — `CreateContainerConfigError`; key trong ConfigMap không tồn tại → `kubectl describe pod` thấy lỗi mount, container chưa từng start.

**Bảng nhanh chẩn đoán:**

| Trạng thái | Lệnh đầu tiên | Ý nghĩa |
|---|---|---|
| Pending | `kubectl describe pod` → Events | scheduling/thiếu resource/thiếu PVC |
| ImagePullBackOff | `kubectl describe pod` → Failed to pull image | sai tag / thiếu pull secret |
| CrashLoopBackOff | `kubectl logs --previous` + Exit Code | app crash / OOM (137) |
| CreateContainerConfigError | `kubectl describe pod` | env/configMap/secret sai |
| Running nhưng 503 | `kubectl get endpoints` + readiness | readiness fail hoặc selector sai |

---

## PART 9 — Engineering Trade-offs (Bảng đánh đổi)

| Quyết định | Lựa chọn A | Lựa chọn B | Khi nào chọn A | Khi nào chọn B |
|---|---|---|---|---|
| Service type | ClusterIP (nội bộ) | NodePort / LoadBalancer | service-to-service trong cluster | cần expose ra ngoài; dev test nhanh |
| Entry point | Ingress (nginx) | Gateway API / LoadBalancer service | L7 HTTP host/path, cert-manager | gRPC/streaming sâu, nhiều protocol, mesh |
| Liveness probe | Có (httpGet) | Tắt (chỉ readiness) | app có bug loop rõ ràng (zombie process) | app restart đắt (JVM warmup), liveness gây flapping |
| HPA metric | CPU (Resource) | Custom/external (Prometheus adapter) | workload CPU-bound, metrics-server sẵn | IO-bound / queue-length (cần adapter) |
| Replica count | 2–3 pod nhỏ | 1 pod lớn | high availability, rolling update mượt | đơn giản, chi phí node thấp, stateful cần sticky |
| RBAC scope | Role (namespace) | ClusterRole | team multi-tenant, least privilege | cluster addon (metrics-server, CNI) |
| Manifest manager | Kustomize overlays | Helm chart | overlay nhẹ, dễ diff | nhiều biến thể, cần templating/dependency |
| Scheduling | `.nodeName` hardcode | scheduler + affinity/topologySpread | node GPU đặc thù | đa zone, anti-affinity ngẫu nhiên |
| Probe type | httpGet | exec (check file/logic) | app HTTP chuẩn | app không mở port (worker, batch) |
| maxUnavailable | 0 (zero-downtime) | >0 (nhanh hơn) | production bắt buộc | staging/dev, pod khởi động nhanh |

---

## PART 10 — Hands-on Labs (≥2, có acceptance criteria)

### Lab 1 — Deploy ứng dụng web hoàn chỉnh với self-healing (45 phút)

**Mục tiêu**: từ minikube, deploy Deployment + Service + probes; giết pod và chứng minh self-healing; rolling update zero-downtime.

**Các bước**:

1. `minikube start`; tạo `deployment.yaml` (3 replicas, nginx, requests/limits, liveness + readiness) như Code 1.
2. `kubectl apply -f deployment.yaml`; xác nhận 3 pod Running; `kubectl get endpoints web-svc` có 3 IP (áp dụng thêm Code 2 trước bước này nếu muốn có Service).
3. `kubectl delete pod -l app=web` → quan sát ReplicaSet tạo lại pod mới trong <30s.
4. Sửa image (`nginx:1.27-alpine` → tag khác cùng dòng, ví dụ đổi sang `nginx:1.27`) → `kubectl rollout status deploy/web-deploy` → `kubectl rollout history`.
5. Trong lúc update, hammer curl qua `minikube service web-svc --url` (hoặc `kubectl port-forward svc/web-svc 8080:80` rồi `curl localhost:8080`) → không có 5xx.
6. `kubectl scale deploy/web-deploy --replicas=5` → `kubectl get pods` thấy 5.

**Starter (tóm tắt YAML tối thiểu cần có)**: `replicas: 3`, `resources.requests/limits`, `livenessProbe.httpGet`, `readinessProbe.httpGet`, `strategy.rollingUpdate {maxSurge: 1, maxUnavailable: 0}`.

**Acceptance criteria**:

- [ ] (a) 3/3 pods Ready
- [ ] (b) Sau khi delete 1 pod, tự động thay thế ≤30s
- [ ] (c) `kubectl rollout history` có ≥2 revisions
- [ ] (d) Hammer curl 60s không trả về 5xx/000
- [ ] (e) `kubectl get endpoints` phản ánh đúng số pod Ready

### Lab 2 — Ingress + Service networking với DNS nội bộ (30 phút)

**Mục tiêu**: truy cập qua hostname, chứng minh service discovery bằng DNS và namespace scoping.

**Các bước**:

1. `minikube addons enable ingress`; tạo Service (ClusterIP) + Ingress host `web.local` như Code 2.
2. Thêm `$(minikube ip) web.local` vào `/etc/hosts`.
3. `curl http://web.local` → 200; `curl -H "Host: wrong.local" http://$(minikube ip)` → 404 (chứng minh host routing).
4. Vào 1 pod: `kubectl exec -it deploy/web-deploy -- sh` → `wget -qO- http://web-svc` và `nslookup web-svc.default.svc.cluster.local`.
5. `kubectl run tmp --rm -it --image=busybox --restart=Never -- nslookup web-svc` từ namespace khác → FAIL hoặc phải dùng tên đầy đủ (chứng minh namespace scoping).

**Acceptance criteria**:

- [ ] (a) `curl http://web.local` trả 200
- [ ] (b) Host header sai → 404
- [ ] (c) Resolve `web-svc` thành 10.96.x.x (ClusterIP) từ trong cluster
- [ ] (d) Truy cập từ namespace khác thất bại / phải dùng `web-svc.<ns>.svc.cluster.local`
- [ ] (e) `kubectl get ingress` có cột ADDRESS

### Lab 3 — HPA tự động scale + RBAC least privilege (45 phút)

**Mục tiêu**: chứng minh autoscaling theo CPU và kiểm chứng RBAC bằng `kubectl auth can-i`.

**Các bước**:

1. `minikube addons enable metrics-server`; chờ `kubectl top pods` hoạt động.
2. `kubectl autoscale deployment web-deploy --cpu-percent=50 --min=3 --max=10`; lấy `kubectl get hpa` (TARGETS `?/50%` → số thật sau vài lần scrape).
3. Chạy load generator (Code 3) 2–3 phút → quan sát REPLICAS tăng; dừng load → sau scaleDown stabilization window, replicas giảm về 3.
4. Tạo ServiceAccount + Role (chỉ `get/list/watch` pods) + RoleBinding như Code 4.
5. `kubectl auth can-i list pods --as=system:serviceaccount:default:app-reader` → `yes`; `kubectl auth can-i delete pods --as=...` → `no`; chạy debug pod với SA đó: `kubectl get pods` hoạt động, `kubectl delete pod <tên>` → 403.
6. Gỡ RoleBinding (`kubectl delete rolebinding read-pods`), thử lại → 403 (chứng minh binding là điểm quyết định).

**Acceptance criteria**:

- [ ] (a) HPA hiển thị TARGETS số thực (metrics-server OK)
- [ ] (b) Dưới load ≥60s, replicas > min
- [ ] (c) Sau khi dừng load, replicas quay về ≤min trong vài phút
- [ ] (d) `can-i list` = yes, `can-i delete` = no
- [ ] (e) Pod chạy bằng SA app-reader nhận 403 khi `kubectl delete pod`

---

## PART 11 — Staff Engineer Perspective (Góc nhìn Staff)

### 11.1 Tại sao chọn K8s thay vì VM + Ansible / ECS / Nomad

- **K8s**: standard de facto — portability đa cloud, ecosystem CRD/operator phong phú, hiring pool lớn. Chi phí: độ phức tạp control plane, cần team/platform dedicated, steep learning curve.
- **ECS**: dễ hơn nhiều nếu AWS-only và đội nhỏ — nhưng portable thấp.
- **Nomad**: đơn giản hơn K8s, scheduler gọn — nhưng ecosystem addon/operator nhỏ hơn.
- Quyết định Staff: **đội có sẵn platform capability không?** Có → K8s; không và AWS-only → ECS; muốn tối giản → cân Nomad.

### 11.2 Scale thinking: 2 vòng loop

HPA scale **app**; Cluster Autoscaler / Karpenter scale **node**. Staff engineer cân cả 2: HPA muốn thêm 5 pod nhưng node kẹt `Unschedulable` do CPU request tổng > capacity ⇒ HPA kẹt ở trạng thái "muốn scale mà không được". Giải pháp: capacity buffer, node pool riêng, hoặc request hợp lý.

### 11.3 Multi-tenancy & security posture

Namespace + NetworkPolicy + ResourceQuota + PodSecurity Admission (`restricted`) thay vì cluster-per-team (chi phí cao, drift lớn). **RBAC review định kỳ**: không bao giờ gán `cluster-admin` cho SA của app — sau khi attacker compromise container, đó là privilege escalation lên toàn cluster. Audit định kỳ bằng `kubectl auth can-i` + Kubernetes Audit Policy.

### 11.4 Cost vs reliability trade-off

PDB `minAvailable` cao + topologySpread đa AZ → chi phí cao hơn (để dư capacity) nhưng SLO tốt hơn. Staff quyết định theo **tier workload** (gold / silver / bronze), không phải "mọi thứ 3 replicas". BestEffort pod (job batch) có thể chấp nhận eviction — altın thì không.

### 11.5 Evolution path

| Nay | Sau này |
|---|---|
| Ingress | Gateway API |
| Deployment | Argo Rollouts (canary / progressive delivery) |
| HPA CPU | KEDA (event-driven, scale-to-zero cho worker/queue) |
| kubectl apply tay | GitOps Argo CD / Flux (Lesson 53) |

### 11.6 Operational maturity checklist

Manifest in Git; image digest pinning; PDB; probes đầy đủ; resource limits; network policy; backup etcd; upgrade policy version n-1 (không nhảy nhiều minor versions); control plane HA; etcd encryption at rest cho Secret.

### 11.7 Phân định trách nhiệm (RACI nhỏ)

| Hạng mục | Dev | Platform | Security |
|---|---|---|---|
| Deployment/Service/Ingress + probes | **R/A** | C | I |
| Cluster, addon (ingress, metrics, cert-manager), template | C | **R/A** | I |
| RBAC review, PodSecurity policy, secret management | I | C | **R/A** |
| ResourceQuota / namespace theo team | C | **R/A** | I |

*R = Responsible, A = Accountable, C = Consulted, I = Informed.*

### 11.8 Case study đa-team: namespace + ResourceQuota hay cluster-per-team? (NovaPay)

**Scenario** (mô phỏng, số liệu minh hoạ): NovaPay — fintech 60 kỹ sư, 4 team dùng chung **1 cluster EKS production** (+1 staging). Cluster hiện tại **không có ResourceQuota, không default-deny NetworkPolicy**: quý trước có **2 lần OOM node** do pod Growth không limit kéo sập pod Payments; Finance thấy đúng **1 hoá đơn $26K/tháng** nhưng không showback được team nào tiêu bao nhiêu; Platform nhận **~22 ticket/tuần** kiểu "pod tôi bị evicted / cho tôi thêm CPU". Đây là quyết định Principal-level: ràng buộc compliance, budget và velocity của 4 team cùng lúc.

**4 team liên quan:**

| Team | Quy mô | Ưu tiên tại thời điểm quyết định |
|------|--------|----------------------------------|
| **Payments** | 12 eng | PCI-DSS scope — yêu cầu isolation chặt; SLO 99.95%; muốn **dedicated cluster** cho chắc |
| **Growth** | 8 eng | Ship A/B experiment liên tục — muốn **không quota**, tự deploy không qua Platform |
| **Data/ML** | 6 eng | Batch + training — muốn **spot node** giá rẻ, chấp nhận eviction |
| **Platform** | 5 eng | Sở hữu cluster — muốn quota + showback để giảm toil, nhưng sợ đụng velocity team khác |

**Xung đột ưu tiên (4 deadlock):**

| Xung đột | Đội A | Đội B | Nguyên nhân gốc |
|----------|-------|-------|-----------------|
| Mô hình isolation | Payments: dedicated cluster (PCI) | Platform: namespace + NetworkPolicy là đủ | Chưa list requirement compliance *thật* và chưa quantify chi phí 4 cluster |
| Policy quota | Growth: không quota, ship nhanh | Platform: ResourceQuota bắt buộc mọi namespace | Chưa ai chia theo **tier workload** → quota "một kích thước cho tất cả" gây friction |
| Showback chi phí | Finance: tách bill theo team | Payments: không muốn trả share GPU của Data | Không có metric cost-per-namespace — mọi tranh luận là cảm tính |
| Chiến lược node | Data: spot nodes giá rẻ | Payments: on-demand, không xen ngang | Chưa tách node pool + taint/toleration + PriorityClass |

**Cách resolve — 6 bước, Staff làm decider-facilitator, Principal approve one-way door:**

1. **Classify reversibility trước khi họp**: dedicated-cluster = one-way door (migration + contract cloud) → bắt buộc RFC; giá trị quota = reversible (đổi YAML hàng tháng) → thử 1 tháng, không cần RFC.
2. **Tách quyết định gộp thành 3 quyết định nhỏ:**
   - (a) **Tenancy model**: shared cluster + namespace + default-deny NetPol + PSA `restricted` cho mọi team; dedicated cluster **chỉ** cho namespace `payments-pci` *nếu* auditor yêu cầu bằng văn bản — reversible theo quý;
   - (b) **Quota theo tier** (gold / silver / bronze — bảng 11.10): Growth = silver (quota + HPA headroom), Data = bronze (burstable, spot được), Payments = gold (tight quota, no burst) — reversible 1 tháng/lần;
   - (c) **Showback dashboard** (OpenCost / Kubecost): gán owner + budget cho từng namespace — reversible.
3. **Consult team sẽ MẤT lợi ích trước**: Growth (bị quota), Data (bị tách spot pool) — đó là devil's advocate rẻ nhất.
4. **Agree tiêu chí TRƯỚC khi chấm** (chống reverse-engineer): Compliance 30% · TCO 25% · Velocity 25% · Ops burden 20%.
5. **Chấm điểm + TCO 12 tháng + sensitivity** (bảng bên dưới) — thay cho thương lượng cảm tính "chắc/đủ chắc".
6. **Decision record 1 trang**: 1 approver (Staff Platform), RFC async 5 ngày cho 4 team — silence = consent; **revisit 90 ngày**; kill criteria: *quota denial > 2% deploy HOẶC audit PCI fail* → mở lại phương án dedicated cluster.

**Weighted scoring (tiêu chí đã agree trước):**

| Tiêu chí | Trọng số | A: 4 dedicated cluster | B: shared + namespace quota (**chọn**) | C: status quo (shared, không governance) |
|---|---|---|---|---|
| Compliance | 30% | 5 | 4 (NetPol + PSA restricted + encryption at rest) | 1 |
| TCO 12 tháng | 25% | 1 | 4 | 3 |
| Velocity team | 25% | 3 | 4 (self-service template) | 2 (ticket + incident chặn deploy) |
| Ops burden | 20% | 1 (upgrade 4 cluster) | 4 | 2 (firefighting toil) |
| **Weighted total** | **100%** | **2.70** | **4.00** | **1.95** |

**Kết quả (mô phỏng, 6 tháng sau):**

- **0 dedicated cluster** (auditor chấp nhận isolation controls có bằng chứng: NetPol default-deny + PSA restricted + etcd encryption) — Payments đạt compliance mà không tách cluster; RFC ghi rõ điều kiện mở lại.
- Noisy-neighbor incident (pod team này làm node team kia chết): **3/tháng → 0**.
- Growth deploy qua Platform ticket: **22/tuần → 4/tuần** (self-service namespace template có quota sẵn).
- Platform toil: **0.8 → 0.45 FTE**.
- Showback tháng 6: Payments $14.2K · Growth $3.1K · Data $4.8K · shared $2.4K — Finance hết tranh luận "ai trả cho GPU".
- **Anti-pattern đã tránh**: "mua dedicated cluster cho chắc" (phương án A) — đắt hơn cả status quo vì chi phí control plane + FTE nhân sự nuốt hết benefit compliance chưa được chứng minh là bắt buộc.

### 11.9 Phân tích định lượng: TCO 12 tháng · ROI governance · Org metrics · Sensitivity

Principal không bàn "nên hay không nên quota" — bàn *tốn bao nhiêu, tiết kiệm gì, quyết định có robust trước sai lệch không*. Số liệu NovaPay (mô phỏng; loaded cost **$165K/năm/FTE** → $13.75K/tháng; discount bỏ qua vì < 1 năm):

**1. TCO 12 tháng — 3 phương án:**

| Thành phần (12 tháng) | A: 4 dedicated clusters | B: shared + namespace quota (**chọn**) | C: status quo |
|---|---|---|---|
| Infra (control plane + node) | $408K ($34K/tháng — mỗi cluster HA min footprint) | $264K ($22K/tháng — bin-pack chung) | $312K ($26K/tháng — buffer 40% vì không quota, ai cũng xin dư) |
| Platform nhân sự | $247K (1.5 FTE — upgrade/patch 4 control plane) | $82K (0.5 FTE) | $132K (0.8 FTE toil firefighting) |
| Migration / tooling (one-time) | $60K | $35K (quota templates + Kyverno + showback) | $0 |
| Incident noisy-neighbor | $15K | $20K | $90K |
| Velocity loss (blocked deploy, ticket) | $0 | $10K | $75K |
| **TCO 12 tháng** | **≈ $730K** | **≈ $411K** ✓ | **≈ $609K** |

**Đọc bảng**: B thắng cả hai — so với A tiết kiệm **$319K/năm** (không phải trả 4 control plane + 1.5 FTE); so với C tiết kiệm **$198K/năm** dù tốn thêm $35K tooling, vì incident + velocity + over-provision buffer nuốt hết tiền "không governance". Đây là lý do **governance là investment, không phải overhead**.

**2. ROI của governance stack** (Principal phải defend cả "tại sao tốn giờ đặt quota"):

```text
Cost năm 1  = $35K (tooling one-time) + $16.5K (0.1 FTE maintain) = $51.5K
Benefit     = incident tránh được $70K (90→20)
            + velocity loss tránh $65K (75→10)
            + over-provision buffer $48K (26→22 node)
            = $183K
Net năm 1   = +$131.5K · ROI ≈ 2.6× · payback ≈ 3.4 tháng
Năm 2+      = cost $16.5K → ROI ≈ 10× (tooling đã khấu hao)
```

**3. Org metrics — đo gì mỗi quarter để defend quyết định** (không measure thì không improve):

| Metric | Định nghĩa | Target | Nguồn |
|---|---|---|---|
| Showback accuracy | % chi phí namespace gán đúng team | ≥ 95% | OpenCost / Kubecost |
| Quota denial rate | số AdmissionDenied (ResourceQuota) / tổng deploy | < 2% | Kubernetes Audit Log |
| Noisy-neighbor incident | incident do pod team khác evict / tháng | 0 | Incident DB |
| RBAC drift | số SA có quyền vượt tier policy | 0 | sweep `kubectl auth can-i` |
| NetworkPolicy coverage | % pod prod sau default-deny | 100% | `kubectl get netpol` |
| Deploy lead time | median commit→prod theo team | gold ≤ 2h, silver ≤ 8h | DORA dashboard |

**4. Sensitivity — nếu một giả định sai thì recommendation có đổi không?**

| Trục xoay | Thay đổi | TCO sau khi xoay | Recommendation đổi không? |
|---|---|---|---|
| Auditor bắt dedicated cho PCI | B → hybrid: shared + 1 cluster nhỏ payments ($8K/tháng + 0.3 FTE) | B ≈ $474K | **Không** — vẫn thắng A ($730K); đây chính là kill criteria đã ghi trong decision record |
| Growth ×2 quy mô | velocity loss C: $75K → $150K | C ≈ $684K | **Không** — C càng tệ hơn khi scale; B càng có lợi |
| Giá node −30% (commit cloud) | A $286K · B $185K · C $219K (infra) | thứ tự giữ nguyên | **Không** — chi phí lao động + incident không scale theo giá node |
| Platform toil C chỉ 0.5 FTE (may mắn) | C ops: $132K → $82K | C ≈ $559K | **Không** — B vẫn thắng nhờ incident + velocity + buffer |
| Tooling overrun ×2 ($70K) | B one-time: $35K → $70K | B ≈ $446K | **Không** — cushion so với C vẫn là $163K |

> **Quy tắc sensitivity cho Principal**: Nếu recommendation **đổi** khi xoay một giả định hợp lý → quyết định *mong manh*: thu thập thêm dữ liệu (hỏi auditor, đo ticket thật, xem bill cloud thật) rồi chốt. Nếu **không đổi** trên mọi trục → tiến hành ngay, ghi assumptions + revisit date. NovaPay: B thắng mọi trục đã test — điểm break duy nhất chính là kill criteria đã ghi sẵn (audit PCI fail → hybrid), nên "one-way door có cửa thoát có plan".

### 11.10 Template: Tenancy Decision Record + Workload Tier rubric

Template dưới đây điền được cho mọi quyết định multi-tenant (dán vào RFC / issue tracker). Điền **TRƯỚC khi họp** — scorecard + TCO là bằng chứng chung để 4 team tự resolve, không phải bằng quyền lực:

```text
══════════════════════════════════════════════════
K8S TENANCY DECISION RECORD (TDR-____) — điền trước RFC
══════════════════════════════════════════════════
Date: __/__    Decider: ________    Class: ONE-WAY / REVERSIBLE
Affected teams: _________________________________

1. WORKLOAD TIER cho namespace: GOLD / SILVER / BRONZE
   SLO: ____%    PDB minAvailable: ____    HPA min/max: ____/____
   requests: cpu ____  mem ____   (HPA target = % of request, xem PART 10)

2. ISOLATION CONTROLS (tick những gì áp dụng):
   [ ] ResourceQuota: pods ____  cpu ____  memory ____
   [ ] LimitRange defaults: cpu ____  mem ____
   [ ] NetworkPolicy default-deny + allow-list explicit
   [ ] PodSecurity Admission: restricted / baseline
   [ ] etcd encryption at rest cho Secret
   [ ] Dedicated cluster? Y/N — nếu Y, ghi compliance clause: ______

3. NODE POOL: on-demand / spot (chỉ bronze) / taint: ______

4. SHOWBACK: cost owner team ____   budget $____/mo   reopen nếu lệch > 20%

5. TCO 12 tháng: A ____  B ____  C ____   Winner: ____

6. Sensitivity: worst case có đổi recommendation? Y/N
   Nếu Y — data cần thu thập thêm: ____________________

7. Revisit date: __/__    Kill criteria: ____________________
```

**Workload Tier rubric** (áp cho từng namespace — tranh chấp quota thì nhìn bảng này, không nhìn cảm tính):

| Tier | SLO | Quota style | Spot? | PSA | PDB | Ví dụ |
|---|---|---|---|---|---|---|
| **GOLD** | 99.95% | dedicated namespace, tight quota, không burst vượt HPA max | Không | `restricted` | `minAvailable` ≥ 2 | Payments, checkout |
| **SILVER** | 99.5% | shared ns, quota + HPA headroom (max ≤ 80% quota) | Không | `restricted` | `minAvailable` = 1 | Growth, web API |
| **BRONZE** | best-effort | soft quota, burstable, eviction chấp nhận được | **Có** | `baseline` | optional | Batch job, ML training, cron |

*Senior chạy template trên cho namespace của team mình; Staff chuẩn hoá template + tier rubric cho công ty; Principal viết policy một lần (kill criteria + review cadence) để mọi team tự resolve nhất quán — đúng mục 11.7 RACI ở trên: Platform R/A quota theo namespace, Security R/A isolation controls.*

---

## PART 12 — Knowledge Assessment (5 + 3 + 2 + 1, KHÔNG đáp án)

### 5 câu trắc nghiệm (Multiple choice — 4 đáp án, 1 đúng)

**1.** Pod đang ở trạng thái CrashLoopBackOff; `kubectl describe pod` cho thấy Last State terminated với exit code 137. Nguyên nhân khả năng nhất?
- A) Sai image tag
- B) OOM kill do vượt memory limit
- C) ServiceAccount sai
- D) Ingress rule sai

**2.** Trong các probe của Kubernetes, probe nào quyết định Pod có nhận traffic từ Service hay không?
- A) livenessProbe
- B) readinessProbe
- C) startupProbe
- D) execProbe

**3.** Deployment có `replicas: 3`, `strategy.rollingUpdate.maxSurge: 1`, `maxUnavailable: 0`. Trong quá trình update image, số Pod tối đa tại một thời điểm là?
- A) 3
- B) 4
- C) 5
- D) 2

**4.** Role `pod-reader` được tạo trong namespace `team-a`. Điều gì xảy ra khi RoleBinding tương ứng cũng ở `team-a` nhưng ServiceAccount ở namespace `team-b`?
- A) Quyền áp dụng cả cluster
- B) Quyền không có hiệu lực cho SA đó
- C) SA được tự động chuyển namespace
- D) Role chuyển thành ClusterRole

**5.** HPA được tạo với `--cpu-percent=70` nhưng `kubectl get hpa` luôn hiển thị `<unknown>/70%`. Cách xử lý đúng nhất?
- A) Tăng replicas tối đa
- B) Cài/mở metrics-server
- C) Đổi sang NodePort
- D) Tăng memory limit

### 3 câu Short answer (trả lời ngắn)

**6.** Phân biệt vai trò của livenessProbe và readinessProbe; nêu 1 kịch bản mà cấu hình sai livenessProbe gây ra sự cố production.

**7.** Giải thích tại sao `kubectl get svc` cho thấy ClusterIP nhưng `curl` từ ngoài cluster không truy cập được; con đường nào một request đi qua từ client bên ngoài tới Pod?

**8.** Một Service `web-svc` và Pod cùng label `app: web`. Giải thích cụm từ "Service chỉ là virtual IP + Endpoints" — ba thành phần tham gia vào việc chuyển lưu lượng.

### 2 câu phân tích (Essay/Scenario)

**9.** Team deploy Java Spring Boot app (khởi động 40s, kết nối DB khi boot). Sau khi thêm livenessProbe `httpGet` với `initialDelaySeconds: 5`, `periodSeconds: 5`, hệ thống liên tục restart. Phân tích nguyên nhân root và đề xuất cấu hình probe đầy đủ (liveness, readiness, startup) kèm tham số hợp lý, giải thích từng lựa chọn.

**10.** Một namespace chạy 10 microservice, mỗi service 1 ServiceAccount riêng. Bạn phát hiện SA của service `payment` có quyền `delete` pods toàn cluster qua ClusterRoleBinding. Viết kế hoạch remediate: tối thiểu quyền cần giữ, cách kiểm chứng bằng `kubectl auth can-i`, và quy trình preventing tái diễn (review, policy engine, admission controller).

### 1 câu tổng hợp (Synthesis)

**11.** Vẽ/ghi mô tả end-to-end: developer `kubectl apply` YAML → những controller nào (Deployment, ReplicaSet, Scheduler, kube-proxy, HPA, ingress controller) can thiệp theo thứ tự nào để một request từ Internet tới đúng Pod healthy, và RBAC đóng vai trò ở đâu trong luồng đó?

---

## PART 13 — Flashcards (≥5)

1. **Q**: Deployment và ReplicaSet khác nhau thế nào?
   **A**: ReplicaSet giữ đúng số pod theo selector; Deployment quản lý ReplicaSet theo phiên bản, hỗ trợ rolling update/rollback — không bao giờ tạo pod trực tiếp.

2. **Q**: ClusterIP, NodePort, LoadBalancer khác nhau ở đâu?
   **A**: ClusterIP chỉ trong cluster (IP ảo); NodePort mở port 30000–32767 trên mọi node; LoadBalancer gắn cloud LB — cùng mechanism Endpoints phía sau.

3. **Q**: readinessProbe fail thì sao?
   **A**: Pod giữ Running nhưng bị gỡ khỏi Endpoints của Service → không nhận traffic, tự hồi khi probe pass — không bị restart.

4. **Q**: Khi nào dùng startupProbe?
   **A**: App khởi động chậm (JVM, load model ML) — startupProbe chặn liveness đánh giá cho tới khi app ready lần đầu, tránh restart vô hạn.

5. **Q**: `kubectl auth can-i delete pods --as=system:serviceaccount:default:app-reader` dùng để làm gì?
   **A**: Kiểm tra SubjectAccessReview — xác nhận ServiceAccount có/không quyền đó (audit least privilege).

6. **Q**: Tại sao HPA CPU dùng `requests.cpu` làm mẫu số?
   **A**: Target CPU% là % của request, không phải limit — nên request phải đặt sát usage thực để HPA nhạy.

7. **Q**: `maxUnavailable: 0, maxSurge: 1` đảm bảo điều gì?
   **A**: Zero-downtime: luôn có ≥ replicas cũ Ready trong khi thêm 1 pod mới.

8. **Q**: Role khác ClusterRole thế nào?
   **A**: Role chỉ hiệu lực trong namespace tạo nó; ClusterRole hiệu lực cluster-wide (hoặc qua ClusterRoleBinding), dùng cho tài nguyên cấp cluster như nodes.

9. **Q**: Exit code 137 nghĩa là gì?
   **A**: 128 + 9 (SIGKILL) — thường là OOM kill do vượt memory limit; xem `kubectl describe pod` Last State.

10. **Q**: Phân biệt RBAC 403 và NetworkPolicy chặn?
    **A**: RBAC từ chối *API call* tại apiserver (403); NetworkPolicy từ chối *kết nối mạng* giữa pod (packet drop/timeout).

---

## PART 14 — Summary & Completion Criteria (Tổng kết & Tiêu chí hoàn thành)

### Tóm tắt 6 cột trụ

- **Deployment**: declarative lifecycle, replicas, rolling update, self-healing, rollback — không bao giờ tạo pod trực tiếp, luôn qua ReplicaSet.
- **Service**: stable virtual IP + DNS + load balance nội bộ qua Endpoints (chỉ pod Ready).
- **Ingress**: L7 routing host/path, TLS termination, single entry point cho HTTP.
- **HPA**: autoscaling theo metric (CPU/memory/custom) — cặp với Cluster Autoscaler ở tầng node.
- **Probes**: contract healthy — startup / liveness / readiness ba vai trò phân định rõ ràng.
- **RBAC**: least privilege cho identity (ServiceAccount) tại API server qua SubjectAccessReview.

### Bảng kiểm hoàn thành (checkbox, lưu localStorage)

- [ ] Chạy được minikube và `kubectl apply` 4 file YAML của Part 3 với output đúng như mô tả
- [ ] Giải thích được desired state vs actual state và chỉ ra controller tương ứng cho từng object
- [ ] Viết từ memory 1 Deployment có resources + 2 probes + 1 Service + 1 Ingress hợp lệ
- [ ] Chẩn đoán được 3 lỗi: Pending, CrashLoopBackOff, ImagePullBackOff (biết lệnh nào xem)
- [ ] Phân biệt đúng liveness / readiness / startup bằng 1 ví dụ tình huống
- [ ] Hoàn thành Lab 1 + Lab 2 + Lab 3 đạt toàn bộ acceptance criteria
- [ ] Trả lời đúng ≥8/11 câu Assessment mà không cần xem đáp án
- [ ] Nêu được 3 trade-off quan trọng trong bảng Part 9 với lý do chọn

### Kết nối bài sau

**Lesson 53 — CI/CD and GitOps** sẽ biến các manifest này thành pipeline: build image → test → deploy qua Argo CD/Flux, nối tiếp Part 7 (cấu trúc repo `k8s/base` + `overlays`) và Part 11 (GitOps maturity, image digest pinning).

---

## Tài liệu tham khảo (nguồn chính thức, không bịa)

- Kubernetes Official Documentation — Concepts / Workloads: [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/), [ReplicaSet](https://kubernetes.io/docs/concepts/workloads/controllers/replicaset/), [Pods](https://kubernetes.io/docs/concepts/workloads/pods/).
- Kubernetes Official Documentation — [Services, Load Balancing and Networking](https://kubernetes.io/docs/concepts/services-networking/service/), [Ingress](https://kubernetes.io/docs/concepts/services-networking/ingress/), [DNS for Services and Pods](https://kubernetes.io/docs/concepts/services-networking/dns-for-services/).
- Kubernetes Official Documentation — [Configure Liveness, Readiness and Startup Probes](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/).
- Kubernetes Official Documentation — [Horizontal Pod Autoscaling](https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/).
- Kubernetes Official Documentation — [Using RBAC Authorization](https://kubernetes.io/docs/reference/access-authn-authz/rbac/), [Service Accounts](https://kubernetes.io/docs/concepts/security/service-accounts/).
- Kubernetes Official Documentation — [Resource Management for Pods and Containers](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/), [Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/).
- Kubernetes API Reference — `apps/v1` (Deployment), `v1` (Service, Pod), `networking.k8s.io/v1` (Ingress), `autoscaling/v2` (HorizontalPodAutoscaler), `rbac.authorization.k8s.io/v1` (Role, RoleBinding, ClusterRole, ClusterRoleBinding).
- [minikube Sigs docs](https://minikube.sigs.k8s.io/docs/) — `minikube start`, addons (ingress, metrics-server), `minikube ip`, `minikube service`.
- [ingress-nginx docs](https://kubernetes.github.io/ingress-nginx/) — annotations (`rewrite-target`), controller behavior.
- [Kubernetes API concepts — Dry Run and Server-Side Apply](https://kubernetes.io/docs/reference/using-api/api-concepts/) — mô hình declarative/apply.

---

*Bài hoàn tất. Bài kế tiếp: [Lesson 53 — CI/CD and GitOps](lesson_53.md).*
