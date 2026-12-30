# Lesson 52 — Kubernetes Core: Answer Key

## PART 12 — Knowledge Assessment (11 câu)

### 5 câu trắc nghiệm (MCQ)

**Câu 1: B) OOM kill do vượt memory limit**

Giải thích: Exit code 137 = 128 + 9 (SIGKILL). Khi container vượt memory limit, kernel gửi SIGKILL → exit code 137. Sai image tag gây ImagePullBackOff; ServiceAccount sai gây 403; Ingress sai không ảnh hưởng Pod status.

**Câu 2: B) readinessProbe**

Giải thích: readinessProbe quyết định Pod có trong Endpoints của Service hay không. Khi fail, Pod bị gỡ khỏi Endpoints → không nhận traffic, nhưng không bị restart. livenessProbe quyết định restart container; startupProbe chặn liveness đánh giá ban đầu.

**Câu 3: B) 4**

Giải thích: maxSurge: 1 cho phép có thêm 1 pod vượt quá replicas (3) trong lúc update. maxUnavailable: 0 đảm bảo luôn có đủ 3 pod Ready. Vậy tối đa 3 + 1 = 4 pod tại một thời điểm.

**Câu 4: B) Quyền không có hiệu lực cho SA đó**

Giải thích: Role là namespaced — chỉ áp dụng trong namespace tạo nó. RoleBinding cũng phải ở cùng namespace với Role. ServiceAccount ở namespace khác không nhận quyền từ RoleBinding này. Muốn áp dụng cluster-wide phải dùng ClusterRole + ClusterRoleBinding.

**Câu 5: B) Cài/mở metrics-server**

Giải thích: HPA cần metrics từ metrics-server để tính CPU%. Khi thiếu, TARGETS hiển thị `<unknown>/70%`. Fix: `minikube addons enable metrics-server`. Tăng replicas/memory limit không giải quyết vấn đề thiếu metric.

### 3 câu Short answer

**Câu 6: Phân biệt livenessProbe và readinessProbe**

- **livenessProbe**: Kiểm tra container có "sống" không. FAIL → restart container. Dùng khi app có bug gây zombie process, deadlock.
- **readinessProbe**: Kiểm tra app có sẵn sàng nhận traffic không. FAIL → gỡ khỏi Endpoints, không nhận traffic nhưng không restart. Dùng khi app đang warmup, overload, hoặc dependency tạm thời unavailable.

**Kịch bản sự cố**: Cấu hình livenessProbe check database connection. Khi DB chậm (high latency), mọi pod đều fail liveness → restart cùng lúc → outage toàn bộ service. Nguyên tắc: liveness chỉ check process nội bộ (ví dụ `/healthz` trả 200 nếu process sống); readiness mới check dependency (ví dụ `/readyz` check DB connection).

**Câu 7: Tại sao curl từ ngoài không vào được ClusterIP**

ClusterIP là virtual IP không gắn với NIC vật lý nào — chỉ tồn tại trong network namespace của cluster. kube-proxy cài iptables/IPVS rules trên mỗi node để chuyển packet từ ClusterIP tới Pod Endpoints. Request từ ngoài cluster không đi qua iptables rules này.

**Con đường request từ Internet tới Pod**:
1. Client → DNS resolve hostname (ví dụ `web.local`) → IP của LoadBalancer/Ingress controller
2. LoadBalancer/Node → Ingress controller (nginx pod)
3. Ingress controller đọc Ingress resource, route theo host/path → Service ClusterIP
4. kube-proxy (iptables/IPVS) chuyển packet từ ClusterIP → Pod Endpoints (chỉ pod Ready)
5. Pod nhận request

**Câu 8: "Service chỉ là virtual IP + Endpoints"**

Ba thành phần tham gia chuyển lưu lượng:

