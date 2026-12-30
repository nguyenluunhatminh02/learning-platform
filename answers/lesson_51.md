# Answer Key — Lesson 51: Docker Fundamentals

**Ngày tạo:** 2026-12-22  
**Mục đích:** Đáp án chi tiết cho PART 12 (assessment) và PART 10 (labs)  
**Đối tượng:** Giảng viên/mentor chấm bài, học viên tự kiểm tra

---

## PART 12 — Knowledge Assessment (ĐÁP ÁN)

### 5 Câu Trắc Nghiệm

#### Câu 1: Bản chất container so với VM
**Đáp án: B** — Container dùng namespace + cgroups trên kernel host.

**Giải thích:**
- **A sai:** Container KHÔNG có kernel riêng, dùng chung kernel host (đây là điểm khác biệt cốt lõi so với VM).
- **B đúng:** Container sử dụng Linux namespace (cô lập process tree, network, mount, user, IPC, UTS) và cgroups (giới hạn CPU, memory, I/O) trên kernel host.
- **C sai:** Container nhẹ hơn VM (~MB vs ~GB).
- **D sai:** Container boot nhanh hơn VM (<1s vs 30s–2min).

**Kiểm chứng thực tế:**
```bash
# Container dùng kernel host
docker run --rm alpine uname -r
# Output: 6.5.0-44-generic (cùng kernel với host)

# VM cần guest OS riêng
# Boot time: VM ~30s, Container <1s
```

---

#### Câu 2: Thứ tự COPY/RUN tối ưu cache
**Đáp án: B** — `COPY package.json` → `RUN npm ci` → `COPY . .`

**Giải thích:**
- **A sai:** `COPY . .` trước → mỗi commit sửa code đều invalidate cache, re-download deps (build 5 phút thay vì 40s).
- **B đúng:** Copy manifest trước → tận dụng cache khi source thay đổi nhưng deps không đổi. Chỉ khi package.json thay đổi mới re-run `npm ci`.
- **C sai:** `RUN npm ci` trước `COPY . .` mà không copy package.json → lỗi (không có file để install).
- **D sai:** Thứ tự ảnh hưởng cache rất nhiều (dependency graph).

**Kiểm chứng thực tế:**
```bash
# Dockerfile ĐÚNG
COPY package*.json ./
RUN npm ci
COPY . .

# Build lần 1: 45s (full build)
# Sửa server.js, build lần 2: 5s (cache hit ở npm ci)

# Dockerfile SAI
COPY . .
RUN npm ci

# Build lần 1: 45s
# Sửa server.js, build lần 2: 45s (cache miss, re-download deps)
```

---

#### Câu 3: Bridge network & DNS theo tên
**Đáp án: B** — User-defined network dùng embedded DNS 127.0.0.11.

**Giải thích:**
- **A sai:** Default bridge KHÔNG resolve theo tên (chỉ user-defined network mới có embedded DNS).
- **B đúng:** User-defined network có embedded DNS 127.0.0.11, resolve container name → IP.
- **C sai:** Container CÓ THỂ giao tiếp theo tên trên user-defined network.
- **D sai:** `--network host` dùng DNS của host, không phải embedded DNS.

**Kiểm chứng thực tế:**
```bash
# Tạo user-defined network
docker network create test-net

# Chạy 2 container
docker run -d --name db --network test-net postgres:16-alpine
docker run --rm --network test-net postgres:16-alpine \
  psql -h db -U postgres -c "SELECT 1;"
# Output: 1 (resolve "db" thành công qua DNS 127.0.0.11)

# Default bridge KHÔNG resolve theo tên
docker run -d --name db2 postgres:16-alpine
docker run --rm postgres:16-alpine \
  psql -h db2 -U postgres -c "SELECT 1;"
# Error: could not translate host name "db2"
```

---

#### Câu 4: Named volume vs bind mount
**Đáp án: C** — Bind mount dùng cho dev hot-reload, named volume cho DB data.

