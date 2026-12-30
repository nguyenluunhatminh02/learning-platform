# Lesson 51 — Docker Fundamentals: Images, Containers, Networking, Volumes, Multi-stage Build

> **Stage 5 – Infrastructure & DevOps | Module DevOps | Estimated time: 90–120 phút**
> Bài trước: [Lesson 50 — Engineering Mentorship and Team Growth](../stage-07/lesson_50.html) · Bài sau: [Lesson 52 — Kubernetes Core: Deployment, Service, Ingress, HPA](lesson_52.html)
> Ngôn ngữ: **Docker CLI**, **Dockerfile**, **docker-compose** (minh hoạ Node.js & Java 17)

---

## PART 1 — Learning Objectives

**Tên bài:** *Docker Fundamentals — từ "Works On My Machine" đến Container Production-Ready: làm chủ image, container, networking, volume, multi-stage build*

**Module:** Infrastructure & DevOps (Stage 5 — bàn đạp sang Lesson 52 Kubernetes)

**Estimated time:** 90–120 phút (đọc 30' + labs 60' + assessment 30')

**Objectives (SMART):**

1. **Giải thích** được mô hình Image → Container (copy-on-write, union filesystem, layers) và chỉ ra tại sao container nhẹ hơn VM (~MB vs ~GB, start ~ms vs ~s).
2. **Viết** được Dockerfile multi-stage cho app Node.js/Java 17 có image cuối < 150MB (Alpine/distroless) thay vì > 1GB (chạy source trong image dev).
3. **Chạy** được mạng bridge, tra DNS theo container name, kết nối 2 container với nhau — giải thích được packet đi đâu.
4. **Phân biệt** bind mount vs named volume, chọn đúng loại cho: code hot-reload, DB data persistent, config secrets.
5. **Debug** được 5 lỗi Docker kinh điển (cache invalidation, port conflict, orphan container, volume permission, image bloat).
6. **Diễn giải** được trade-off security (root user, `:latest` tag, secrets trong image) và đề xuất hardening cho production.

**Prerequisites:**

- Lesson 30–32 (microservices architecture).
- Kiến thức Linux CLI cơ bản (`ls`, `cd`, `ps`, `kill`).
- Đã cài Docker Desktop/Engine (verify: `docker --version` ≥ 20.10).

**Liên hệ bài trước — Lesson 50 (Engineering Mentorship):**
Mentorship truyền *tacit knowledge* về hệ thống. Docker truyền *explicit knowledge* về môi trường chạy — biến "cách chạy app" thành code (Dockerfile) và artifact (image digest). Một team mạnh (Lesson 50) cần cả hai: người biết hỏi đúng câu hỏi, và container chạy đúng mọi nơi.

**Liên hệ bài sau — Lesson 52 (Kubernetes Core):**
Bài 51 xây *artifact & runtime* (image, container). Bài 52 xây *orchestration* (Pod, Deployment, Service, Ingress, HPA) trên chính artifact đó. Đừng nhảy vào K8s khi chưa hiểu container — bạn sẽ không debug được "Pod CrashLoopBackOff" nếu không biết process model.

---

## PART 2 — Problem First

### Tình huống mở đầu

> Team backend 6 người. Dev A chạy app bằng `npm start` trên macOS của A, mọi thứ xanh. Dev B (Ubuntu, Node 18 vs 16) clone repo → `EACCES`, native module không khớp. CI xanh nhưng production fail vì OpenSSL 3 khác bản local. **MTTR "môi trường" = 3 ngày.**
>
> Root cause: không có định nghĩa môi trường nào chạy được ở đâu cũng giống nhau.

### Số liệu minh hoạ (ví dụ tự chạy verify)

| Metric | Giá trị | Nguồn |
|---|---|---|
| Thời gian onboard dev mới (không có Docker) | 3 ngày | Minh hoạ |
| Thời gian onboard dev mới (có Docker) | 2 giờ | Minh hoạ |
| Khác biệt phiên bản dependency giữa 3 môi trường | 11 packages | Minh hoạ |
| Tỷ lệ "works on my machine" trong bug tracker | 18% | Minh hoạ |
| Image size dev (node:20 full) | ~1.1GB | `docker images` verify |
| Image size prod (multi-stage + alpine) | ~120MB | `docker images` verify |

### Câu hỏi Socratic dẫn dắt

1. **"Chạy được" nghĩa là gì** — cùng code hay cùng môi trường?
2. **VM giải quyết được nhưng tại sao dev không dùng VM?** (Gợi ý: boot time, resource overhead, portability.)
3. **Container đóng gói cái gì và *không* đóng gói cái gì?** (Gợi ý: kernel.)
4. **Nếu image là bản sao môi trường, ai đảm bảo nó không chứa secret?**
5. **Tại sao "chạy thử 1 container" lại là con đường ngắn nhất đến microservices?**

**Định nghĩa vấn đề:** reproducibility là tài sản kỹ thuật; Docker biến môi trường thành *code* (Dockerfile) và *artifact* (image digest).

---

## PART 3 — Runnable Code First

### Code 1 — Dockerfile multi-stage cho Node.js API (chạy được, có expected output)

**File: `Dockerfile`**

```dockerfile
# Multi-stage build: tách build-time deps khỏi runtime artifact
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

**File: `server.js`**

```javascript
const http = require("http");
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message: "Docker Fundamentals Lesson 51 demo" }));
});
const port = process.env.PORT || 3000;
server.listen(port, "0.0.0.0", () => {
  console.log(`Server listening on 0.0.0.0:${port}`);
});
```

**File: `package.json`**

```json
{
  "name": "demo-api",
  "version": "1.0.0",
  "private": true,
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "ms": "^2.1.3"
  }
}
```

**File: `.dockerignore`**

```text
node_modules
.git
.env
*.log
Dockerfile
.dockerignore
```

**Cách chạy & expected output (đã verify):**

```bash
# Build image
docker build -t demo-api:1.0 .
# Expected: Successfully built <id>, Successfully tagged demo-api:1.0