1. **Virtual IP (ClusterIP)**: IP ảo ổn định, không thay đổi dù Pod thay đổi. Là destination IP mà client trong cluster gọi.
2. **Endpoints**: Danh sách IP:port của các Pod Ready (pass readinessProbe). Được cập nhật động bởi Endpoints controller khi Pod thêm/bớt/Ready status thay đổi.
3. **kube-proxy (iptables/IPVS rules)**: Chạy trên mỗi node, cài rules chuyển packet từ ClusterIP → một trong các Endpoints (load balance). Không proxy traffic ở user space (trừ mode userspace hiếm dùng).

Service không "chứa" traffic — nó là abstraction: virtual IP + danh sách backend (Endpoints) + rules chuyển tiếp (kube-proxy).

### 2 câu Essay

**Câu 9: Spring Boot app khởi động 40s, livenessProbe gây restart liên tục**

**Nguyên nhân root**: App khởi động 40s (load beans, connect DB, warmup JVM). livenessProbe với `initialDelaySeconds: 5, periodSeconds: 5` bắt đầu check từ giây thứ 5. App chưa sẵn sàng → liveness FAIL → kubelet restart container. Restart xong lại chờ 5s → fail tiếp → CrashLoopBackOff.

**Cấu hình đề xuất**:

```yaml
startupProbe:
  httpGet:
    path: /actuator/health/liveness
    port: 8080
  initialDelaySeconds: 5
  periodSeconds: 5
  failureThreshold: 12  # 12 * 5s = 60s tối đa cho startup

livenessProbe:
  httpGet:
    path: /actuator/health/liveness
    port: 8080
  initialDelaySeconds: 0  # startupProbe chặn, không cần delay
  periodSeconds: 10
  failureThreshold: 3

readinessProbe:
  httpGet:
    path: /actuator/health/readiness
    port: 8080
  initialDelaySeconds: 0  # startupProbe chặn
  periodSeconds: 5
  failureThreshold: 3
```

**Giải thích**:
- **startupProbe**: Cho app tối đa 60s (12 * 5s) để khởi động. Trong thời gian này, liveness/readiness không đánh giá. Khi startup pass, 2 probe kia bắt đầu hoạt động.
- **livenessProbe**: Chỉ check process nội bộ (`/health/liveness` trả 200 nếu Spring context active). Không check DB connection để tránh restart khi DB tạm thời chậm.
- **readinessProbe**: Check dependency (`/health/readiness` trả 200 nếu DB connection OK). Khi fail, Pod gỡ khỏi Endpoints → không nhận traffic nhưng không restart.

**Câu 10: SA payment có quyền delete pods cluster-wide**

**Kế hoạch remediate**:

1. **Tối thiểu quyền cần giữ**:
   - payment SA chỉ cần `get/list/watch` pods trong namespace `payment` (hoặc namespace của nó)
   - Không cần `delete` pods (trừ khi có logic đặc biệt, nhưng thường không)
   - Không cần ClusterRoleBinding (cluster-wide) — chỉ RoleBinding trong namespace

2. **Cách kiểm chứng bằng `kubectl auth can-i`**:
   ```bash
   # Trước khi fix
   kubectl auth can-i delete pods --as=system:serviceaccount:payment:payment-sa -A
   # yes (toàn cluster) → LỖI
   
   # Sau khi fix: xóa ClusterRoleBinding, tạo RoleBinding
   kubectl delete clusterrolebinding payment-cluster-binding
   kubectl create rolebinding payment-binding \
     --role=pod-reader \
     --serviceaccount=payment:payment-sa \
     -n payment
   
   # Kiểm chứng lại
   kubectl auth can-i delete pods --as=system:serviceaccount:payment:payment-sa -n payment
   # no → ĐÚNG
   kubectl auth can-i list pods --as=system:serviceaccount:payment:payment-sa -n payment
   # yes → ĐÚNG
   ```

