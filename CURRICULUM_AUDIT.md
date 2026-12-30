# Báo cáo Audit Curriculum — Lộ trình 50 bài (Senior → Staff → Principal)

> **Kết luận:** Nội dung đã đủ chắc cho mục tiêu **Senior** (depth ~6.5/10, learnability ~7.7/10) nhưng **chưa đủ để học hết Staff và Principal** — thiếu 4 bài infrastructure syllabus hứa (Docker/K8s/CI-CD/Terraform), phần Principal mới ở mức bullet-point, và self-learner bị chặn bởi thiếu answer key/rubric cho lab và assessment.

---

## 1. Readiness score theo 7 stage

Điểm trung bình 3 lens (depth / level / learnability), thang 10. Số liệu tính từ dữ liệu audit 43–44 bài được chấm.

| Stage | Nội dung chính | Depth | Level | Learn | TB stage |
|-------|----------------|-------|-------|-------|----------|
| 1 | CS Fundamentals | 6.5 | 7.3 | 7.5 | **7.1** |
| 2 | Java/TypeScript Senior depth | 6.8 | 7.0 | 7.9 | **7.3** |
| 3 | Testing & API | 6.7 | 7.0 | 7.8 | **7.1** |
| 4 | Distributed Systems | 6.5 | 7.0 | 7.9 | **7.1** |
| 5 | Microservices + Infrastructure | 6.3 | 7.0 | 7.7 | **7.0** |
| 6 | Security/Observability/Patterns | 6.8 | 7.0 | 7.6 | **7.1** |
| 7 | Leadership & Principal | 6.1 | 7.0 | 7.7 | **6.9** |

- **Trung bình tổng hợp 3 lens:** depth **6.5**, level **7.1**, learn **7.7** → ~7.1/10.
- **Điều chỉnh readiness (trừ gaps must-add, mismatch syllabus, thiếu answer key):** **64/100** → verdict **needs-gaps-filled**.

Nhận xét: Stage 7 có depth thấp nhất (6.1) — đúng với phát hiện Principal chỉ mới bullet-point. Stage 5 suy nhất vì thiếu toàn bộ bài infrastructure trong khi vẫn dạy advanced distributed patterns.

---

## 2. Top gaps PHẢI bổ sung (must-add)

| # | Gap | Lý do |
|---|-----|-------|
| 1 | **4 bài infrastructure: Bài 26 Docker, 27 Kubernetes, 28 CI/CD + GitOps, 29 Terraform IaC** | Syllabus/curriculum-map hứa rõ bài 26–29, nhưng file lesson thật là Sharding / Circuit Breaker / Rate Limiting / Monitoring. Người học Stage 5 không có container/deploy skill dù curriculum-map vẫn ghi "Container/K8s, CI/CD, SRE". |
| 2 | **Answer key + rubric cho mọi lab/assessment L1–L7** | Self-learner không thể tự chấm; kèm sửa bug HTML Lab 3 (nuốt nội dung test, chặn luồng lab) và Lab ArrayListDemo lỗi (Stage 2), Lab 1 L6 lệch thứ tự. |
| 3 | **Secrets management** | Vault / cloud Secret Manager, rotation zero-downtime, audit trail — research đánh giá missing/high, chưa có bài dedicated. |
| 4 | **Stream processing (Kafka Streams, Flink, windowing)** | Syllabus Bài 42 hứa stream processing nhưng lesson_42 thật là URL Shortener; thiếu lab KStream/KTable, state store, window aggregation. |
| 5 | **SRE + Incident management** | Syllabus B33/B39 hứa nhưng chưa viết: SLI/SLO/error budget, severity P0–P3, escalation policy, blameless postmortem, 5 whys. |
| 6 | **Principal depth: case study đa-team + RFC/design doc culture** | Phần Principal ở Stage 6–7 mới là bullet checklist; Lesson 48 lệch syllabus (dạy Tech Adoption thay RFC/ADR); thiếu template design doc 1 trang, TCO/ROI, quyết định mua-vs-xây định lượng. |

**Nice-to-have (không chặn nhưng nên làm):** cloud fundamentals AWS/GCP, feature flags & progressive delivery, distributed lock/cron (Redlock, ShedLock), SQL nâng cao (window functions, recursive CTE), E2E Playwright + contract testing Pact, payment lifecycle, Staff checklists Google L5/L6 – Meta E5/E6 + system design drill 45'.

---

## 3. Những mảng đã tốt