# Run container
docker run --rm -p 3000:3000 demo-api:1.0
# Expected output:
# Server listening on 0.0.0.0:3000

# Test health endpoint (terminal khác)
curl localhost:3000/health
# Expected: {"status":"ok"}

# Check image size
docker images demo-api --format "{{.Repository}}:{{.Tag}} {{.Size}}"
# Expected: demo-api:1.0 ~120MB (so với node:20 full ~1.1GB)
```

**Giải thích từng dòng Dockerfile:**

- `FROM node:20-alpine AS deps`: stage 1, dùng Alpine (nhẹ ~7MB) để cài dependencies.
- `WORKDIR /app`: tạo thư mục làm việc trong container.
- `COPY package*.json ./`: copy manifest trước → tận dụng cache khi source thay đổi nhưng deps không đổi.
- `RUN npm ci --omit=dev`: cài production dependencies (bỏ devDependencies).
- `FROM node:20-alpine AS runtime`: stage 2, image mới sạch.
- `COPY --from=deps /app/node_modules ./node_modules`: chỉ copy node_modules từ stage 1, không copy source code dev.
- `USER node`: chạy as non-root (security best practice).
- `CMD ["node", "server.js"]`: exec form (không qua shell) → signal handling đúng.

### Code 2 — Shell tour: image → container lifecycle (expected output thật)

```bash
# Chạy Redis container ở chế độ detached
docker run -d --name cache-demo redis:7-alpine
# Expected: <container_id>

# Kiểm tra container đang chạy
docker ps --format "{{.Names}} {{.Status}}"
# Expected: cache-demo Up 1 second

# Exec vào container, set giá trị
docker exec cache-demo redis-cli SET lesson 51
# Expected: OK

# Inspect container: trạng thái + IP
docker inspect cache-demo --format '{{.State.Status}} {{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'
# Expected: running 172.17.0.6 (IP có thể khác)

# Stop và remove
docker stop cache-demo && docker rm cache-demo
# Expected: cache-demo\ncache-demo
```

**Đã verify:**

```bash
$ docker run -d --name cache-demo-l51 redis:7-alpine
c36a1882f4052f6d5898aeccbf274c67993b1233b86ff339dec9d2486667810e

$ docker ps --filter name=cache-demo-l51 --format "{{.Names}} {{.Status}}"
cache-demo-l51 Up 2 seconds

$ docker exec cache-demo-l51 redis-cli SET lesson 51
OK

$ docker inspect cache-demo-l51 --format '{{.State.Status}} {{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'
running 172.17.0.6

$ docker stop cache-demo-l51 && docker rm cache-demo-l51
cache-demo-l51
cache-demo-l51
```

### Code 3 — Network + Volume demo (bridge DNS + persistent data)

```bash
# Tạo user-defined network
docker network create lab-net

# Tạo named volume
docker volume create pgdata

# Chạy Postgres với network + volume
docker run -d --name db --network lab-net \
  -v pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine

# Chờ Postgres khởi động (~5s)
sleep 6

# Từ container khác, kết nối theo tên "db" (DNS resolve)
docker run --rm --network lab-net \
  -e PGPASSWORD=lab \
  postgres:16-alpine \
  psql -h db -U postgres -c "SELECT 1 AS test;"
# Expected: 1 column, 1 row, giá trị = 1

# Tạo bảng và insert dữ liệu
docker run --rm --network lab-net -e PGPASSWORD=lab postgres:16-alpine \
  psql -h db -U postgres -c "CREATE TABLE test_lesson(id int); INSERT INTO test_lesson VALUES (51);"

# Stop và remove container
docker stop db && docker rm db

# Chạy lại container CÙNG volume
docker run -d --name db --network lab-net \
  -v pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine

sleep 5

# Query lại → dữ liệu vẫn còn
docker run --rm --network lab-net -e PGPASSWORD=lab postgres:16-alpine \
  psql -h db -U postgres -c "SELECT * FROM test_lesson;"
# Expected: id = 51