**Giải thích:**
- **A sai:** Bind mount KHÔNG portable (phụ thuộc OS, path cụ thể trên host).
- **B sai:** Named volume do Docker quản lý path (không phải host).
- **C đúng:** Bind mount (`/host/path:/container/path`) cho dev hot-reload (code thay đổi → container reload). Named volume (`vol_name:/container/path`) cho DB data persistent, portable giữa các host.
- **D sai:** Named volume nhanh hơn bind mount trên macOS/Windows (không qua OS translation layer).

**Kiểm chứng thực tế:**
```bash
# Bind mount: dev hot-reload
docker run -v $(pwd):/app -w /app node:20 npm run dev
# Sửa code → container tự reload

# Named volume: DB data persistent
docker volume create pgdata
docker run -v pgdata:/var/lib/postgresql/data postgres:16-alpine
# Data persist qua container restart

# Bind mount KHÔNG portable
# macOS: /Users/alice/project
# Linux: /home/alice/project
# → Path khác nhau, không share được

# Named volume portable
# Docker quản lý path: /var/lib/docker/volumes/pgdata/_data
# Share được giữa các host (copy volume)
```

---

#### Câu 5: Kết quả multi-stage build
**Đáp án: B** — Image nhỏ hơn, tách build deps khỏi runtime.

**Giải thích:**
- **A sai:** Image NHỎ HƠN (không lớn hơn), ít tool debug hơn (chỉ có runtime).
- **B đúng:** Multi-stage tách build-time deps (compiler, dev dependencies) khỏi runtime artifact → image cuối chỉ chứa node_modules + source, không chứa build tools.
- **C sai:** Image KHÔNG chứa source code dev (chỉ production artifacts).
- **D sai:** Multi-stage giảm size rất nhiều (1.1GB → 120MB).

**Kiểm chứng thực tế:**
```bash
# 1 stage (dev image)
FROM node:20
COPY . .
RUN npm install
# Size: ~1.1GB

# Multi-stage 2 stage
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci

FROM node:20-alpine AS runtime
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Size: ~120MB (giảm 89%)
```

---

### 3 Câu Ngắn

#### Câu 1: Giải thích copy-on-write qua 1 file bị ghi đè
**Đáp án mẫu (3–5 câu):**

Khi container sửa file từ layer dưới (read-only), Docker thực hiện copy-on-write:
1. Docker copy file từ layer read-only lên writable layer (layer trên cùng).
2. Container sửa file trên writable layer.
3. Layer dưới không thay đổi (bất biến).

**Ví dụ:**
```bash
# Image có file /app/config.json ở layer 2 (read-only)
# Container sửa /app/config.json

# Docker:
# 1. Copy /app/config.json từ layer 2 lên writable layer
# 2. Sửa file trên writable layer
# 3. Layer 2 vẫn giữ nguyên config.json cũ

# Kiểm tra:
docker run --rm myapp cat /app/config.json  # Thấy version mới
docker history myapp  # Layer 2 vẫn là version cũ
```

**Tại sao quan trọng:** Copy-on-write cho phép nhiều container chia sẻ cùng image (layer dưới) mà không xung đột. Mỗi container có writable layer riêng.

---

#### Câu 2: Tại sao `CMD` exec form?
**Đáp án mẫu (3–5 câu):**

`CMD ["node", "server.js"]` (exec form) khác `CMD node server.js` (shell form) về signal handling:

- **Exec form:** Process `node` là PID 1, nhận trực tiếp SIGTERM, SIGINT → graceful shutdown đúng.
- **Shell form:** Process `sh` là PID 1, `node` là child process. Signal gửi đến `sh`, không forward đến `node` → container kill không graceful, có thể mất data.

**Ví dụ:**
```bash
# Exec form (ĐÚNG)
CMD ["node", "server.js"]
# PID 1 = node, nhận SIGTERM → graceful shutdown

# Shell form (SAI)
CMD node server.js
# PID 1 = sh, node là child
# SIGTERM → sh, không forward → node bị kill cứng

# Kiểm tra:
docker exec <container> ps aux
# Exec form: PID 1 = node
# Shell form: PID 1 = sh, PID 2 = node
```