3. **Quy trình preventing tái diễn**:
   - **RBAC review định kỳ**: Hàng tháng chạy `kubectl auth can-i --list --as=system:serviceaccount:...` cho mọi SA, export report, review với security team.
   - **Policy engine (OPA/Gatekeeper hoặc Kyverno)**: Viết policy từ chối ClusterRoleBinding cho SA của app (chỉ cho phép cho cluster addon như metrics-server). Policy ví dụ: "ClusterRoleBinding chỉ chấp nhận subject là group `system:serviceaccounts:kube-system`".
   - **Admission controller**: PodSecurity Admission (profile `restricted`) + custom admission webhook check RBAC trước khi apply.
   - **GitOps review**: Mọi thay đổi RBAC trong Git phải qua PR review bắt buộc (2 approvers, gồm security team).
   - **Audit logging**: Bật Kubernetes Audit Policy log mọi RBAC change (create/update/delete Role, RoleBinding, ClusterRole, ClusterRoleBinding) → gửi về SIEM.

### 1 câu Synthesis

**Câu 11: End-to-end luồng từ `kubectl apply` tới request tới Pod healthy**

**Luồng chi tiết**:

1. **Developer chạy `kubectl apply -f deployment.yaml`**:
   - kubectl gửi YAML tới API Server (HTTPS + authentication)
   - API Server validate YAML, lưu vào etcd (desired state)

2. **Deployment Controller** (chạy trong kube-controller-manager):
   - Watch thấy Deployment mới/updated trong etcd
   - Tạo/cập nhật ReplicaSet với selector khớp label trong `spec.template.metadata.labels`
   - ReplicaSet tạo Pod objects (chưa scheduled)

3. **Scheduler** (kube-scheduler):
   - Watch thấy Pod ở trạng thái Pending (chưa có `spec.nodeName`)
   - Filter nodes: đủ CPU/memory requests, không taint cấm, affinity/anti-affinity thỏa
   - Score nodes, chọn node tốt nhất
   - Bind Pod → node (update `spec.nodeName`)

4. **kubelet** (trên node được chọn):
   - Watch thấy Pod assigned tới node mình
   - Pull image (nếu chưa có)
   - Tạo container theo `spec.containers`
   - Chạy startupProbe → livenessProbe → readinessProbe
   - Khi readiness pass, update Pod status: `Ready: True`

5. **Endpoints Controller**:
   - Watch thấy Pod Ready
   - Cập nhật Endpoints object: thêm IP:port của Pod vào danh sách backends

6. **kube-proxy** (trên mọi node):
   - Watch thấy Endpoints thay đổi
   - Cập nhật iptables/IPVS rules: chuyển packet từ Service ClusterIP → một trong các Endpoints

7. **CoreDNS**:
   - Resolve `web-svc.default.svc.cluster.local` → ClusterIP của Service

8. **Ingress Controller** (nginx pod):
   - Watch thấy Ingress resource mới
   - Đọc rules (host/path → backend Service)
   - Cập nhật nginx config: server block cho host, location cho path, proxy_pass tới Service ClusterIP
   - Reload nginx

9. **HPA Controller** (nếu có HPA):
   - Đọc metrics từ metrics-server (CPU/memory usage)
   - Tính desiredReplicas = ceil(currentReplicas × currentMetric / targetMetric)
   - Nếu desiredReplicas ≠ currentReplicas, update Deployment `spec.replicas`
   - Loop trên lại từ bước 2

10. **Request từ Internet**:
    - Client → DNS resolve hostname → IP của LoadBalancer/Node
    - LoadBalancer/Node → Ingress controller pod (qua NodePort hoặc host network)
    - Ingress controller (nginx) đọc config, route theo Host header + path → proxy_pass tới Service ClusterIP
    - kube-proxy (iptables) chuyển packet từ ClusterIP → Pod Endpoint (load balance round-robin/random)
    - Pod nhận request, xử lý, trả response

**RBAC đóng vai trò ở đâu**:
- **Bước 1**: API Server authenticate developer (token/cert), authorize bằng RBAC (check Role/ClusterRoleBinding) → cho phép create/update Deployment
- **Bước 4**: kubelet gọi API Server để update Pod status → RBAC check kubelet có quyền update pods/status không
- **Bước 6**: kube-proxy đọc Endpoints → RBAC check kube-proxy có quyền read endpoints không
- **Bước 8**: Ingress controller đọc Ingress, Services, Endpoints → RBAC check có quyền read các resource đó không
- **Bước 10**: Nếu Pod cần gọi API Server (ví dụ read ConfigMap), RBAC check ServiceAccount của Pod có quyền không