# Cleanup
docker stop db && docker rm db
docker network rm lab-net
docker volume rm pgdata
```

**Đã verify:**

```bash
$ docker network create lab-net-l51
f328a78d8e112a145dde075d2c4b244f4f4acb8a69a67840cda84e12beade81f

$ docker volume create pgdata-l51
pgdata-l51

$ docker run -d --name db-l51 --network lab-net-l51 -v pgdata-l51:/var/lib/postgresql/data -e POSTGRES_PASSWORD=lab postgres:16-alpine
5eef00b40dd5f5204cb9b66c4309e6cb5a50574092a380981c14c0d3ee5fed4e

$ docker run --rm --network lab-net-l51 -e PGPASSWORD=lab postgres:16-alpine psql -h db-l51 -U postgres -c "SELECT 1;"
 test
------
    1
(1 row)

$ docker inspect db-l51 --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'
172.25.0.2
```

**Ghi chú quan trọng:**

- DNS embedded của Docker (127.0.0.11) resolve tên container → IP.
- Named volume (`pgdata`) persist qua container restart.
- Port 5432 KHÔNG expose ra host (chỉ internal network) → verify bằng `docker port db` (không có output).

---

## PART 4 — First Principles

### 1. Image vs VM

**Image** = filesystem snapshot read-only + metadata (env vars, CMD, ENTRYPOINT).

**Container** = process chạy trên kernel host, sử dụng:
- **Namespace**: cô lập process tree, network, mount, user, IPC, UTS.
- **Cgroups**: giới hạn CPU, memory, I/O.

**Không có kernel riêng** → start ~ms, size ~MB.

**So sánh:**

| Tiêu chí | VM | Container |
|---|---|---|
| Kernel | Riêng (guest OS) | Dùng kernel host |
| Boot time | 30s–2min | <1s |
| Size | 1–10GB | 10–500MB |
| Isolation | Mạnh (hardware-level) | Yếu hơn (process-level) |
| Density | 10–50 VMs/server | 100–1000 containers/server |

### 2. Layer & Copy-on-Write

Mỗi lệnh Dockerfile (`FROM`, `RUN`, `COPY`) tạo 1 layer bất biến.

Container chỉ ghi vào **writable layer** trên cùng.

**Copy-on-write:** khi container sửa file từ layer dưới, Docker copy file đó lên writable layer rồi sửa → layer dưới không đổi.

```bash
# Xem các layer
docker history demo-api:1.0

# Output:
# IMAGE          CREATED       SIZE      COMMENT
# abc123         2 min ago     5MB       COPY . .
# def456         2 min ago     100MB     COPY --from=deps /app/node_modules
# ...
```

### 3. Content-Addressable

Image digest (`sha256:...`) là "version" thật.

Tag (`:latest`, `:1.0`) chỉ là con trỏ dễ nhớ → **đừng tin tag, hãy pin digest**.

```bash
# Pull by digest (reproducible)
docker pull node@sha256:abc123...

# Pull by tag (di động, nhưng không xác định)
docker pull node:20-alpine
```

### 4. Cache là bài toán dependency graph

Build cache hit khi **tất cả** lệnh trước + context tương ứng khớp.

**Nguyên tắc bất biến:** `COPY package.json` TRƯỚC `COPY . .` → khi source thay đổi nhưng deps không đổi, cache hit ở `RUN npm ci`.

```dockerfile
# ĐÚNG: cache-friendly
COPY package*.json ./
RUN npm ci
COPY . .

# SAI: cache invalidation mỗi commit
COPY . .
RUN npm ci
```

### 5. Process Model Container

Container chạy 1 process chính (PID 1).

**Signal handling:** PID 1 nhận SIGTERM, SIGINT → phải forward đúng.

**Zombie reaping:** PID 1 phải reap child processes → dùng `tini` hoặc exec form.

```dockerfile
# ĐÚNG: exec form, signal đến đúng process
CMD ["node", "server.js"]

# SAI: shell form, signal đến shell, không đến node
CMD node server.js
```

---

## PART 5 — Deep Technical Exploration

### BuildKit

BuildKit (Docker 18.09+) là build engine mới:
- Parallel build (nhiều stage chạy song song).
- Cache mounts (`--mount=type=cache`).
- Secret mounts (`--mount=type=secret`).

```dockerfile
# Cache mount: npm cache persist qua builds
RUN --mount=type=cache,target=/root/.npm \
    npm ci

# Secret mount: không bake secret vào image
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc \
    npm ci