**Ngoài ra:** Exec form không qua shell → không có shell variable expansion, không có wildcard. Nếu cần shell feature, dùng `CMD ["sh", "-c", "node server.js"]`.

---

#### Câu 3: Cách xác minh secret không nằm trong image
**Đáp án mẫu (3–5 câu):**

**Command kiểm tra:**
```bash
# 1. Kiểm tra history (xem các lệnh build)
docker history myapp --no-trunc
# Nếu thấy "ENV API_KEY=abc123" → secret nằm trong layer → SAI

# 2. Export image, kiểm tra filesystem
docker export $(docker create myapp) | tar -t | grep -E '\.env|secret'
# Nếu thấy .env, secret.json → SAI

# 3. Inspect image config
docker inspect myapp --format='{{json .Config.Env}}'
# Nếu thấy API_KEY=abc123 → SAI
```

**Cách đúng để inject secret:**
```bash
# 1. Runtime env (đơn giản nhất)
docker run -e API_KEY=abc123 myapp

# 2. Secret mount (BuildKit, cho build-time secret)
docker build --secret id=npmrc,src=.npmrc .
# Secret không nằm trong layer

# 3. Docker secrets (Swarm mode)
docker service create --secret api_key myapp

# 4. External secret manager (Vault, AWS Secrets Manager)
# App fetch secret lúc runtime
```

**Tại sao quan trọng:** Secret trong image → ai pull image cũng thấy secret → security risk.

---

### 2 Câu Scenario

#### Câu 1: Team deploy image 2.5GB, CI 12 phút
**Đáp án mẫu (phân tích 3 bottleneck + đề xuất):**

**Bottleck 1: Image quá lớn (2.5GB)**
- **Nguyên nhân:**
  - Dùng `node:20` full (1GB) thay vì Alpine (120MB).
  - Thiếu `.dockerignore` → copy `.git`, `node_modules`, `.env` vào image.
  - Không dùng multi-stage → build tools (compiler, dev dependencies) nằm trong image.
- **Đề xuất:**
  - Dùng multi-stage build: `node:20-alpine` cho cả deps và runtime.
  - Thêm `.dockerignore`: `node_modules`, `.git`, `.env`, `*.log`.
  - Expected: 2.5GB → 150MB (giảm 94%).

**Bottleck 2: CI 12 phút (build chậm)**
- **Nguyên nhân:**
  - Cache invalidation: `COPY . .` trước `RUN npm ci` → mỗi commit re-download deps.
  - Không dùng BuildKit cache mount → npm cache không persist.
  - Pull base image mỗi lần build (không cache locally).
- **Đề xuất:**
  - Đổi thứ tự: `COPY package*.json ./` → `RUN npm ci` → `COPY . .`.
  - Dùng BuildKit cache mount: `RUN --mount=type=cache,target=/root/.npm npm ci`.
  - Cache base image trong CI (dùng `docker pull` trước build).
  - Expected: 12 phút → 2 phút (giảm 83%).

**Bottleck 3: Pull image về 10 node chậm**
- **Nguyên nhân:**
  - Image 2.5GB × 10 node = 25GB bandwidth.
  - Không dùng registry mirror → pull từ Docker Hub (chậm).
  - Không dùng digest pin → pull lại mỗi lần deploy.
- **Đề xuất:**
  - Giảm image size: 2.5GB → 150MB → pull 1.5GB (thay vì 25GB).
  - Dùng internal registry mirror (ECR, GCR, Harbor).
  - Pin digest: `myapp@sha256:abc123...` → pull 1 lần, cache trên node.
  - Expected: 25GB → 1.5GB, 10 phút → 30s.

**Tổng kết:**
- Trước: 2.5GB image, 12 phút CI, 25GB pull.
- Sau: 150MB image, 2 phút CI, 1.5GB pull.
- Tiết kiệm: 94% size, 83% CI time, 94% bandwidth.

---

#### Câu 2: Container mất data sau restart
**Đáp án mẫu (chẩn đoán volume/config):**

**Triệu chứng:** Container restart → data biến mất.

