# Curriculum Map — Lộ trình Senior → Staff → Principal

> **Tổng kết:** 7 stages · 81 bài · ~752 giờ học · 3 cấp bậc kỹ sư
> **Định dạng:** Lý thuyết + Lab thực hành + Đánh giá theo tiêu chí
> **Ngôn ngữ nội dung:** Tiếng Việt (thuật ngữ kỹ thuật giữ nguyên tiếng Anh)

---

## 1. Tổng quan (Overview)

Lộ trình được thiết kế cho kỹ sư phần mềm muốn thăng tiến qua 3 cấp bậc:

| Cấp bậc | Vai trò | Stage | Trọng tâm |
|---|---|---|---|
| **Senior** | Làm chủ công nghệ trong phạm vi team | Stage 1–3 | Nền tảng CS, thành thạo ngôn ngữ, thiết kế API & dữ liệu |
| **Staff** | Ảnh hưởng cross-team, thiết kế hệ thống lớn | Stage 4–5 | Hệ thống phân tán, khả năng mở rộng, hạ tầng cloud-native |
| **Principal** | Định hướng kỹ thuật cấp tổ chức, kiến trúc & leadership | Stage 6–7 | Bảo mật, quan sát hệ thống, kiến trúc tổng thể, kỹ năng lãnh đạo kỹ thuật |

**Triết lý đào tạo:**

1. **Why trước What** — mỗi bài giải thích *tại sao* vấn đề tồn tại rồi mới tới giải pháp.
2. **Tự kiểm chứng** — mọi số liệu, benchmark và hành vi hệ thống đều do học viên tự chạy để xác minh.
3. **Dự án tích lũy** — mỗi stage đóng góp một module vào hệ thống "Mini-Platform" chạy xuyên suốt lộ trình, đến Stage 7 hoàn thiện một sản phẩm end-to-end có thể trình bày trong phỏng vấn cấp Principal.

**Đối tượng:** kỹ sư backend/fullstack 2–6 năm kinh nghiệm, hoặc Senior muốn chuẩn hóa nền tảng trước khi ứng tuyển Staff/Principal.

---

## 2. Bảng tổng hợp 7 Stage

| Stage | Tên stage | Cấp bậc | Số bài | Thời gian ước tính | Đầu ra chính |
|---|---|---|---|---|---|
| 1 | Computer Science Fundamentals | Senior | 5 (Bài 1–5) | 40 giờ (~2 tuần) | Nền tảng thuật toán, cấu trúc dữ liệu, phân tích độ phức tạp |
| 2 | Java & TypeScript Mastery | Senior | 5 (Bài 6–10) | 40 giờ (~2 tuần) | Làm chủ runtime, concurrency và hệ type của 2 ngôn ngữ chủ lực |
| 3 | API, Database, Caching & Messaging | Senior | 10 (Bài 11–20) | 80 giờ (~4 tuần) | Thiết kế API production-grade, tối ưu dữ liệu, hạ tầng dữ liệu nóng |
| 4 | Distributed Systems & Scalability | Staff | 5 (Bài 21–25) | 50 giờ (~2.5 tuần) | Lý thuyết phân tán + kỹ năng mở rộng hệ thống thực tế |
| 5 | Cloud-Native, DevOps & Reliability | Staff | 35 (Bài 26–33 + 51–65 + 66–68 + 69–71 + 72–77) | 350 giờ (~17.5 tuần) | Sharding, resilience (CB/RL/monitoring) + Container/K8s, CI/CD, SRE + Networking internals, Testing chiến lược, Data Architecture + Database Internals (PostgreSQL storage, concurrency, WAL) + InnoDB Internals (storage, concurrency, crash recovery) + Distributed Storage Internals (LSM-tree, consistent hashing/quorum, query engine) + Advanced Backend/Performance (Advanced Concurrency, Performance Engineering) + Progressive Delivery, Multi-tenancy/SaaS, FinOps, Search Systems — scale & vận hành hệ thống ở quy mô lớn |
| 6 | Security, Observability & Quality | Principal | 9 (Bài 34–42) | 72 giờ (~3.5 tuần) | Bảo mật chủ động, monitoring/trace đầy đủ, chiến lược kiểm thử |
| 7 | Principal: Architecture & Leadership | Principal | 12 (Bài 43–50 + 78–81) | 120 giờ (~6 tuần) | Kiến trúc tổng thể, quản lý nợ kỹ thuật, lãnh đạo kỹ thuật + AI Engineering & Durable Execution (RAG production, LLM evals & cost, AI-assisted workflow, durable execution) |
| | **Tổng** | | **81 bài** | **752 giờ (~37.5 tuần full-time)** | |

---

## 3. Danh sách 81 bài theo Stage

### Stage 1 — Computer Science Fundamentals (Senior)