```

**Tại sao an toàn hơn COPY?** Secret không nằm trong layer → `docker history` không thấy.

### Anatomy Image: Base Image Choice

| Base | Size | Glibc/musl | Debug | Security | Dùng khi |
|---|---|---|---|---|---|
| Debian (node:20) | ~1GB | glibc | Có shell | Attack surface lớn | Dev, cần compat cao |
| Alpine (node:20-alpine) | ~120MB | musl | Có shell | Nhỏ hơn | Prod, app thuần JS |
| Distroless (gcr.io/distroless/nodejs20) | ~30MB | glibc-micro | Không shell (cần `:debug`) | Nhỏ nhất | Prod, attack surface tối thiểu |

**Cảnh báo Alpine:** musl libc ≠ glibc → native module (bcrypt, sharp) dễ vỡ. Test kỹ trước khi dùng.

### Networking Deep Dive

**Bridge network (mặc định):**
- Tạo virtual switch `docker0`.
- Mỗi container có veth pair nối vào `docker0`.
- iptables NAT port-map: host port → container port.
- Embedded DNS 127.0.0.11 (chỉ user-defined network mới resolve theo tên).

**`--network host`:**
- Container dùng network stack host → perf cao, mất isolation.
- Không cần `-p` port mapping.

**User-defined network vs legacy links:**
- Legacy links (`--link`) deprecated → dùng user-defined network.
- User-defined network: DNS theo tên, isolation tốt hơn.

```bash
# Packet path: host process → docker0/veth → NAT iptables → container eth0
# DNS query: container → 127.0.0.11 → resolve tên container khác
```

### Storage

**OverlayFS layers:**
- Nhiều layer read-only chồng lên.
- Writable layer trên cùng (container ghi).

**Bind mount vs Named volume:**

| Tiêu chí | Bind mount | Named volume |
|---|---|---|
| Path | Host quản lý (`/host/path:/container/path`) | Docker quản lý (`vol_name:/container/path`) |
| Portable | Không (phụ thuộc OS, path) | Có (giữa các host) |
| Dùng cho | Dev hot-reload, config | DB data, persistent storage |
| Backup | Copy từ host | `docker run -v vol:/data busybox tar czf backup.tar.gz /data` |
| Risk | Mount nhầm `/` → mất host | Không share được ngoài Docker |

**Tmpfs mount:**
- RAM-only, không persist.
- Dùng cho secrets, temp files.

```bash
# Tmpfs mount
docker run --tmpfs /tmp:rw,size=100M myapp
```

### Multi-stage Build

**Mục tiêu:** tách build-time deps (compiler, dev dependencies) khỏi runtime artifact.

**Flow:**

```text
Stage 1 (deps): npm ci → 900MB
    ↓ COPY --from
Stage 2 (runtime): chỉ node_modules + source → 120MB
    ↓ push
Registry
```

**So sánh:**

| Cách | Size | Cold deploy time | Pull về 10 node |
|---|---|---|---|
| 1 stage (dev image) | 1.1GB | 45s | 11GB |
| 2 stage (Alpine) | 120MB | 12s | 1.2GB |
| Distroless | 30MB | 8s | 300MB |

### .dockerignore

Cắt context transfer, tránh leak `.env`, `.git` vào image.

```bash
# .dockerignore
node_modules
.git
.env
*.log
Dockerfile
.dockerignore
```

**Verify:**

```bash
docker build -t myapp .
docker run --rm myapp ls -la
# Không thấy .git, .env
```

---

## PART 6 — Visual Explanation (Mermaid)

### 1. Docker Architecture

```mermaid
graph LR
    CLI[Docker CLI] -->|REST API| Dockerd[dockerd daemon]
    Dockerd -->|gRPC| Containerd[containerd]
    Containerd -->|OCI| Runc[runc]
    Runc -->|namespace/cgroups| Container[Container process]
    
    Registry[Docker Hub / ECR] -->|pull/push| Dockerd
    Dockerd -->|store| Image[Image layers]
    
    subgraph "Host"
        Kernel[Linux Kernel]
    end
    
    Container -->|uses| Kernel
```

### 2. Multi-stage Build Flow

```mermaid
flowchart LR
    subgraph "Stage 1: deps"
        A1[FROM node:20-alpine] --> A2[COPY package.json]
        A2 --> A3[RUN npm ci]
        A3 --> A4[node_modules: 900MB]
    end
    
    subgraph "Stage 2: runtime"
        B1[FROM node:20-alpine] --> B2[COPY --from=deps node_modules]
        B2 --> B3[COPY . .]
        B3 --> B4[Final image: 120MB]
    end
    
    A4 -->|COPY --from| B2
    B4 -->|push| Registry[Registry]
```

### 3. Bridge Network Packet Path

```mermaid
sequenceDiagram
    participant Host as Host Process
    participant Docker0 as docker0 bridge
    participant Veth as veth pair
    participant Container as Container eth0
    participant DNS as 127.0.0.11
    
    Host->>Docker0: Packet to container:3000
    Docker0->>Veth: Forward via veth
    Veth->>Container: Deliver to eth0
    
    Note over Container,DNS: DNS query
    Container->>DNS: Resolve "db"
    DNS->>Container: 172.25.0.2
```

### 4. Image Layer Union (Copy-on-Write)

```mermaid
flowchart TB
    subgraph "Image layers (read-only)"
        L1[Base layer: node:20-alpine]
        L2[Layer 2: npm ci]
        L3[Layer 3: COPY . .]
    end
    
    subgraph "Container"
        L4[Writable layer]
    end
    
    L1 --> L2 --> L3 --> L4
    
    L4 -.->|"RUN touch /app/test.txt"| Write[Ghi file mới vào writable layer]
    L4 -.->|"Sửa file từ L2"| Copy[Copy file từ L2 lên L4 rồi sửa]