RBAC là lớp authorization cho mọi API call tới API Server — không ảnh hưởng data plane (traffic giữa Pod), chỉ control plane (ai được làm gì với resource nào).

---

## PART 10 — Hands-on Labs (3 labs)

### Lab 1 — Deploy ứng dụng web hoàn chỉnh với self-healing

**Estimated time**: 45 phút

**Hints/Giải pháp**:

```yaml
# deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-deploy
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

```yaml
# service.yaml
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
```

**Commands**:
```bash
kubectl apply -f deployment.yaml -f service.yaml
kubectl get deploy,pods,endpoints
kubectl delete pod -l app=web  # quan sát pod mới tạo lại
kubectl set image deploy/web-deploy web=nginx:1.28-alpine
kubectl rollout status deploy/web-deploy
kubectl rollout history deploy/web-deploy
# Hammer curl:
for i in {1..60}; do curl -s -o /dev/null -w "%{http_code}\n" $(minikube service web-svc --url); sleep 1; done | grep -v 200  # không có 5xx/000
kubectl scale deploy/web-deploy --replicas=5
```

**Acceptance criteria check**:
- (a) `kubectl get pods` thấy 3/3 Ready
- (b) Sau `kubectl delete pod`, pod mới tạo trong <30s (quan sát AGE column)
- (c) `kubectl rollout history` có ≥2 revisions sau khi update image
- (d) Hammer curl 60s không trả 5xx/000 (tất cả 200)
- (e) `kubectl get endpoints web-svc` có 3 IPs (khớp số pod Ready)

**Rubric**:

| Tiêu chí | Đạt (100%) | Một phần (50%) | Không đạt (0%) |
|----------|------------|----------------|----------------|
| **Functional** | 3/3 pods Ready, self-healing <30s, rolling update không downtime, scale lên 5 | Self-healing chậm >60s, hoặc rolling update có 5xx ngắn | Pod không Ready, hoặc CrashLoopBackOff |
| **Performance** | Hammer curl 60s tất cả 200, rollout <2 phút | Có 1-2 request 5xx, rollout >3 phút | Nhiều 5xx, rollout treo |
| **Code quality** | YAML có resources, 2 probes, strategy rõ ràng, labels nhất quán | Thiếu 1 probe hoặc resources | Thiếu cả probes và resources |

---

### Lab 2 — Ingress + Service networking với DNS nội bộ

**Estimated time**: 30 phút

**Hints/Giải pháp**:

```yaml
# service-ingress.yaml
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

**Commands**:
```bash
minikube addons enable ingress
kubectl apply -f service-ingress.yaml
# Chờ ingress controller Ready:
kubectl wait --for=condition=ready pod -l app.kubernetes.io/component=controller -n ingress-nginx --timeout=90s

# Thêm hosts
echo "$(minikube ip) web.local" | sudo tee -a /etc/hosts

# Test
curl http://web.local  # 200
curl -H "Host: wrong.local" http://$(minikube ip)  # 404

# DNS nội bộ
kubectl exec -it deploy/web-deploy -- sh -c "wget -qO- http://web-svc && nslookup web-svc.default.svc.cluster.local"

# Namespace scoping
kubectl create ns test-ns
kubectl run tmp --rm -it --image=busybox --restart=Never -n test-ns -- nslookup web-svc  # FAIL
kubectl run tmp --rm -it --image=busybox --restart=Never -n test-ns -- nslookup web-svc.default.svc.cluster.local  # OK

kubectl get ingress  # thấy ADDRESS column
```

**Acceptance criteria check**:
- (a) `curl http://web.local` trả 200
- (b) Host header sai → 404 (default backend)
- (c) `nslookup web-svc.default.svc.cluster.local` từ trong cluster → 10.96.x.x
- (d) Từ namespace khác, `nslookup web-svc` FAIL (not found), phải dùng FQDN `web-svc.default.svc.cluster.local`
- (e) `kubectl get ingress` có ADDRESS (minikube ip)