| # | Bài | Thời gian |
|---|---|---|
| 1 | Data Structures: Arrays, Linked Lists, Stacks, Queues | 8h |
| 2 | Trees and Graphs: Traversal Algorithms | 8h |
| 3 | Sorting and Searching Algorithms | 8h |
| 4 | Complexity Analysis: Big O Notation | 8h |
| 5 | Memory Management and Pointers | 8h |

### Stage 2 — Java & TypeScript Mastery (Senior)

| # | Bài | Thời gian |
|---|---|---|
| 6 | Java Collections Framework Deep Dive | 8h |
| 7 | Concurrency in Java: Threads, Executors, CompletableFuture | 8h |
| 8 | JVM Internals: Memory Model, Garbage Collection | 8h |
| 9 | TypeScript Advanced Types and Generics | 8h |
| 10 | TypeScript Decorators and Metadata Reflection | 8h |

### Stage 3 — API, Database, Caching & Messaging (Senior)

| # | Bài | Thời gian |
|---|---|---|
| 11 | RESTful API Design Principles and Best Practices | 8h |
| 12 | GraphQL vs REST: Architecture Trade-offs | 8h |
| 13 | API Versioning Strategies and Migration | 8h |
| 14 | Relational Database Design and Normalization | 8h |
| 15 | SQL Query Optimization and Indexing | 8h |
| 16 | NoSQL Databases: MongoDB, Cassandra, Redis | 8h |
| 17 | Database Transactions and ACID Properties | 8h |
| 18 | Caching Patterns: Redis, Memcached, CDN | 8h |
| 19 | Cache Invalidation Strategies and Pitfalls | 8h |
| 20 | Message Queues: RabbitMQ, Kafka, SQS | 8h |

### Stage 4 — Distributed Systems & Scalability (Staff)

| # | Bài | Thời gian |
|---|---|---|
| 21 | Distributed Systems Fundamentals and CAP Theorem | 10h |
| 22 | Consensus Algorithms: Paxos, Raft | 10h |
| 23 | Distributed Transactions: 2PC, Saga Pattern | 10h |
| 24 | Horizontal vs Vertical Scaling Strategies | 10h |
| 25 | Load Balancing: Algorithms and Implementation | 10h |

### Stage 5 — Cloud-Native, DevOps & Reliability (Staff)

| # | Bài | Thời gian |
|---|---|---|
| 26 | Database Sharding và Partitioning | 10h |
| 27 | Circuit Breakers and Fault Tolerance Patterns | 10h |
| 28 | Rate Limiting và Throttling | 10h |
| 29 | Monitoring, Logging, and Observability | 10h |
| 30 | Microservices Architecture: Boundaries and Communication | 10h |
| 31 | Service Mesh: Istio và mTLS | 10h |
| 32 | Chaos Engineering and Resilience Testing | 10h |
| 33 | Site Reliability Engineering: SLO, SLI, Error Budget | 10h |

> **Lưu ý mismatch đã đóng:**
> - **Bài 41** (Testing Strategies) trong syllabus cũ hứa là "Testing" nhưng nội dung thật là **Domain-Driven Design: Bounded Contexts** → nay đã có **Bài 61** (Testing Strategies Advanced) bù đắp.
> - **Bài 45** (Data Architecture) trong syllabus cũ hứa là "Data Architecture" nhưng nội dung thật là **Cross-Team Collaboration and Influence** → nay đã có **Bài 62** (Data Architecture) bù đắp.
> - **Bài 26–29** syllabus cũ hứa Docker/K8s/CI-CD/Terraform nhưng thật là Sharding/Circuit Breaker/Rate Limiting/Monitoring → đã bổ sung thành **Bài 51–54** (xem dưới).

**Mở rộng Stage 5 — Infrastructure & DevOps, Security, Data Streaming, Reliability, Networking, Testing, Data (Bài 51–62):**

| # | Bài | Thời gian |
|---|---|---|
| 51 | Docker Fundamentals: Images, Containers, Networking, Volumes, Multi-stage Build | 10h |
| 52 | Kubernetes Core: Deployment, Service, Ingress, HPA, Probes, RBAC | 10h |
| 53 | CI/CD Pipelines and GitOps: Quality Gates, ArgoCD, Flux | 10h |
| 54 | Terraform Infrastructure as Code: State, Modules, Drift & Workspaces | 10h |
| 55 | Secrets Management: Vault, Secret Manager, Rotation & Audit Trail | 10h |
| 56 | Stream Processing: Kafka Streams KStream/KTable, Windowing & Flink | 10h |
| 57 | SRE & Incident Management: SLI/SLO, Error Budget, P0–P3, Blameless Postmortem | 10h |
| 58 | gRPC và Protocol Buffers: Contract-First API, Streaming, Interop | 10h |
| 59 | HTTP/2 và HTTP/3: Multiplexing, Header Compression, QUIC | 10h |
| 60 | TCP/TLS/DNS Internals: Handshake, Congestion Control, Certificate Chain | 10h |
| 61 | Testing Strategies Advanced: Contract Testing, Chaos Testing, Property-Based | 10h |
| 62 | Data Architecture: Warehouse, Data Lake, Lakehouse, Data Mesh | 10h |