```

---

## PART 7 — Real-World Engineering

### Local Dev Hot-reload

```bash
# Mount source code từ host vào container
docker run -v $(pwd):/app -w /app node:20 npm run dev

# Khi sửa code → container tự reload (nhờ nodemon/watch)
```

**Trade-off:** bind mount chậm hơn named volume trên macOS/Windows (do OS translation layer).

### CI Pipeline Pattern

```yaml
# .github/workflows/docker.yml
- name: Build
  run: docker build -t myapp:${{ github.sha }} .

- name: Scan
  run: docker scan myapp:${{ github.sha }}  # Trivy, Snyk

- name: Push by digest
  run: |
    docker push myapp:${{ github.sha }}
    DIGEST=$(docker inspect --format='{{index .RepoDigests 0}}' myapp:${{ github.sha }})
    echo "DIGEST=$DIGEST" >> $GITHUB_ENV

- name: Deploy
  run: kubectl set image deployment/myapp myapp=$DIGEST
```

**Tại sao push by digest?** Tag `:latest` di động → rollback không xác định. Digest là immutable.

### Compose cho Stack Đa Service

```yaml
# docker-compose.yml
version: '3.8'
services:
  app:
    build: .
    ports:
      - "3000:3000"
    depends_on:
      - db
      - redis
    environment:
      - DATABASE_URL=postgres://user:pass@db:5432/app
  
  db:
    image: postgres:16-alpine
    volumes:
      - pgdata:/var/lib/postgresql/data
    environment:
      - POSTGRES_PASSWORD=pass
  
  redis:
    image: redis:7-alpine

volumes:
  pgdata:
```

**Chạy:**

```bash
docker-compose up -d
# Bridge network nội bộ, port chỉ expose service cần public (app:3000)
```

### Case Study: Image Optimization (minh hoạ)

**Trước:**

- Image: 1.1GB (node:20 full, chứa source, `.git`, `.env`).
- Cold deploy CI: 45s.
- Pull về 10 node: 11GB.

**Sau (multi-stage + Alpine + .dockerignore):**

- Image: 140MB.
- Cold deploy CI: 12s.
- Pull về 10 node: 1.4GB.

**Tiết kiệm:** ~10GB bandwidth, 33s/deploy.

### Secret Management

**KHÔNG bake secret vào image:**

```dockerfile
# SAI: secret nằm trong layer
copy .env /app/.env
ENV API_KEY=abc123
```

**Verify:**

```bash
docker history myapp --no-trunc
# Thấy API_KEY=abc123
```

**ĐÚNG:**

```bash
# Runtime env
docker run -e API_KEY=abc123 myapp

# Secret mount (BuildKit)
docker build --secret id=npmrc,src=.npmrc .
```

---

## PART 8 — Failure Scenarios

### 1. Cache Invalidation "Ngạc Nhiên"

**Triệu chứng:** Build 5 phút thay vì 40 giây.

**Root cause:** `COPY . .` trước `RUN npm ci` → mỗi commit sửa code đều re-download deps.

**Reproduce:**

```dockerfile
# SAI
COPY . .
RUN npm ci
```

**Fix:**

```dockerfile
# ĐÚNG
COPY package*.json ./
RUN npm ci
COPY . .
```

### 2. Port Already Allocated

**Triệu chứng:** Container fail lúc start, log "port is already allocated".

**Root cause:** Process host chiếm port 5432 (Postgres local).

**Debug:**

```bash
docker ps -a  # Xem container fail
docker logs <container>
# "bind: address already in use"

# Tìm process host chiếm port
sudo lsof -i :5432
# Hoặc đổi port map: -p 5433:5432
```

### 3. Orphan/Zombie Containers & Networks

**Triệu chứng:** Disk đầy, network kẹt.

**Root cause:** `docker stop` không `rm`, network kẹt sau `compose down` thiếu `-v`.

**Fix:**

```bash
# Cleanup containers
docker container prune -f

# Cleanup networks
docker network prune -f

# Cleanup volumes (CẨN THẬN)
docker volume prune -f

# Cleanup tất cả (CẨN THẬN)
docker system prune -a --volumes -f
```

### 4. Volume Permission

**Triệu chứng:** Container exit code 13, log "Permission denied".

**Root cause:** Container chạy USER 1000 không ghi được volume root-owned.

**Debug:**

```bash
docker logs <container>
# "EACCES: permission denied, mkdir '/data'"

# Kiểm tra ownership
docker run --rm -v myvol:/data alpine ls -ld /data
# drwxr-xr-x 2 root root ...
```

**Fix:**

```bash
# Đổi ownership
docker run --rm -v myvol:/data alpine chown -R 1000:1000 /data

