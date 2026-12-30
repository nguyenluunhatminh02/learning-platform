# CURRICULUM AUDIT V2 — Báo cáo Audit Chương trình Backend 57 bài

**Kết luận 1 dòng:** Chương trình đã vững ở Senior và chạm Staff (~7.4/10 lens), nhưng **chưa đủ** để học trọn Senior→Staff→Principal — còn 8 gap mustAdd (answer key L51–57, OS/Linux, gRPC, TCP/TLS/DNS, Testing Strategies, SQL window/CTE, PART 11 Principal, Data Engineering) nên verdict: **needs-gaps-filled (69/100)**.

---

## 1. Bảng V1 vs V2 — Readiness từng stage

Phương pháp: lấy trung bình depth/level/learnability từ brief audit V2 (thang 10), quy đổi `readiness = avg_lens/10 × 100`, trừ penalty ~3–5 điểm cho mỗi gap mustAdd còn mở của stage đó.

| Stage | Bài | V1 | Lens V2 (depth/level/learn) | Readiness V2 | Δ | Ghi chú |
|---|---|---|---|---|---|---|
| 1 | L1–5 | 7.1 | 6.8 / 7.2 / 8.5 → **7.5** | **72** | +1 | Mạch học rất tốt; vướng answer key + L2/L5 quá dày |
| 2 | L6–10 | 7.3 | 6.8 / 7.4 / 8.2 → **7.5** | **71** | −2 | Starter code làm hộ (L9), thiếu answer key L6–10 |
| 3 | L11–20 | 7.1 | 7.0 / 7.2 / 8.0 → **7.4** | **70** | −1 | Learnability đều ~8; thiếu answer key, gRPC, SQL window, time sai ~2x |
| 4 | L21–29 | 7.1 | 7.1 / 7.9 / 8.0 → **7.7** | **73** | +2 | Nhỉnh nhất; lab bugs (L22/24/27/28), Principal còn bullet |
| 5 | L30–38, 51–57 | 7.0 | 6.9 / 7.3 / 8.0 → **7.4** | **70** | 0 | L51–57 thêm chiều rộng infra nhưng answer key L52–56 chưa có |
| 6 | L39–45 | 7.1 | 7.4 / 7.0 / 8.0 → **7.5** | **71** | 0 | Depth cao (L40/43/44=8) nhưng L41≠Testing syllabus, Principal mỏng |
| 7 | L46–50 | 6.9 | 7.0 / 7.2 / 7.6 → **7.3** | **68** | −1 | L48 bug HIGH phá tự kiểm chứng; thiếu answer key L46/49 |
| **Tổng** | **57** | **64** | **7.0 / 7.4 / 8.0 → 7.4** | **69** | **+5** | Trừ penalty 8 mustAdd gap (~5–7 điểm) |

Research V2: 20/29 theme improved, 8 same, **0 regressed**; 10 theme mới được repair (Testing, CI/CD, Cloud, OS/Linux, gRPC, Multi-tenancy, Scheduler, SQL, GraphQL, Event schema).

---

## 2. 6 gap V1 — đã đóng bao nhiêu?

| Gap V1 | Trạng thái V2 | Còn gì |
|---|---|---|
| 1. Infra track B26–29 (Docker/K8s/CI-CD/Terraform) | ✅ **Đóng** — L51–54 có sẵn, depth 7, lab có AC | Chưa có answer key L51–54; Helm/Kustomize depth còn thiếu |
| 2. Answer key | ⚠️ **Đóng ~70%** — answers/ có L1–50 | **L51–57 + nhiều assessment khác không đáp án/rubric** → chặn tự học |
| 3. Secrets management | ✅ **Đóng** — L55 Vault rotation/audit | Compliance framework (SOC2/PCI) chưa tường minh |
| 4. Stream processing | ✅ **Đóng** — L56 Kafka Streams/Flink | Lab Flink lỗi thời, chưa self-contained; answer key thiếu |
| 5. SRE | ✅ **Đóng** — L57 SLI/SLO/budget/postmortem | Trùng lặp với map B33; đến quá muộn (cuối lộ trình) |
| 6. Principal depth | ❌ **Chưa đóng** — PART 11 đa số vẫn bullet | Thiếu case TCO/metrics/org governance ở ~10/16 bài stage 5 + toàn bộ L39–50 |

**Tổng: 4.5/6 gap V1 đóng (75%)** — 5/6 infra đã có bài, riêng Principal depth gần như nguyên trạng.

---

## 3. Top gaps còn lại (mustAdd)