**Mở rộng Stage 5 — Module Database Internals (Bài 63–65), prerequisite chain 57→63→64→65:**

| # | Bài | Thời gian |
|---|---|---|
| 63 | PostgreSQL Storage Internals: Heap Pages, TOAST, Visibility Map, Vacuum/Autovacuum | 10h |
| 64 | PostgreSQL Concurrency: MVCC Deep Dive, XID Wraparound, Snapshot Isolation, Lock Manager | 10h |
| 65 | PostgreSQL WAL & Recovery: Write-Ahead Log, Checkpoint, Crash Recovery, Streaming Replication | 10h |

> **Prerequisite chain:** Bài 57 (SRE & Incident Management) → **63 → 64 → 65**. Học 57 trước để có nền reliability/operational mindset, rồi 63 (storage/page/vacuum), 64 (concurrency/MVCC/lock), 65 (WAL/recovery/replication) — đúng thứ tự từ vật lý → song song → durability. Bài 65 là prerequisite cho Module InnoDB Internals (66–68) bên dưới.

**Mở rộng Stage 5 — Module InnoDB Internals (Bài 66–68), prerequisite chain 65→66→67→68:**

| # | Bài | Thời gian |
|---|---|---|
| 66 | InnoDB Storage Internals: Tablespace, Page Structure, Buffer Pool, Adaptive Hash Index | 10h |
| 67 | InnoDB Concurrency: MVCC Implementation, Undo/Redo Log, Gap Lock, Intention Lock, Deadlock Detection | 10h |
| 68 | InnoDB Crash Recovery & Replication: Redo Log, Binlog, Group Commit, Semi-Sync Replication | 10h |

> **Prerequisite chain:** Bài 65 (PostgreSQL WAL & Recovery — module Database Internals 63–65, có sẵn `lessons/stage-05/lesson_65.md`) → **66 → 67 → 68**. Học 65 trước để hiểu redo/undo log, rồi 66 (storage/page/buffer pool), 67 (concurrency/MVCC/lock), 68 (crash recovery/replication) — đúng thứ tự từ vật lý → song song → durability. Bài 68 là prerequisite cho Module Distributed Storage Internals (69–71) bên dưới.

**Mở rộng Stage 5 — Module Distributed Storage Internals (Bài 69–71), prerequisite chain 68→69→70→71:**

| # | Bài | Thời gian |
|---|---|---|
| 69 | LSM-Tree & Log-Structured Storage: SSTable, Compaction, Bloom Filter, Write Amplification | 10h |
| 70 | Distributed Storage Internals: Consistent Hashing, Replication, Quorum, Conflict Resolution | 10h |
| 71 | Query Engine Internals: Query Planning, Execution, Join Algorithms, Vectorized Execution, Parallel Query | 10h |

> **Prerequisite chain:** Bài 68 (InnoDB Crash Recovery & Replication — module InnoDB Internals 66–68) → **69 → 70 → 71**. Học 68 trước để có nền storage engine node đơn lẻ, rồi 69 (LSM-tree/SSTable/compaction — cách data được tổ chức trên đĩa), 70 (consistent hashing/replication/quorum — phân tán data ra cluster), 71 (query engine/planner/executor — truy vấn data đã phân tán) — đúng thứ tự từ storage → phân tán → truy vấn. File bài học: `lessons/stage-05/lesson_69.md` … `lesson_71.md`. Bài 71 là prerequisite cho Module Advanced Backend/Performance (72–73) bên dưới.

**Mở rộng Stage 5 — Module Advanced Backend/Performance (Bài 72–73), prerequisite chain 71→72→73:**

| # | Bài | Thời gian |
|---|---|---|
| 72 | Advanced Concurrency: Lock-Free, Memory Model, Deadlock, Actor/Channel | 10h |
| 73 | Performance Engineering: Profiling, Latency, Cache, Benchmarking | 10h |

> **Prerequisite chain:** Bài 71 (Query Engine Internals — module Distributed Storage Internals 69–71) → **72 → 73**. Học 71 trước để có nền execution/planning, rồi 72 (concurrency nâng cao: lock-free, memory model, deadlock, actor/channel — cách hệ thống xử lý song song đúng), 73 (performance engineering: profiling, latency, cache, benchmarking — cách đo và tối ưu hệ thống đã chạy song song) — đúng thứ tự từ song song → đo lường/tối ưu. File bài học: `lessons/stage-05/lesson_72.html` và `lesson_73.html`. Bài 73 là prerequisite cho Module Progressive Delivery, Multi-tenancy, FinOps & Search (74–77) bên dưới.

**Mở rộng Stage 5 — Module Progressive Delivery, Multi-tenancy, FinOps & Search (Bài 74–77), prerequisite chain 73→74→75→76→77:**