**Rubric**:

| Tiêu chí | Đạt (100%) | Một phần (50%) | Không đạt (0%) |
|----------|------------|----------------|----------------|
| **Functional** | curl 200, host routing đúng, DNS resolve, namespace scoping rõ ràng | curl 200 nhưng không test host routing hoặc namespace | Ingress không hoạt động, curl 404/503 |
| **Performance** | Ingress controller Ready <2 phút, DNS resolve <1s | Ingress controller chậm >5 phút | Ingress controller CrashLoopBackOff |
| **Code quality** | YAML có annotations, pathType, host rõ ràng; test đầy đủ 5 criteria | Thiếu annotations hoặc pathType | YAML sai cú pháp, không apply được |

---

### Lab 3 — HPA tự động scale + RBAC least privilege

**Estimated time**: 45 phút

**Hints/Giải pháp**:

```yaml
# rbac.yaml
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

**Commands**:
```bash
# HPA
minikube addons enable metrics-server
kubectl wait --for=condition=ready pod -l k8s-app=metrics-server -n kube-system --timeout=90s
kubectl top pods  # phải hoạt động

kubectl autoscale deployment web-deploy --cpu-percent=50 --min=3 --max=10
kubectl get hpa  # TARGETS <unknown>/50% → chờ 30s → số thật

# Load generator
kubectl run load-gen --rm -it --image=busybox --restart=Never -- \
  /bin/sh -c "while true; do wget -qO- http://web-svc > /dev/null; done"
# Chờ 2-3 phút, quan sát:
kubectl get hpa  # TARGETS >50%, REPLICAS tăng
kubectl get pods  # thấy nhiều pod

# Dừng load (Ctrl+C load-gen), chờ 5-10 phút:
kubectl get hpa  # REPLICAS giảm về 3

# RBAC
kubectl apply -f rbac.yaml
kubectl auth can-i list pods --as=system:serviceaccount:default:app-reader -n default  # yes
kubectl auth can-i delete pods --as=system:serviceaccount:default:app-reader -n default  # no

# Test với pod
kubectl run debug --rm -it --serviceaccount=app-reader --image=bitnami/kubectl -- get pods  # OK
kubectl run debug --rm -it --serviceaccount=app-reader --image=bitnami/kubectl -- delete pod <tên-pod>  # 403