1. **Answer key + rubric cho L51–57** và mọi assessment hiện không đáp án — chặn self-study, vi phạm claim syllabus §Đánh giá (lesson_01–57).
2. **Bài OS/Linux process model** — fork/exec, lifecycle, zombie/orphan, signals, fds/epoll/syscall: 0 bài dedicated, chỉ nhắc văng vẳng ở Redis/chat.
3. **Lab gRPC/Protobuf** — .proto, codegen, unary/streaming, so sánh REST/GraphQL/gRPC: B11 hứa so sánh ở B12 nhưng B12 không nhắc gRPC; 0 occurrence lab.
4. **Bài TCP/TLS/DNS internals** — handshake 3 bước, congestion, cert chain, TTL/DNSSEC: theme partial/high nhưng chưa có slot trong 57.
5. **Testing Strategies thật thay L41 (hiện là DDD)** + lab E2E Playwright/Cypress — syllabus/map hứa Pact contract testing, file lệch hoàn toàn; 0 lab E2E trong 57 bài.
6. **SQL window functions (ROW_NUMBER/LAG) + recursive CTE** nối L15 — L15 không dạy, theme missing.
7. **PART 11 Principal: thay bullet bằng case TCO/metrics/org governance** — điểm chặn chính cho mục tiêu Principal.
8. **Bài Data Engineering (ETL/ELT, star schema, medallion)** — L45 syllabus hứa Data Architecture nhưng file là Cross-Team Collaboration (mismatch).

Nice-to-have còn mở: progressive delivery (Argo Rollouts lab), cloud core AWS/GCP, multi-tenancy isolation, distributed cron/scheduler, time estimates ~2x, GraphQL Federation v2, event schema compat lab, FinOps.

---

## 4. Mảng đã tốt

- **Senior depth ổn định:** avg depth 7.0–7.47, 0 bài regress; backend core (consistency, messaging, rate limit, capacity) vững.
- **Learnability là điểm mạnh nhất:** mạch problem→principle→application đạt ~8/10 đồng đều (có bài 8.8–9); lab có acceptance criteria đo được, flashcards chất lượng.
- **Infra track mới L51–57** khép kín Docker→K8s→CI/CD→Terraform→Secrets→Stream→SRE — đóng phần lớn gap V1 về chiều rộng.
- **Research 20/29 improved, 0 regressed** — 10 theme repair mới (OS, gRPC, testing, SQL, cloud…) đã nhận diện rõ việc cần làm.
- **Stage 4 (L21–29) là stage mạnh nhất** (readiness 73): depth 7.1, level gần 8.

## 5. Vấn đề lộ trình (path)

- **Chu trình tiên quyết:** Stage 6 (§4.2) yêu cầu B51–55 nhưng đồ thị Mermaid lại đặt B50→B51→…→B57, trong khi B50 phụ thuộc Stage 7→Stage 6 — vòng lặp; §4.2/4.3 còn mâu thuẫn (học 51–54 *trước* Stage 4).
- **Lệch số/nội dung map vs syllabus:** map B33=SRE, B41=Testing, B42=Data Pipelines; syllabus B33=Auth (trùng B34), B39=EDA (trùng B44), B42=URL Shortener. Stage 8 vs "Stage 5 Extension" — 7 vs 8 stage tùy tài liệu.
- **Trùng lặp nội dung:** Secrets L36 & L55; SRE map L33 & L57; stream map L42 & L56; Observability L29 & L37/38.
- **Phân bổ giờ lệch:** Stage 5 nặng bất thường (15 bài, ~150h ≈ 29% trong khi Stage 4 chỉ 5 bài/50h); L57 SRE đặt tận cuối dù prereq (L38) ở giữa đường.
- **Time estimates ~2x sai** (L2/L5/L20/L43) làm 26-week pacing mất độ tin cậy; research-gap lessons chưa có slot trong thứ tự 57.

## 6. Khuyến nghị hành động (ưu tiên)

1. **P0 — Tự học chặn:** viết answer key + rubric cho L51–57 và mọi assessment thiếu đáp án; sửa 2 bug HIGH expected output ở L48 (Code 3.1, Lab 2).
2. **P0 — Sửa lệch nội dung:** thay L41 bằng Testing Strategies thật (Pact + lab E2E Playwright/Cypress); sửa L45 thành Data Engineering (ETL/star schema/medallion) hoặc cập nhật syllabus cho khớp file.
3. **P1 — Đóng research high/missing:** bài OS/Linux process model, lab gRPC/Protobuf, bài TCP/TLS/DNS, lab SQL window + recursive CTE nối L15 — hoặc ghi rõ optional trong syllabus.
4. **P1 — Principal depth:** viết lại PART 11 các bài depth=7 (L12, L16, L22, L30–45, L46–50) thành case TCO/ROI, metrics org-scale, governance thay bullet checklist.
5. **P2 — Sửa lộ trình:** gỡ vòng tiên quyết 50↔51–57 (đưa 51–54 vào trước Stage 4 như infra-first track), đồng bộ map/syllabus về số bài và nhãn stage, xử lý trùng L36/L55, L33/L57.
6. **P2 — Scaffold & thời lượng:** tách starter code khỏi solution (L9/L19/L30), sửa lab self-contained (L35/L39/L56/L57), đo lại và sửa toàn bộ time estimate ~2x.

---

*Phương pháp: tổng hợp từ audit_v2_briefs.md (29 research themes + 151 lesson audits từ 3 shard), path-checker và gap-prioritizer của pipeline audit V2. Điểm readiness = avg(depth, level, learnability)/10×100 − penalty mustAdd gap.*