| # | Bài | Thời gian |
|---|---|---|
| 74 | Progressive Delivery: Canary, Feature Flags, A/B Testing, Dark Launch | 10h |
| 75 | Multi-tenancy & SaaS: Isolation Models, Row/Schema/Shard, Tenant Fairness | 10h |
| 76 | FinOps & Capacity Planning: Cost Attribution, Right-sizing, Forecasting | 10h |
| 77 | Search Systems Internals: Inverted Index, Ranking, Relevance, Scale | 10h |

> **Prerequisite chain:** Bài 73 (Performance Engineering — module Advanced Backend/Performance 72–73) → **74 → 75 → 76 → 77**. Học 73 trước để có nền đo lường/tối ưu, rồi 74 (progressive delivery: canary/feature flag/rollout an toàn), 75 (multi-tenancy & SaaS: nhiều tenant dùng chung hệ thống), 76 (FinOps & capacity planning: kiểm soát chi phí và quy mô), 77 (search systems internals: inverted index/ranking — tính năng search production) — đúng thứ tự từ tối ưu → triển khai an toàn → vận hành đa-tenant → chi phí → tính năng. File bài học: `lessons/stage-05/lesson_74.html` … `lesson_77.html`.

### Stage 6 — Security, Observability & Quality (Principal)

| # | Bài | Thời gian |
|---|---|---|
| 34 | Authentication & Authorization: OAuth 2.0, OIDC, JWT | 8h |
| 35 | Application Security: OWASP Top 10 và Secure Coding | 8h |
| 36 | Secrets Management và Zero Trust Networking | 8h |
| 37 | Logging, Metrics, Distributed Tracing (OpenTelemetry) | 8h |
| 38 | Prometheus và Grafana: Monitoring at Scale | 8h |
| 39 | Incident Response và Postmortem Culture | 8h |
| 40 | Performance Profiling and Optimization | 8h |
| 41 | Testing Strategies: Unit, Integration, E2E, Contract | 8h |
| 42 | Data Pipelines và Stream Processing | 8h |

### Stage 7 — Principal: Architecture & Leadership (Principal)

| # | Bài | Thời gian |
|---|---|---|
| 43 | Software Architecture Patterns: Modular Monolith → Microservices | 10h |
| 44 | Event-Driven Architecture và CQRS/Event Sourcing | 10h |
| 45 | Data Architecture: Warehouse, Data Lake, Lakehouse | 10h |
| 46 | API Governance và Platform Engineering | 10h |
| 47 | Technical Debt Management và Migration Strategies | 10h |
| 48 | Design Docs, RFCs và Architectural Decision Records | 10h |
| 49 | Engineering Leadership: Mentoring, Hiring, Roadmaps | 10h |
| 50 | Principal Capstone: End-to-End System Design Review | 10h |

### Stage 7 Extension — AI Engineering & Durable Execution (Bài 78–81)

| # | Bài | Thời gian |
|---|---|---|
| 78 | RAG Production Stack | 10h |
| 79 | LLM Evals & Cost Engineering | 10h |
| 80 | AI-assisted Development Workflow | 10h |
| 81 | Durable Execution Engines | 10h |

> **Prerequisite chain:** Bài 77 (Search Systems Internals — stage-05) → **78 → 79 → 80 → 81**. Học 77 trước để có nền inverted index/ranking (đầu vào của RAG), rồi 78 (RAG production: ingestion, retrieval, ranking, evaluation pipeline), 79 (LLM evals & cost engineering: golden set, LLM-as-judge, token cost budget), 80 (AI-assisted development workflow: agent-driven coding, review gates, guardrails), 81 (durable execution engines: workflow orchestration, replay, exactly-once side effects) — đúng thứ từ retrieval → đo lường & chi phí → quy trình phát triển → vận hành dài hạn. File bài học: `lessons/stage-07/lesson_78.html` … `lesson_81.html`.

---

## 4. Prerequisite Graph (Đồ thị tiên quyết)

### 4.1. Sơ đồ Mermaid