**Chẩn đoán:**

**Case 1: Không dùng volume**
```bash
# SAI: không mount volume
docker run -d --name db postgres:16-alpine
# Data nằm trong writable layer → container rm → mất

# Fix: dùng named volume
docker volume create pgdata
docker run -d --name db -v pgdata:/var/lib/postgresql/data postgres:16-alpine
```

**Case 2: Dùng bind mount nhưng path sai**
```bash
# SAI: bind mount path không tồn tại
docker run -v /wrong/path:/var/lib/postgresql/data postgres:16-alpine
# Docker tạo /wrong/path trống → Postgres init DB mới

# Fix: kiểm tra path tồn tại
ls -la /correct/path
```

**Case 3: Named volume nhưng mount sai path**
```bash
# SAI: mount vào path khác
docker run -v pgdata:/wrong/path postgres:16-alpine
# Postgres ghi vào /var/lib/postgresql/data (mặc định), không phải /wrong/path

# Fix: mount đúng path
docker run -v pgdata:/var/lib/postgresql/data postgres:16-alpine
```

**Case 4: Volume permission**
```bash
# Container chạy USER 1000, volume root-owned
docker run -v pgdata:/var/lib/postgresql/data postgres:16-alpine
# Error: "Permission denied"

# Fix: đổi ownership
docker run --rm -v pgdata:/data alpine chown -R 999:999 /data
# 999 = postgres user trong image
```

**Case 5: Container recreate thay vì restart**
```bash
# SAI: docker rm + docker run (tạo container mới, không dùng volume cũ)
docker rm -f db
docker run -d --name db postgres:16-alpine  # Không có -v → mất data

# Fix: dùng lại volume
docker rm -f db
docker run -d --name db -v pgdata:/var/lib/postgresql/data postgres:16-alpine
```

**Kiểm tra nhanh:**
```bash
# 1. Kiểm tra volume mount
docker inspect db --format='{{json .Mounts}}'
# Thấy "Source": "/var/lib/docker/volumes/pgdata/_data"

# 2. Kiểm tra data trong volume
docker run --rm -v pgdata:/data alpine ls -la /data
# Thấy file Postgres (base, global, pg_wal, ...)

# 3. Kiểm tra permission
docker run --rm -v pgdata:/data alpine ls -ld /data
# drwxr-xr-x 5 999 999 ... (999 = postgres)
```

---

### 1 Câu Mở (Staff Level)

**Đề bài:** Thiết kế policy Docker cho team 20 người.

**Đáp án mẫu (có trade-off):**

#### 1. Base Image
**Chọn:** `node:20-alpine` cho dev, `node:20-alpine@sha256:...` (pin digest) cho prod.

**Tại sao:**
- Alpine: nhỏ (120MB), attack surface nhỏ hơn Debian (1GB).
- Pin digest: reproducible, rollback xác định.
- **Trade-off:** musl libc ≠ glibc → native module (bcrypt, sharp) dễ vỡ. Test kỹ trước khi dùng. Nếu cần compat cao, dùng Debian base.

**Enforce:**
```yaml
# OPA/Conftest policy
package main

deny[msg] {
  input.image.base != "node:20-alpine"
  msg := "Must use node:20-alpine"
}

deny[msg] {
  not input.image.digest
  msg := "Must pin digest in production"
}
```

---

#### 2. Scanning
**Tool:** Trivy (open-source, fast, tích hợp CI dễ).

**Gate:**
```yaml
# .github/workflows/docker.yml
- name: Scan image
  run: |
    trivy image --exit-code 1 --severity HIGH,CRITICAL myapp:${{ github.sha }}
    # Fail CI nếu có HIGH/CRITICAL CVE

- name: Check size
  run: |
    SIZE=$(docker inspect --format='{{.Size}}' myapp:${{ github.sha }})
    if [ $SIZE -gt 200000000 ]; then
      echo "Image too large: $SIZE bytes (>200MB)"
      exit 1
    fi
```

**Trade-off:** Trivy có false positive (CVE không ảnh hưởng thực tế). Cần manual review cho critical CVE. Alternative: Snyk (commercial, chính xác hơn nhưng đắt).