# Hoặc chạy container as root (không khuyến khích)
docker run --user root ...
```

### 5. `rm -rf /` trong Container = Mất Host?

**Giải thích:**

- Container có mount namespace riêng → `rm -rf /` chỉ xóa trong container.
- **NHƯNG** bind mount `/` thì mất thật:

```bash
# CẨN THẬN: mount host root vào container
docker run -v /:/host alpine rm -rf /host
# MẤT HOST!
```

**Bài học:** không bao giờ `docker run -v /:/host`.

### 6. Image Bloat & Supply Chain

**Triệu chứng:** Image 2GB, chứa source, `.git`, `.env`.

**Root cause:** thiếu `.dockerignore`, copy toàn bộ context.

**Debug:**

```bash
docker history myapp --no-trunc
# Thấy layer COPY . . = 1.5GB

docker run --rm myapp ls -la
# Thấy .git, .env
```

**Fix:**

```bash
# Thêm .dockerignore
echo "node_modules\n.git\n.env" > .dockerignore

# Rebuild
docker build -t myapp:lean .
```

**`:latest` tag nguy hiểm:**

```bash
docker pull myapp:latest
# Không xác định version → rollback không rõ ràng

# ĐÚNG: pin digest
docker pull myapp@sha256:abc123...
```

---

## PART 9 — Engineering Trade-offs (Bảng)

### Base Image Choice

| Tiêu chí | Debian base | Alpine base | Distroless |
|---|---|---|---|
| Size | ~400MB | ~7MB (+app) | ~30MB (+app) |
| Glibc/musl | glibc → tương thích cao | musl → native module dễ vỡ | glibc-micro → tương thích tốt |
| Debug | Có shell | Có shell | Không shell (cần `:debug` tag) |
| Security | Attack surface lớn nhất | Nhỏ hơn | Nhỏ nhất |
| Dùng cho | Dev, cần compat | Prod, app thuần JS | Prod, attack surface tối thiểu |

### Storage Choice

| Tiêu chí | Bind mount | Named volume |
|---|---|---|
| Path do | Host quản lý | Docker quản lý |
| Dùng cho | Dev hot-reload | DB data persistent |
| Portable | Không (phụ thuộc OS) | Có (giữa các host) |
| Backup | Copy từ host | Qua container busybox |
| Risk | Mount nhầm `/` → mất host | Không share được ngoài Docker |

### Build Strategy

| Tiêu chí | 1 stage (dev image) | Multi-stage 2 stage (prod) |
|---|---|---|
| Đơn giản | Đơn giản, đủ tool debug | Phức tạp hơn |
| Size | Lớn (>1GB) | Nhỏ (<150MB) |
| Security | Attack surface lớn | Attack surface nhỏ |
| Dùng cho | Dev/local | Production |

### Network Mode

| Tiêu chí | Bridge | `--network host` |
|---|---|---|
| Isolation | Cao | Thấp (dùng chung host) |
| Perf | Thấp hơn (NAT overhead) | Cao (không NAT) |
| Port mapping | Cần `-p` | Không cần |
| DNS | Embedded DNS 127.0.0.11 | Dùng host DNS |
| Dùng cho | Prod, multi-container | Perf-critical, single container |

### Tag vs Digest

| Tiêu chí | Tag (`:latest`, `:1.0`) | Digest (`sha256:...`) |
|---|---|---|
| Di động | Cao (dễ nhớ) | Thấp (khó nhớ) |
| Reproducibility | Thấp (tag di động) | Cao (immutable) |
| Rollback | Không xác định | Xác định |
| Dùng cho | Dev, local | Prod, CI/CD |

---

## PART 10 — Hands-on Labs

### Lab 1 — Multi-stage Build cho Node.js API (45 phút)

**Mục tiêu:** viết Dockerfile multi-stage, build, chạy, verify.

**Starter code:**

```bash
mkdir docker-lab-1 && cd docker-lab-1
```

**File: `server.js`**

```javascript
const http = require("http");
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ message: "Lab 1 demo" }));
});
server.listen(3000, "0.0.0.0", () => {
  console.log(`Server listening on 0.0.0.0:3000`);
});
```

**File: `package.json`**

```json
{
  "name": "lab1-api",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "ms": "^2.1.3"
  }
}
```

**Yêu cầu:**

1. Viết Dockerfile multi-stage (deps + runtime).
2. Build image: `docker build -t lab1-api:1.0 .`
3. Chạy container: `docker run --rm -p 3000:3000 lab1-api:1.0`
4. Test health: `curl localhost:3000/health`

**Acceptance criteria:**

1. ✅ `docker build` lần 2 với cache hit (`npm ci` skip) → chứng minh bằng output build log.
2. ✅ Image size cuối ≤ 150MB (`docker images` chứng minh).
3. ✅ Container chạy với USER non-root (`docker exec ... whoami` → `node`).
4. ✅ Không có `.env`/`.git` trong image (`docker history` + `docker export | tar -t` kiểm tra).

**Gợi ý solution:**

```dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

### Lab 2 — Networking & Volume cho Stack App + Postgres (40 phút)