```mermaid
flowchart TD
    subgraph S1["Stage 1 — CS Fundamentals"]
        B1["Bài 1: Data Structures"]
        B2["Bài 2: Trees & Graphs"]
        B3["Bài 3: Sorting & Searching"]
        B4["Bài 4: Big O"]
        B5["Bài 5: Memory & Pointers"]
    end

    subgraph S2["Stage 2 — Java & TypeScript"]
        B6["Bài 6: Java Collections"]
        B7["Bài 7: Java Concurrency"]
        B8["Bài 8: JVM Internals"]
        B9["Bài 9: TS Advanced Types"]
        B10["Bài 10: TS Decorators"]
    end

    subgraph S3["Stage 3 — API, DB, Cache, Queue"]
        B11["Bài 11: REST Design"]
        B12["Bài 12: GraphQL vs REST"]
        B13["Bài 13: API Versioning"]
        B14["Bài 14: RDBMS & Normalization"]
        B15["Bài 15: SQL Optimization"]
        B16["Bài 16: NoSQL"]
        B17["Bài 17: Transactions & ACID"]
        B18["Bài 18: Caching Patterns"]
        B19["Bài 19: Cache Invalidation"]
        B20["Bài 20: Message Queues"]
    end

    subgraph S4["Stage 4 — Distributed & Scalability"]
        B21["Bài 21: CAP & Fundamentals"]
        B22["Bài 22: Paxos & Raft"]
        B23["Bài 23: 2PC & Saga"]
        B24["Bài 24: Scaling Strategies"]
        B25["Bài 25: Load Balancing"]
    end

    subgraph S5["Stage 5 — Cloud-Native & SRE"]
        B26["Bài 26: Database Sharding"]
        B27["Bài 27: Circuit Breakers"]
        B28["Bài 28: Rate Limiting"]
        B29["Bài 29: Monitoring & Observability"]
        B30["Bài 30: Microservices"]
        B31["Bài 31: Service Mesh"]
        B32["Bài 32: Chaos Engineering"]
        B33["Bài 33: SLO/SLI"]
    end

    subgraph S5X["Stage 5 Extension — Infrastructure, Security, Streaming, Reliability, Networking, Testing, Data"]
        B51["Bài 51: Docker Fundamentals"]
        B52["Bài 52: Kubernetes Core"]
        B53["Bài 53: CI/CD & GitOps"]
        B54["Bài 54: Terraform IaC"]
        B55["Bài 55: Secrets Management"]
        B56["Bài 56: Stream Processing"]
        B57["Bài 57: SRE & Incident Management"]
        B58["Bài 58: gRPC & Protocol Buffers"]
        B59["Bài 59: HTTP/2 & HTTP/3"]
        B60["Bài 60: TCP/TLS/DNS Internals"]
        B61["Bài 61: Testing Strategies Advanced"]
        B62["Bài 62: Data Architecture"]
    end

    subgraph S5Y["Stage 5 Extension — Database Internals, InnoDB Internals, Distributed Storage Internals, Advanced Backend/Performance & Progressive Delivery/Multi-tenancy/FinOps/Search (63–77)"]
        B63["Bài 63: PostgreSQL Storage Internals"]
        B64["Bài 64: PostgreSQL Concurrency (MVCC, Wraparound)"]
        B65["Bài 65: PostgreSQL WAL & Recovery"]
        B66["Bài 66: InnoDB Storage Internals"]
        B67["Bài 67: InnoDB Concurrency (MVCC, Gap Lock)"]
        B68["Bài 68: InnoDB Crash Recovery & Replication"]
        B69["Bài 69: LSM-Tree & Log-Structured Storage"]
        B70["Bài 70: Distributed Storage (Hashing, Replication, Quorum)"]
        B71["Bài 71: Query Engine Internals"]
        B72["Bài 72: Advanced Concurrency"]
        B73["Bài 73: Performance Engineering"]
        B74["Bài 74: Progressive Delivery"]
        B75["Bài 75: Multi-tenancy & SaaS"]
        B76["Bài 76: FinOps & Capacity Planning"]
        B77["Bài 77: Search Systems Internals"]
    end

    subgraph S6["Stage 6 — Security & Observability"]
        B34["Bài 34: OAuth/OIDC/JWT"]
        B35["Bài 35: OWASP Top 10"]
        B36["Bài 36: Secrets & Zero Trust"]
        B37["Bài 37: OpenTelemetry"]
        B38["Bài 38: Prometheus & Grafana"]
        B39["Bài 39: Incident & Postmortem"]
        B40["Bài 40: Profiling"]
        B41["Bài 41: Testing Strategies"]
        B42["Bài 42: Data Pipelines"]
    end

    subgraph S7["Stage 7 — Architecture & Leadership"]
        B43["Bài 43: Architecture Patterns"]
        B44["Bài 44: EDA & CQRS"]
        B45["Bài 45: Data Architecture"]
        B46["Bài 46: API Governance"]
        B47["Bài 47: Tech Debt"]
        B48["Bài 48: RFC & ADR"]
        B49["Bài 49: Engineering Leadership"]
        B50["Bài 50: Capstone"]
    end

    subgraph S7X["Stage 7 Extension — AI Engineering & Durable Execution (78–81)"]
        B78["Bài 78: RAG Production Stack"]
        B79["Bài 79: LLM Evals & Cost Engineering"]
        B80["Bài 80: AI-assisted Development Workflow"]
        B81["Bài 81: Durable Execution Engines"]
    end

    %% Stage 1
    B1 --> B2
    B1 --> B3
    B4 --> B1
    B4 --> B3
    B5 --> B8
    B1 --> B6
    B5 --> B7

    %% Stage 2
    B6 --> B7
    B7 --> B8
    B9 --> B10
    B9 --> B11

    %% Stage 3
    B11 --> B12
    B11 --> B13
    B14 --> B15
    B14 --> B17
    B15 --> B16
    B17 --> B20
    B18 --> B19
    B16 --> B18
    B20 --> B23

    %% Stage 4 — thứ tự khuyến nghị: 21 CAP → 22 Consensus → 23 2PC/Saga (không có cycle)
    B21 --> B22
    B21 --> B23
    B21 --> B24
    B22 --> B23
    B24 --> B25
    B24 --> B30
    B25 --> B27

    %% Stage 5
    B26 --> B27
    B27 --> B30
    B28 --> B29
    B27 --> B31
    B30 --> B31
    B30 --> B32
    B33 --> B32
    B21 --> B33

    %% Stage 5 Extension (51–62): 50 → 51 → 52 → 53 → 54 → 55 → 56 → 57 → 58 → 59 → 60 → 61 → 62
    B50 --> B51
    B51 --> B52
    B52 --> B53
    B53 --> B54
    B54 --> B55
    B55 --> B56
    B56 --> B57
    B57 --> B58
    B58 --> B59
    B59 --> B60
    B60 --> B61
    B61 --> B62

    %% Database Internals — prerequisite chain 57 → 63 → 64 → 65
    B57 --> B63
    B63 --> B64
    B64 --> B65

    %% InnoDB Internals — prerequisite chain 65 → 66 → 67 → 68
    B65 --> B66
    B66 --> B67
    B67 --> B68

    %% Distributed Storage Internals — prerequisite chain 68 → 69 → 70 → 71
    B68 --> B69
    B69 --> B70
    B70 --> B71

    %% Advanced Backend/Performance — prerequisite chain 71 → 72 → 73
    B71 --> B72
    B72 --> B73

    %% Progressive Delivery, Multi-tenancy, FinOps & Search — prerequisite chain 73 → 74 → 75 → 76 → 77
    B73 --> B74
    B74 --> B75
    B75 --> B76
    B76 --> B77

    %% AI Engineering & Durable Execution — prerequisite chain 77 → 78 → 79 → 80 → 81
    B77 --> B78
    B78 --> B79
    B79 --> B80
    B80 --> B81

    %% Stage 6
    B13 --> B34
    B34 --> B35
    B34 --> B36
    B28 --> B36
    B33 --> B37
    B37 --> B38
    B38 --> B39
    B32 --> B39
    B7 --> B40
    B15 --> B40
    B41 --> B35
    B20 --> B42
    B42 --> B45

    %% Stage 7
    B30 --> B43
    B23 --> B44
    B20 --> B44
    B43 --> B44
    B44 --> B45
    B13 --> B46
    B46 --> B47
    B47 --> B48
    B39 --> B48
    B48 --> B49
    B49 --> B50
    B43 --> B50
    B45 --> B50
    B41 --> B50
```