- **Stage 1 — CS Fundamentals:** cost model, failure modes, trade-off tables, lab đo được — depth 6–7/10, learnability 7–8. *(Lưu ý: còn thiếu Staff-depth như cache locality, JMM/lock-free, Master Theorem.)*
- **Stage 4 — Distributed Systems:** CAP, consensus, sharding, resilience, observability — nền Senior vững.
- **Stage 5 — Microservices patterns:** các pattern cấp Senior với learnability 7–8.
- **Stage 6 — Core patterns:** Event Sourcing, DDD, messaging, ADR, leadership — Senior–Staff vững.
- **Observability fundamentals:** metrics/tracing/logs, OpenTelemetry cơ bản đã cover.
- **Cache architecture & messaging guarantees:** outbox, DLQ, exactly-once đã có nền tốt.
- **Nhất quán pedagogical:** mạch problem → principles → labs + assessment ở mọi stage, learnability 7–8.
- **Nền Senior Java/TypeScript (Stage 2)** vững để tiến Staff.

---

## 4. Vấn đề lộ trình / thứ tự

1. **Syllabus–file mismatch nghiêm trọng (B26–29):** syllabus hứa Docker/K8s/CI-CD/Terraform nhưng lesson thật là Sharding/Circuit Breaker/Rate Limiting/Monitoring. Lesson 48 cũng lệch (Tech Adoption vs RFC/ADR). *Cần chốt một chiều: viết bài bổ sung hoặc cập nhật syllabus.*
2. **Cycle prerequisite B21 (CAP) ↔ B23 (2PC/Saga):** learner không biết bắt đầu từ đâu; graph còn thiếu B22 → B23 (2PC cần Consensus làm nền).
3. **Stage 5 (infra) lẽ ra phải đứng TRƯỚC Stage 4 (distributed patterns):** container/K8s là tiên quyết để deploy demo distributed system, nhưng curriculum đặt Stage 4 trước.
4. **Stage 6–7 phụ thuộc chéo:** graph có B13→B34, B28→B36, B41→B50 nghĩa là Stage 7 cần Stage 6 hoàn thành — bảng tiên quyết hiện chỉ ghi "Stage 5–6", cần clarify.
5. **Gap tiên quyết nội dung:** Stage 4–5 dạy advanced distributed patterns khi learner chưa từng containerize/deploy.

---

## 5. Khuyến nghị hành động cụ thể

**Ưu tiên 1 — Sửa mismatch + blocker (làm ngay trước khi learner bắt đầu):**
1. Viết 4 bài đúng syllabus: **B26 Docker fundamentals** (image/container/network/volume, multi-stage build, layer cache), **B27 K8s core** (Deployment/Service/Ingress/HPA/probes/RBAC + manifests), **B28 CI/CD + GitOps** (pipeline stages, quality gates, Argo/Flux), **B29 Terraform** (state, modules, drift, plan/apply, workspaces) — hoặc cập nhật syllabus khớp lesson thật.
2. Sửa bug HTML Lab 3 (Stage 1) và ArrayListDemo (Stage 2); sắp lại Lab 1 L6 theo đúng thứ tự bài 07.
3. Bổ sung answer key + rubric cho mọi lab/assessment L1–L50, kèm ước lượng thời gian thực.

**Ưu tiên 2 — Đóng lỗ hổng nội dung:**
4. Viết bài **Secrets management** (Vault/SOPS/rotation zero-downtime), **Stream processing** (Kafka Streams/Flink lab), **SRE + Incident** (SLO/error budget, P0–P3, blameless postmortem).
5. Đào sâu Staff gaps vào bài hiện có: CRDT lab, 2PC/saga, Little's Law, retry budget, hedging, TCP/TLS internals, SQL window functions.
6. Sửa cycle B21↔B23, đảo Stage 5 lên trước Stage 4, viết lại bảng tiên quyết cho Stage 6–7.

**Ưu tiên 3 — Nâng Principal:**
7. Thêm case study đa-team + financial analysis (TCO/ROI, sensitivity) cho L44–50; viết lại Lesson 48 khớp syllabus (RFC/ADR + template design doc 1 trang).
8. Bài tập quyết định đa-team cho mỗi lesson Principal; Staff checklists (Google L5/L6, Meta E5/E6) + system design interview drill 45 phút.

**Đánh giá cuối:** Hoàn thành 50 bài hiện tại → phỏng vấn **Senior vững**, nhưng **thiếu operational depth cho Staff** (container, deploy, infra automation) và **thiếu strategic decision-making cho Principal**. Sau khi đóng 6 must-add gaps trên, curriculum có thể đạt mục tiêu Senior→Staff→Principal trọn vẹn.

---
*Báo cáo audit tổng hợp từ 40 benchmark research + synthesis 7 stage, ngày 2026-12-22.*