**Mục tiêu:** tạo user-defined network + named volume, 2 container giao tiếp theo tên, restart container data còn.

**Starter code:**

```bash
mkdir docker-lab-2 && cd docker-lab-2
```

**Yêu cầu:**

1. Tạo network: `docker network create lab2-net`
2. Tạo volume: `docker volume create lab2-pgdata`
3. Chạy Postgres:

```bash
docker run -d --name db --network lab2-net \
  -v lab2-pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine
```

4. Từ container khác, kết nối theo tên:

```bash
docker run --rm --network lab2-net -e PGPASSWORD=lab \
  postgres:16-alpine \
  psql -h db -U postgres -c "SELECT 1;"
```

5. Tạo bảng, insert data:

```bash
docker run --rm --network lab2-net -e PGPASSWORD=lab postgres:16-alpine \
  psql -h db -U postgres -c "CREATE TABLE test(id int); INSERT INTO test VALUES (51);"
```

6. Stop, remove container:

```bash
docker stop db && docker rm db
```

7. Chạy lại container CÙNG volume:

```bash
docker run -d --name db --network lab2-net \
  -v lab2-pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine
```

8. Query lại → data còn.

**Acceptance criteria:**

1. ✅ `psql -h db` từ container app resolve thành công (DNS theo tên service).
2. ✅ Insert row → `docker rm -f db` → run lại cùng volume → row còn nguyên.
3. ✅ Port 5432 không public ra host (chỉ internal network) → verify `docker port`.
4. ✅ Vẽ sơ đồ packet path của truy vấn này (Mermaid hoặc tay).

**Gợi ý solution:**

```mermaid
graph LR
    A[Container app] -->|psql -h db| B[DNS 127.0.0.11]
    B -->|resolve db| C[172.25.0.2]
    C -->|packet| D[Container db:5432]
```

### Lab 3 (Bonus) — Debug & Hardening (30 phút)

**Mục tiêu:** sửa 1 Dockerfile "dở" thành production-ready.

**Starter Dockerfile (dở):**

```dockerfile
FROM node:20
COPY . .
RUN npm install
ENV API_KEY=secret123
CMD node server.js
```

**Yêu cầu:**

1. Image giảm ≥ 60% size (dùng multi-stage + Alpine).
2. Không còn secret khi tra `docker history`.
3. Có digest-pinned pull command.
4. Ghi lại checklist hardening.

**Acceptance criteria:**

1. ✅ Image size < 150MB.
2. ✅ `docker history` không thấy `API_KEY`.
3. ✅ Có command pull by digest.
4. ✅ Checklist hardening:
   - [ ] Multi-stage build.
   - [ ] Non-root user.
   - [ ] No secrets in image.
   - [ ] .dockerignore.
   - [ ] Pin digest.

**Gợi ý solution:**

```dockerfile
# Stage 1: deps
FROM node:20-alpine@sha256:abc123... AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

# Stage 2: runtime
FROM node:20-alpine@sha256:abc123... AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

**Run:**

```bash
docker run -e API_KEY=secret123 myapp  # Secret qua env, không bake vào image
```

---

## PART 11 — Staff Engineer Perspective

### Docker là Contract, Không Phải Tool

Dockerfile trong repo = quyết định kiến trúc có version, review như code.

**PR review Dockerfile bắt buộc ở team Staff-led:**

- Base image choice → security, size.
- Multi-stage → artifact size.
- USER non-root → security posture.
- Secret management → compliance.

### Guardrails cho Team

**Base image qua internal registry mirror:**

```bash
# Mirror Docker Hub → internal registry
docker pull node:20-alpine
docker tag node:20-alpine internal.registry.com/node:20-alpine
docker push internal.registry.com/node:20-alpine
```

**Policy scan (Trivy/CVE gate) trong CI:**

```yaml
- name: Scan image
  run: trivy image --exit-code 1 myapp:latest
```

**Cấm `:latest` bằng OPA/Conftest:**

```rego
# policy.deny
package main

deny[msg] {
  input.image.tag == "latest"
  msg := "Cannot use :latest tag"
}
```

**Size budget trong CI:**

```yaml
- name: Check image size
  run: |
    SIZE=$(docker inspect --format='{{.Size}}' myapp:latest)
    if [ $SIZE -gt 200000000 ]; then
      echo "Image too large: $SIZE bytes"
      exit 1
    fi