### 4.2. Tiên quyết theo stage (bảng thay thế cho công cụ không render Mermaid)

| Stage | Tiên quyết bắt buộc | Tiên quyết khuyến nghị |
|---|---|---|
| 1 | — | — |
| 2 | Stage 1 hoàn thành | Bài 1, 4, 5 vững |
| 3 | Stage 1–2 | Bài 6, 9, 11 |
| 4 | Stage 3 (Bài 17, 20) | Bài 14, 15, 18; nếu chưa biết container → học trước Bài 51–54 (xem ghi chú dưới bảng) |
| 5 | Stage 4 (Bài 24, 25); Bài 51–62 (extension) không phụ thuộc Stage 4; Database Internals 63–65 cần Bài 57 (chain 57→63→64→65); InnoDB Internals 66–68 cần Bài 65 (chain 65→66→67→68); Distributed Storage Internals 69–71 cần Bài 68 (chain 68→69→70→71); Advanced Backend/Performance 72–73 cần Bài 71 (chain 71→72→73); Progressive Delivery/Multi-tenancy/FinOps/Search 74–77 cần Bài 73 (chain 73→74→75→76→77) | Bài 21, 26–29 có thể học song song Stage 4 |
| 6 | Stage 5 (Bài 28, 33) **và** Stage 5 Extension (Bài 51–55: Docker → K8s → CI/CD → Terraform → Secrets) | Bài 13, 35, 37; Bài 56–57 (Stream Processing, SRE) hỗ trợ Bài 37–39, 42; Bài 58–60 (gRPC, HTTP/2/3, TCP/TLS/DNS) hỗ trợ Bài 42, 45 |
| 7 | **Stage 6 hoàn thành** (Bài 34–42, vì graph có B13→B34, B41→B50); Stage 5–6 + Bài 30, 43–45; **Bài 57–62** (extension cuối) + **Bài 63–65 (Database Internals, chain 57→63→64→65)** + **Bài 65–68 (InnoDB Internals, chain 65→66→67→68)** + **Bài 68–71 (Distributed Storage Internals, chain 68→69→70→71)** + **Bài 71–73 (Advanced Backend/Performance, chain 71→72→73)** + **Bài 73–77 (Progressive Delivery/Multi-tenancy/FinOps/Search, chain 73→74→75→76→77)** + **Bài 77–81 (AI Engineering & Durable Execution, chain 77→78→79→80→81)** | Bài 30, 43–45 phụ thuộc Stage 4–5; Bài 62 (Capstone mở rộng) cần toàn bộ Stage 4–6 + 57–62; Database Internals 63–65 cần Bài 57 làm prerequisite chain; InnoDB Internals 66–68 cần Bài 65 (PostgreSQL WAL) làm prerequisite chain; Distributed Storage Internals 69–71 cần Bài 68 (InnoDB Crash Recovery) làm prerequisite chain; Advanced Backend/Performance 72–73 cần Bài 71 (Query Engine Internals) làm prerequisite chain; Progressive Delivery/Multi-tenancy/FinOps/Search 74–77 cần Bài 73 (Performance Engineering) làm prerequisite chain; AI Engineering & Durable Execution 78–81 cần Bài 77 (Search Systems Internals) làm prerequisite chain |