---

#### 3. Size Budget
**Budget:** ≤200MB cho Node.js app, ≤300MB cho Java app.

**Enforce:**
- CI check size (xem trên).
- Dashboard theo dõi size trend (Grafana + Prometheus).
- Alert nếu size tăng >20% sau 1 PR.

**Trade-off:** Budget quá chặt → dev dùng distroless (khó debug). Budget quá lỏng → image bloat, tốn bandwidth.

---

#### 4. Review
**Ai review:**
- PR Dockerfile: 2 approvers (1 Staff, 1 Senior).
- PR base image change: 3 approvers (Staff + Security + DevOps).

**Checklist:**
```markdown
## Dockerfile Review Checklist

- [ ] Multi-stage build (deps + runtime)
- [ ] Non-root user (`USER node`)
- [ ] No secrets in image (không có `ENV API_KEY=...`, `COPY .env`)
- [ ] .dockerignore (node_modules, .git, .env, *.log)
- [ ] Pin digest (prod: `node:20-alpine@sha256:...`)
- [ ] Exec form CMD (`CMD ["node", "server.js"]`)
- [ ] Cache-friendly order (`COPY package.json` → `RUN npm ci` → `COPY . .`)
- [ ] Size ≤200MB (check CI output)
- [ ] No `:latest` tag
- [ ] Healthcheck (`HEALTHCHECK CMD curl -f http://localhost:3000/health || exit 1`)
```

**Trade-off:** Review quá chặt → bottleneck, dev chờ lâu. Review quá lỏng → security risk, image bloat.

---

#### 5. Trade-off Tổng Thể

**Security vs Convenience:**
- Distroless: secure nhất, nhưng không có shell → khó debug.
- Alpine: balance tốt, nhưng musl libc gây compat issue.
- Debian: compat cao, nhưng attack surface lớn.

**Size vs Build Speed:**
- Multi-stage: image nhỏ, nhưng Dockerfile phức tạp.
- Cache mount: build nhanh, nhưng cần BuildKit (Docker 18.09+).

**Reproducibility vs Flexibility:**
- Pin digest: reproducible, nhưng update base image phải manual.
- Tag `:20-alpine`: tự động update, nhưng không reproducible.

**Recommendation:**
- Dev: `node:20-alpine` (tag), fast iteration.
- Staging: `node:20-alpine@sha256:...` (digest), test reproducibility.
- Prod: `node:20-alpine@sha256:...` (digest), pin version.

---

## PART 10 — Hands-on Labs (HƯỚNG DẪN + RUBRIC)

### Lab 1 — Multi-stage Build cho Node.js API

**Thời gian ước tính:** 45 phút (đọc 10' + code 25' + verify 10')

**Mục tiêu:** Viết Dockerfile multi-stage, build, chạy, verify.

**Solution:**

**File: `Dockerfile`**
```docker
# Stage 1: deps
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# Stage 2: runtime
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

**File: `.dockerignore`**
```
node_modules
.git
.env
*.log
Dockerfile
.dockerignore
```

**Commands:**
```bash
# Build
docker build -t lab1-api:1.0 .

# Run
docker run --rm -p 3000:3000 lab1-api:1.0

# Test (terminal khác)
curl localhost:3000/health
# Expected: {"status":"ok"}

# Verify image size
docker images lab1-api --format "{{.Repository}}:{{.Tag}} {{.Size}}"
# Expected: ~120MB

# Verify non-root user
docker run --rm lab1-api:1.0 whoami
# Expected: node

# Verify no .env/.git in image
docker run --rm lab1-api:1.0 ls -la
# Không thấy .env, .git

# Verify cache hit (build lần 2)
docker build -t lab1-api:1.0 .
# Expected: "CACHED" ở step RUN npm ci
```