# Gỡ binding
kubectl delete rolebinding read-pods
kubectl auth can-i list pods --as=system:serviceaccount:default:app-reader -n default  # no (403)
```

**Acceptance criteria check**:
- (a) `kubectl get hpa` thấy TARGETS số thực (ví dụ `15%/50%`), không phải `<unknown>`
- (b) Dưới load ≥60s, REPLICAS > 3 (ví dụ 5, 7)
- (c) Sau khi dừng load, REPLICAS quay về 3 trong vài phút (scaleDown stabilization window)
- (d) `can-i list pods` = yes, `can-i delete pods` = no
- (e) Pod chạy với SA app-reader nhận 403 khi `kubectl delete pod`

**Rubric**:

| Tiêu chí | Đạt (100%) | Một phần (50%) | Không đạt (0%) |
|----------|------------|----------------|----------------|
| **Functional** | HPA scale up/down đúng, RBAC yes/no rõ ràng, 403 khi delete | HPA scale nhưng không quay về min, hoặc RBAC test không đầy đủ | HPA không scale (TARGETS unknown), hoặc RBAC không hoạt động |
| **Performance** | HPA phản ứng trong 2-3 phút, scale down trong 5-10 phút | HPA chậm >5 phút để scale up | HPA không bao giờ scale |
| **Code quality** | YAML RBAC đúng cấu trúc, test đầy đủ với can-i và pod thực | YAML đúng nhưng không test với pod | YAML sai (sai namespace, sai kind) |

---

## Tổng thời gian ước lượng

- **Lab 1**: 45 phút
- **Lab 2**: 30 phút
- **Lab 3**: 45 phút
- **Tổng**: 120 phút (2 giờ)

Thời gian này bao gồm: đọc hiểu yêu cầu (10 phút), viết YAML (20 phút), chạy commands và debug (60 phút), kiểm tra acceptance criteria (30 phút).

---

## PART 1 — Self-check Questions (Checklist objectives)

**Câu 1: Giải thích được desired state vs actual state và chỉ ra controller cho từng object**

Desired state = `spec` trong YAML (ví dụ `replicas: 3`). Actual state = `status` trong Kubernetes (ví dụ `readyReplicas: 2`). Controller liên tục reconcile: đọc spec → so với status → hành động để status = spec.

Controllers:
- Deployment controller: tạo/cập nhật ReplicaSet
- ReplicaSet controller: đảm bảo số pod khớp selector
- Scheduler: bind Pod → node
- kube-proxy: cập nhật iptables rules cho Service
- HPA controller: tính desiredReplicas từ metrics
- Ingress controller: cập nhật config proxy từ Ingress rules
- Authorizer (RBAC): check quyền cho mỗi API call

**Câu 2: Viết từ memory 1 Deployment có resources + 2 probes + 1 Service + 1 Ingress hợp lệ**

Xem Lab 1 và Lab 2 để thấy YAML mẫu. Điểm quan trọng:
- Deployment: `replicas`, `selector.matchLabels`, `template.metadata.labels` phải khớp, `resources.requests/limits`, `livenessProbe`, `readinessProbe`
- Service: `selector` khớp label Pod, `ports.port` và `targetPort`
- Ingress: `rules.host`, `rules.http.paths.path`, `backend.service.name` khớp Service name

**Câu 3: Chẩn đoán được 3 lỗi: Pending, CrashLoopBackOff, ImagePullBackOff**

- **Pending**: `kubectl describe pod` → Events: "0/3 nodes available: Insufficient cpu" → thiếu resource, node taint, PVC chưa bound
- **CrashLoopBackOff**: `kubectl logs --previous` → xem log crash; `kubectl describe pod` → Last State: Exit Code 137 = OOM, 1 = exception
- **ImagePullBackOff**: `kubectl describe pod` → "Failed to pull image" → sai tag, thiếu imagePullSecret, registry unreachable

**Câu 4: Phân biệt đúng liveness / readiness / startup bằng 1 ví dụ tình huống**

Tình huống: Java app khởi động 40s, kết nối DB khi boot.

- **startupProbe**: `httpGet /health/liveness`, `periodSeconds: 5`, `failureThreshold: 12` → cho 60s khởi động, chặn liveness/readiness đánh giá
- **livenessProbe**: `httpGet /health/liveness`, `periodSeconds: 10` → check process sống, không check DB (tránh restart khi DB chậm)
- **readinessProbe**: `httpGet /health/readiness`, `periodSeconds: 5` → check DB connection, khi fail gỡ khỏi Endpoints (không nhận traffic nhưng không restart)

**Câu 5: Giải thích được ClusterIP là virtual IP và tại sao curl từ ngoài không vào được**

ClusterIP là IP ảo không gắn với NIC vật lý — chỉ tồn tại trong network namespace của cluster. kube-proxy cài iptables/IPVS rules trên mỗi node để chuyển packet từ ClusterIP → Pod Endpoints. Request từ ngoài cluster không đi qua rules này vì không có route tới ClusterIP range (thường 10.96.0.0/12).

**Câu 6: Dùng `kubectl auth can-i` kiểm chứng least privilege cho ServiceAccount**

```bash
# Check quyền cụ thể
kubectl auth can-i list pods --as=system:serviceaccount:default:app-reader -n default
# yes → có quyền

kubectl auth can-i delete pods --as=system:serviceaccount:default:app-reader -n default
# no → không có quyền (đúng, least privilege)

# List tất cả quyền
kubectl auth can-i --list --as=system:serviceaccount:default:app-reader -n default
# Xem đầy đủ verbs/resources được phép
```

Dùng để audit: sau khi tạo Role/RoleBinding, check xem SA có đúng quyền mong muốn không, không thừa không thiếu.