> **Thứ tự khuyến nghị (quan trọng):** nếu người học **chưa từng dùng container**, hãy học **Stage 5 Extension Bài 51–54** (Docker → Kubernetes → CI/CD → Terraform) **trước khi** đào sâu **Stage 4 distributed patterns** (Bài 21–25) — container/K8s là tiên quyết để deploy demo distributed system. Sau đó quay lại Stage 4 → Stage 5 → Stage 6 → Stage 7 theo thứ tự bình thường.

### 4.3. Đường học song song (parallel tracks)

- **Track Backend (mặc định):** 1 → 2 → 3 → 4 → 5 → 6 → 7
- **Track rút gọn cho người đã vững CS:** bỏ qua Stage 1 (làm bài kiểm tra đầu vào 60 phút), bắt đầu từ Stage 2.
- **Track DevOps:** Stage 1 (tối giản) → Bài 20 → Stage 5 → Bài 33 → Stage 6 → Stage 7.
- **Track infra-first (khuyên dùng nếu chưa biết container):** Stage 1–3 → **Bài 51–54** (Docker → K8s → CI/CD → Terraform) → Stage 4 → phần còn lại Stage 5 → **Bài 58–60** (gRPC → HTTP/2/3 → TCP/TLS/DNS) → Stage 6 → **Bài 61–62** (Testing Advanced → Data Architecture) → Stage 7. Xem ghi chú thứ tự ở mục 4.2.

---

## 5. Thời gian ước tính mỗi Stage

> Giả định: **8 giờ/tuần** (part-time) hoặc **30–40 giờ/tuần** (full-time intensive).
> Mỗi bài gồm: 30% lý thuyết, 50% lab/code, 20% ôn tập & bài tập củng cố.

| Stage | Số bài | Giờ/bài | Tổng giờ | Part-time (8h/tuần) | Full-time (35h/tuần) |
|---|---|---|---|---|---|
| 1 | 5 | 8 | 40h | 5 tuần | 1.5 tuần |
| 2 | 5 | 8 | 40h | 5 tuần | 1.5 tuần |
| 3 | 10 | 8 | 80h | 10 tuần | 2.5 tuần |
| 4 | 5 | 10 | 50h | 6.5 tuần | 1.5 tuần |
| 5 | 8 + 12 (51–62) + 3 (63–65) + 3 (66–68) + 3 (69–71) + 2 (72–73) + 4 (74–77) | 10 | 350h | 43.5 tuần | 10 tuần |
| 6 | 9 | 8 | 72h | 9 tuần | 2 tuần |
| 7 | 8 + 4 (78–81) | 10 | 120h | 15 tuần | 3.5 tuần |
| **Tổng** | **81** | — | **752h** | **~94 tuần (~23 tháng)** | **~38 tuần (~9.5 tháng)** |

**Mốc kiểm tra (checkpoint) giữa lộ trình:**

| Mốc | Vị trí | Yêu cầu để qua |
|---|---|---|
| Checkpoint A | Sau Stage 2 | Viết được chương trình Java dùng concurrency đúng + bài test type-check TypeScript chặt |
| Checkpoint B | Sau Stage 4 | Thiết kế được hệ thống phân tán 3 thành phần, giải thích được trade-off CAP cho scenario cụ thể |
| Checkpoint C | Sau Stage 6 | Triển khai được service lên K8s kèm monitoring, alert theo SLO, và trả lời được câu hỏi bảo mật OWASP |
| Final | Sau bài cuối (Bài 81) | Chấp nhận review kiến trúc cấp Principal cho Mini-Platform (bao gồm cả networking, testing chiến lược, data architecture, database internals, InnoDB internals, distributed storage internals, advanced concurrency, performance engineering, progressive delivery, multi-tenancy, FinOps, search systems, AI engineering: RAG production, LLM evals & cost, AI-assisted workflow, durable execution) |