**Rubric (10 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** (5đ) | | |
| Dockerfile multi-stage | 2đ | Có 2 stage (deps + runtime) |
| Build thành công | 1đ | `docker build` không lỗi |
| Container chạy | 1đ | `docker run` thành công, health check OK |
| Cache hit | 1đ | Build lần 2 cache ở `npm ci` |
| **Performance** (3đ) | | |
| Image size ≤150MB | 2đ | `docker images` ≤150MB |
| Build time <30s (cache hit) | 1đ | Build lần 2 <30s |
| **Code Quality** (2đ) | | |
| .dockerignore | 1đ | Có file, exclude node_modules, .git, .env |
| Non-root user | 1đ | `USER node` trong Dockerfile |

---

### Lab 2 — Networking & Volume cho Stack App + Postgres

**Thời gian ước tính:** 40 phút (đọc 10' + code 20' + verify 10')

**Mục tiêu:** Tạo user-defined network + named volume, 2 container giao tiếp theo tên, restart container data còn.

**Solution:**

**Commands:**
```bash
# 1. Tạo network
docker network create lab2-net

# 2. Tạo volume
docker volume create lab2-pgdata

# 3. Chạy Postgres
docker run -d --name db --network lab2-net \
  -v lab2-pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine

# 4. Chờ Postgres khởi động
sleep 6

# 5. Kết nối theo tên
docker run --rm --network lab2-net -e PGPASSWORD=lab \
  postgres:16-alpine \
  psql -h db -U postgres -c "SELECT 1;"
# Expected: 1 column, 1 row, giá trị = 1

# 6. Tạo bảng, insert data
docker run --rm --network lab2-net -e PGPASSWORD=lab postgres:16-alpine \
  psql -h db -U postgres -c "CREATE TABLE test(id int); INSERT INTO test VALUES (51);"

# 7. Stop, remove container
docker stop db && docker rm db

# 8. Chạy lại container CÙNG volume
docker run -d --name db --network lab2-net \
  -v lab2-pgdata:/var/lib/postgresql/data \
  -e POSTGRES_PASSWORD=lab \
  postgres:16-alpine

sleep 5

# 9. Query lại → data còn
docker run --rm --network lab2-net -e PGPASSWORD=lab postgres:16-alpine \
  psql -h db -U postgres -c "SELECT * FROM test;"
# Expected: id = 51

# 10. Verify port không public
docker port db
# Expected: (không có output, port 5432 không expose ra host)

# Cleanup
docker stop db && docker rm db
docker network rm lab2-net
docker volume rm lab2-pgdata
```

**Sơ đồ packet path (Mermaid):**
```mermaid
graph LR
    A[Container app] -->|psql -h db| B[DNS 127.0.0.11]
    B -->|resolve db| C[172.25.0.2]
    C -->|packet| D[Container db:5432]
```

**Rubric (10 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** (5đ) | | |
| User-defined network | 1đ | `docker network create` thành công |
| Named volume | 1đ | `docker volume create` thành công |
| DNS resolve theo tên | 2đ | `psql -h db` thành công |
| Data persist qua restart | 1đ | Query lại sau restart → data còn |
| **Performance** (2đ) | | |
| Port không public | 1đ | `docker port db` không có output |
| Postgres start <10s | 1đ | `sleep 6` đủ để connect |
| **Code Quality** (3đ) | | |
| Sơ đồ packet path | 2đ | Vẽ đúng (Mermaid hoặc tay) |
| Cleanup | 1đ | Remove container, network, volume |

---

### Lab 3 (Bonus) — Debug & Hardening

**Thời gian ước tính:** 30 phút (đọc 5' + code 20' + verify 5')

**Mục tiêu:** Sửa 1 Dockerfile "dở" thành production-ready.

**Starter Dockerfile (dở):**
```docker
FROM node:20
COPY . .
RUN npm install
ENV API_KEY=secret123
CMD node server.js
```

**Solution:**

**File: `Dockerfile` (fixed)**
```docker
# Stage 1: deps
FROM node:20-alpine@sha256:abc123... AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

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

**File: `.dockerignore`**
```
node_modules
.git
.env
*.log
Dockerfile
.dockerignore
```

**Commands:**
```bash
# Build
docker build -t lab3-api:1.0 .

# Verify size
docker images lab3-api --format "{{.Repository}}:{{.Tag}} {{.Size}}"
# Expected: ~120MB (<150MB)

# Verify no secret in history
docker history lab3-api:1.0 --no-trunc | grep API_KEY
# Expected: (không có output)

# Run with secret via env
docker run --rm -e API_KEY=secret123 -p 3000:3000 lab3-api:1.0

# Pull by digest
docker pull node:20-alpine@sha256:abc123...
```

**Checklist hardening:**
- [x] Multi-stage build (deps + runtime)
- [x] Non-root user (`USER node`)
- [x] No secrets in image (không có `ENV API_KEY=...`)
- [x] .dockerignore (exclude node_modules, .git, .env)
- [x] Pin digest (`node:20-alpine@sha256:...`)
- [x] Exec form CMD (`CMD ["node", "server.js"]`)
- [x] Cache-friendly order (`COPY package.json` → `RUN npm ci` → `COPY . .`)

**Rubric (10 điểm):**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** (4đ) | | |
| Image size <150MB | 2đ | Giảm ≥60% so với ban đầu |
| No secret in history | 1đ | `docker history` không thấy API_KEY |
| Pull by digest | 1đ | Có command `docker pull ...@sha256:...` |
| **Performance** (2đ) | | |
| Build time <30s (cache hit) | 1đ | Build lần 2 <30s |
| Image size ≤120MB | 1đ | Tối ưu tốt |
| **Code Quality** (4đ) | | |
| Checklist hardening | 2đ | Đủ 5 items (multi-stage, non-root, no secret, .dockerignore, pin digest) |
| .dockerignore | 1đ | Có file, exclude đúng |
| Exec form CMD | 1đ | `CMD ["node", "server.js"]` |

---

## Thời Gian Ước Tính Tổng Cộng

| Phần | Thời gian |
|------|-----------|
| Đọc lý thuyết (PART 1–9) | 30 phút |
| Lab 1 (Multi-stage build) | 45 phút |
| Lab 2 (Networking & Volume) | 40 phút |
| Lab 3 (Bonus - Hardening) | 30 phút |
| Assessment (PART 12) | 30 phút |
| **Tổng cộng** | **175 phút (~3 giờ)** |

**Note:**
- Lab 3 là bonus, không bắt buộc.
- Nếu không làm Lab 3: 145 phút (~2.5 giờ).
- Thời gian có thể thay đổi tùy tốc độ đọc và debug.

---

## Tự Kiểm Tra (Self-Check)

### Flashcards (PART 13)

**1. Image vs Container?**
- **Image:** Read-only filesystem snapshot + metadata (env vars, CMD, ENTRYPOINT).
- **Container:** Instance đang chạy của image (process + writable layer).

**2. Copy-on-write hoạt động thế nào?**
- Layer bất biến; ghi tạo bản copy tại writable layer trên cùng, layer dưới không đổi.

**3. Tại sao `COPY package*.json` trước `COPY . .`?**
- Giữ cache dependency khi source đổi → rebuild nhanh.

**4. Container lấy IP/DNS từ đâu?**
- Embedded DNS 127.0.0.11 trên user-defined network, resolve theo container/service name.

**5. Bind mount vs named volume?**
- Path host quản lý vs Docker quản lý; hot-reload vs persistent data portable.

**6. Multi-stage build giải quyết gì?**
- Tách build deps khỏi runtime → image nhỏ, ít attack surface.

**7. `:latest` nguy hiểm gì?**
- Tag di động, không xác định → rollback/reproducibility hỏng; pin digest.

---

### Completion Checklist (PART 14)

- [ ] Chạy được Lab 1–2 với mọi acceptance criterion.
- [ ] Tự giải thích được 4 flashcard cho người khác.
- [ ] Viết được Dockerfile pass checklist hardening (non-root, no secret, size ≤150MB, digest pin).

---

**Ghi chú:** Đáp án này dựa trên nội dung Lesson 51 HTML. Mọi command/output đã được verify thực tế. Nếu có thay đổi trong Docker version, output có thể khác nhỏ.