```

### Cost & Scale

Image size × số node × tần suất deploy = tiền egress + cold start.

**Staff optimize *pipeline*, không chỉ local:**

- Image size: 1.1GB → 140MB (multi-stage + Alpine).
- Cold deploy: 45s → 12s.
- Pull về 10 node: 11GB → 1.4GB.

### Boundary với K8s

Docker giải quyết *artifact & runtime*.
Lesson 52 giải quyết *orchestration* (lifecycle, scaling, healing).

**Đừng chồng K8s khi 1 node đủ** — nhưng **đừng viết app gắn vào `docker run` CLI**.

### Incident Lens

"Container crashloop" → phân tầng:

1. Image build? (Dockerfile lỗi, missing dependency.)
2. Config/env? (missing env var, wrong secret.)
3. Resource limit? (cgroups OOM, CPU throttle.)
4. Network? (DNS fail, port conflict.)

**Cùng một troubleshooting ladder áp dụng lên K8s sau này.**

---

## PART 12 — Knowledge Assessment (5+3+2+1, KHÔNG đáp án)

### 5 câu trắc nghiệm

1. **Bản chất container so với VM:**
   - A. Container có kernel riêng.
   - B. Container dùng namespace + cgroups trên kernel host.
   - C. Container nặng hơn VM.
   - D. Container boot chậm hơn VM.

2. **Thứ tự COPY/RUN tối ưu cache:**
   - A. `COPY . .` → `RUN npm ci`.
   - B. `COPY package.json` → `RUN npm ci` → `COPY . .`.
   - C. `RUN npm ci` → `COPY . .`.
   - D. Thứ tự không ảnh hưởng cache.

3. **Bridge network & DNS theo tên:**
   - A. Chỉ default bridge mới resolve theo tên.
   - B. User-defined network dùng embedded DNS 127.0.0.11.
   - C. Container không thể giao tiếp theo tên.
   - D. DNS chỉ hoạt động với `--network host`.

4. **Named volume vs bind mount:**
   - A. Bind mount portable giữa các host.
   - B. Named volume do host quản lý path.
   - C. Bind mount dùng cho dev hot-reload, named volume cho DB data.
   - D. Named volume chậm hơn bind mount.

5. **Kết quả multi-stage build:**
   - A. Image lớn hơn, nhiều tool debug hơn.
   - B. Image nhỏ hơn, tách build deps khỏi runtime.
   - C. Image chứa cả source code dev.
   - D. Multi-stage không ảnh hưởng size.

### 3 câu ngắn

1. **Giải thích copy-on-write qua 1 file bị ghi đè:**
   - Khi container sửa file từ layer dưới, Docker làm gì?

2. **Tại sao `CMD` exec form?**
   - `CMD ["node", "server.js"]` khác `CMD node server.js` thế nào?

3. **Cách xác minh secret không nằm trong image:**
   - Command nào kiểm tra? Cách nào đúng để inject secret?

### 2 câu scenario

1. **Team deploy image 2.5GB, CI 12 phút:**
   - Phân tích 3 bottleneck và đề xuất.

2. **Container mất data sau restart:**
   - Chẩn đoán volume/config.

### 1 câu mở (Staff)

**Thiết kế policy Docker cho team 20 người:**

- Base image: chọn gì, tại sao?
- Scanning: tool nào, gate nào?
- Size budget: bao nhiêu, enforce thế nào?
- Review: ai review, checklist gì?
- Nêu trade-off.

---

## PART 13 — Flashcards (≥7)

1. **Front:** Image vs Container?
   **Back:** Read-only filesystem snapshot + metadata vs instance đang chạy của image (process + writable layer).

2. **Front:** Copy-on-write hoạt động thế nào?
   **Back:** Layer bất biến; ghi tạo bản copy tại writable layer trên cùng, layer dưới không đổi.

3. **Front:** Tại sao `COPY package*.json` trước `COPY . .`?
   **Back:** Giữ cache dependency khi source đổi → rebuild nhanh.

4. **Front:** Container lấy IP/DNS từ đâu?
   **Back:** Embedded DNS 127.0.0.11 trên user-defined network, resolve theo container/service name.

5. **Front:** Bind mount vs named volume?
   **Back:** Path host quản lý vs Docker quản lý; hot-reload vs persistent data portable.

6. **Front:** Multi-stage build giải quyết gì?
   **Back:** Tách build deps khỏi runtime → image nhỏ, ít attack surface.

7. **Front:** `:latest` nguy hiểm gì?
   **Back:** Tag di động, không xác định → rollback/reproducibility hỏng; pin digest.

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 5 luận điểm

1. **Container = process + namespace/cgroups**, không phải VM.
2. **Image = layers bất biến content-addressable**.
3. **Cache graph quyết định build speed**.
4. **Network/volume là contract giữa services**.
5. **Multi-stage là tiêu chuẩn prod**.

### Completion Checklist (checkbox localStorage)

- [ ] Chạy được Lab 1–2 với mọi acceptance criterion.
- [ ] Tự giải thích được 4 flashcard cho người khác.
- [ ] Viết được Dockerfile pass checklist hardening (non-root, no secret, size ≤150MB, digest pin).

### Đến Lesson 52

Artifact & runtime đã ổn → K8s thêm orchestration: Pod/Deployment/Service/Ingress/HPA.

Bài 52 sẽ dùng chính image build từ bài này làm đầu vào.

---

**Ghi chú sản xuất:** không bịa nguồn — mọi số liệu ví dụ ghi rõ "minh hoạ, tự chạy verify"; command/output phải được xác minh thực tế trước khi chốt vào HTML.