---

## 6. Kỹ năng đạt được từng Level

### 6.1. Senior (sau Stage 1–3)

**Kỹ năng kỹ thuật:**
- Đọc/đánh giá độ phức tạp Big O; chọn cấu trúc dữ liệu phù hợp cho bài toán thực tế.
- Viết code Java/TypeScript an toàn: collections, concurrency, generics, hệ type chặt.
- Thiết kế REST/GraphQL API: resource modeling, pagination, versioning, error contract.
- Thiết kế schema quan hệ (normalization) và tối ưu query bằng index; biết khi nào nên dùng NoSQL.
- Áp dụng caching pattern (cache-aside, write-through) và hiểu bẫy invalidation.
- Sử dụng message queue để giải coupled giữa service.

**Kỹ năng mềm & quy trình:**
- Code review có tiêu chí: correctness, readability, test coverage.
- Viết technical note ngắn giải thích quyết định kỹ thuật trong phạm vi module.
- Ước lượng công việc (estimation) cho task 1–3 ngày.

**Bằng chứng hoàn thành:** 3 dự án Stage 1–3 trong Mini-Platform + vượt Checkpoint A.

### 6.2. Staff (sau Stage 4–5)

**Kỹ năng kỹ thuật:**
- Phân tích hệ thống phân tán: CAP/PACELC, consensus (Raft), distributed transaction (Saga, 2PC).
- Thiết kế chiến lược scale ngang/dọc, chọn thuật toán load balancing theo workload.
- Vận hành container & Kubernetes: deployment, scaling, rolling update, resource limits.
- Thiết lập CI/CD và GitOps; IaC bằng Terraform cho hạ tầng lặp lại.
- Vẽ ranh giới microservices: bounded context, gRPC/async messaging giữa service.
- Thiết kế theo SLO/SLI, error budget; thực hiện chaos test cơ bản.

**Kỹ năng mềm & quy trình:**
- Dẫn dắt design review cho hệ thống cross-team (2–5 service).
- Viết runbook và postmortem không đổ lỗi.
- Mentor junior/senior trong team về vận hành & thiết kế hệ thống.

**Bằng chứng hoàn thành:** Hệ thống Mini-Platform scale ra 3 instance qua K8s + vượt Checkpoint B/C.

### 6.3. Principal (sau Stage 6–7)

**Kỹ năng kỹ thuật:**
- Thiết kế bảo mật end-to-end: authn/authz (OAuth 2.0/OIDC), secrets, zero trust.
- Xây dựng observability đầy đủ: logs, metrics, traces (OpenTelemetry) và alerting theo SLO.
- Đánh giá & chọn kiến trúc (modular monolith vs microservices, EDA, CQRS) theo bối cảnh kinh doanh.
- Quản lý data architecture (warehouse/lake/lakehouse) và data pipeline thời gian thực.
- Quản lý tech debt có chiến lược: migration strangler fig, branch-by-abstraction.
- Chuẩn hóa quy trình thiết kế: RFC, ADR, design doc review.

**Kỹ năng lãnh đạo:**
- Định hướng roadmap kỹ thuật 2–4 quý gắn với mục tiêu sản phẩm.
- Thiết kế quy trình hiring: cấu trúc vòng phỏng vấn, rubric đánh giá.
- Mentoring senior → staff: kỹ năng influence không có thẩm quyền (influence without authority).
- Truyền đạt trade-off kiến trúc cho stakeholder kỹ thuật và phi kỹ thuật.

> **Bằng chứng hoàn thành:** Capstone — bản thiết kế end-to-end + defense trước panel (bài cuối), bao gồm cả phần con người/process, networking internals, testing chiến lược, data architecture, InnoDB internals, distributed storage internals (LSM-tree, consistent hashing/quorum, query engine), và AI engineering (RAG production, LLM evals & cost, AI-assisted workflow, durable execution).

---

## 7. Cách sử dụng lộ trình

1. **Làm bài kiểm tra đầu vào** (60 phút): Big O, SQL, thiết kế API → xác định điểm bắt đầu.
2. **Học theo thứ tự stage**, mỗi bài kết thúc bằng bài tập lab bắt buộc phải chạy đúng.
3. **Ghi lại ADR cá nhân** sau mỗi quyết định thiết kế quan trọng (dùng template Bài 48).
4. **Ôn định kỳ:** sau mỗi stage, làm lại lab của 2 stage trước (spaced repetition).
5. **Đối chiếu với sơ đồ tiên quyết** trước khi nhảy có điều kiện (vd: nhảy vào Stage 5 mà chưa qua Bài 24/25 sẽ thiếu nền tảng scale).

---

*File chi tiết từng module (mục tiêu, khái niệm, dự án, tiêu chí đánh giá): xem [syllabus.md](./syllabus.md)*
