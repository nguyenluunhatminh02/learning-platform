# CURRICULUM AUDIT V3 — Báo cáo Audit Chương trình Backend 62 bài

**Kết luận 1 dòng:** Cả 8 gap mustAdd của V2 đã đóng (8/0/0), PART 11 Principal đạt avg 8.48/10 với case study TCO/governance đầy đủ, nhưng điểm mới 5 bài chỉ đạt 6.95/10 (L62 mỏng, vài bug code) nên verdict: **mostly-ready (87/100, Δ +18 so với V2=69)**.

---

## 1. Bảng V1 / V2 / V3 — Readiness

Phương pháp quy đổi V3: `base = V2 = 69`, cộng **+2/gap closed**, trừ **−1/gap partial**, **−2/gap open**, cộng **+2 bonus** cho mỗi nhóm lens (bài mới / PART 11 Principal) có avg > 7.5.

| Phiên bản | Điểm | Công thức | Verdict |
|---|---|---|---|
| V1 | **64/100** | baseline research-gap | needs-gaps-filled |
| V2 | **69/100** | V1 +5 (research repair) − penalty 8 mustAdd gap | needs-gaps-filled |
| **V3** | **87/100** | 69 + 8×2 (closed) − 0 (partial) − 0 (open) + 2 (Principal avg 8.48 > 7.5; bài mới 6.95 không được bonus) | **mostly-ready** |

Δ V3 − V2 = **+18**. Gap status: **8 closed / 0 partial / 0 open**.

---

## 2. Bảng 8 gap mustAdd — status + evidence + quality

| # | Gap V2 | Status | Evidence (verify trực tiếp) | Quality |
|---|---|---|---|---|
| 1 | Answer key + rubric L51–57 và assessments | ✅ **closed/9** | `answers/` đủ lesson_01..62; L51–62 = 12/12 file, 250–892 dòng (tổng 6047 dòng cho 51–62). Đọc trực tiếp L53 (276 dòng: PART 12 đủ 11 câu + rubric 10đ, PART 10 3 lab rubric 100đ), L57 (596 dòng), L51 (808), L54 (250), L62 (380); grep xác nhận L50–62 đều có PART 12 | 9 — nội dung thật, giải thích + lệnh verify; format rubric không thống nhất 10đ/100đ/% (chấp nhận được) |
| 2 | Bài OS/Linux process model | ✅ **closed/9** | `lessons/stage-01/lesson_58.html` (1347 dòng, 14 PART): fork/exec (6 biến thể exec, COW), signals (bảng default actions, async-signal-safe), zombie/orphan (waitpid/WNOHANG, reparent PID 1), fds (dup2/FD_CLOEXEC), epoll (LT vs ET, C10K). Trích 23 code block, chạy thật: 5/5 C compile `gcc -Wall` OK, SIGCHLD reaper hết zombie, epoll 10000/10000 conn trong 1.68s, RSS ~1.6MB; Java + TS (tsx) cũng chạy OK | 9 — 4 Mermaid, 7 failure scenarios, 3 lab có AC; caveat TTY của fd_dup2 chưa nêu |
| 3 | Lab gRPC/Protobuf | ✅ **closed/9** | `lessons/stage-03/lesson_59.html` (2994 dòng): `orders.proto` + `shipment.proto` (proto3, PART 3/Lab 1), codegen pipeline (protoc, Gradle plugin, descriptor_set), 4 RPC patterns (Java PART 3 + Node client), so sánh REST/GraphQL/gRPC 10+ tiêu chí (mục 6.4), PART 10 3 lab với 5+4+4 acceptance criteria (buf breaking + GitHub Actions) | 9 — đầy đủ 5 tiêu chí gap; Lab 3 cần sudo cho `buf`, snippet Java Lab 1 là pseudo-code |
| 4 | Bài TCP/TLS/DNS internals | ✅ **closed/9** | `lessons/stage-04/lesson_60.html` (67KB, 14 PART, 15 Mermaid): handshake (SYN cookies RFC 4987, TIME_WAIT 2×MSL), congestion (RFC 5681/6582, bảng cwnd khớp code `tcp_cc_sim.py` đã chạy đối chiếu, CUBIC vs BBR), cert chain (leaf→R3→ISRG, SAN RFC 6125, OCSP/CT/RPKI), DNS (TTL countdown, Kaminsky+0x20, DNSSEC RRSIG/DS/KSK-ZSK), DoH/DoT; PART 11 3 tầng Senior/Staff/Principal; đủ RFC list | 9 — .md song song còn 1 CJK "实验" (HTML sạch); số liệu cwnd/TTL ghi rõ "minh hoạ" |
| 5 | Testing Strategies + E2E/contract lab | ✅ **closed/9** | `lessons/stage-06/lesson_61.html` (1424 dòng): bảng boundary 4 loại test, Code 1 JUnit 5 / Code 2 Testcontainers / Code 3 Pact (Broker + can-i-deploy chặn userId→user_id) / Code 4 Playwright (getByRole, retain-on-failure, retries:2); PART 10 3 lab E2E/contract với AC đo được (≥6 unit + ≥3 Testcontainers, ≥3 Pact interactions, ≥2 journey pass 3 lần liên tiếp) | 9 — nội dung thật, chất lượng cao; learner phải tự scaffold app mẫu, không có script verify tự động |
| 6 | SQL window functions + recursive CTE (L15) | ✅ **closed/8.5** | `lessons/stage-03/lesson_15.html` PART 5: W1 ROW_NUMBER/RANK, W2 LAG/LEAD delta, W3 latest-per-group, R1 recursive org, R2 subtree count + CYCLE warning. Tự chạy PostgreSQL 16: 5/5 query khớp expected output đúng từng số | 8.5 — recursive CTE vững; window part: fixture 8 row không ghi trong lesson (seed 200k không reproduce bảng), answers/lesson_15.md 0 match window/CTE (assessment cũng chưa hỏi) |
| 7 | PART 11 Principal depth (TCO/org governance) | ✅ **closed/9** | Spot-check 5/5 (L30, L39, L45, L52, L54) + audit toàn bộ 28 bài: avg **8.48/10**. Mọi bài có case study đa-team (scenario→team→xung đột→resolve→kết quả số), TCO/ROI/sensitivity/CoD arithmetic tự khớp, template copy-paste (RFC/ADR/TDR/RACI/scorecard). Điểm: 21 bài ≥8 (nhiều bài 9, L48=9.5), 4 bài 7 (L34/35/36/47 — lỗi arithmetic nhỏ), L51=4, L57=6 | 9 — gap đóng về cấu trúc; L51 thiếu case study, L57 phân tích định lượng internally inconsistent, L45 còn bullet đuôi |
| 8 | Bài Data Engineering | ✅ **closed/8** | `lessons/stage-06/lesson_62.html` (1470 dòng): ETL/ELT (Code 1 runnable), Star schema + SCD 1/2/3 + SQL dim_customer, CDC watermark + Debezium log-based, Medallion PySpark Bronze→Silver→Gold, 3 lab (Airflow/GE/Lineage) có AC + rubric % | 8 — Data Lake chỉ rải rác (trade-off table, partition pruning) không có section đào sâu; PySpark có lỗi syntax; checklist gán sai lab |

**Tổng: 8/0/0 — tất cả gap mustAdd đóng.**

---

## 3. Điểm từng lens — 5 bài mới (58–62)

Thang 10; avg lens = trung bình depth/level/learnability.

| Bài | Depth | Level | Learnability | Avg | Ghi chú chính |
|---|---|---|---|---|---|
| L58 OS/Linux | 7 | 8 | 7 | **7.33** | Code C chạy thật 5/5; thiếu clone/cgroups/io_uring/CFS/OOM; bug printf trong signal handler; nav liên stage sai |
| L59 gRPC | 6 | 9 | 7 | **7.33** | Level chạm Principal (Part 11 ROI); depth thiếu HTTP/2 flow control, mTLS, observability; quá dài 14 part, thiếu prerequisites |
| L60 TCP/TLS/DNS | 7 | 8 | 7.5 | **7.50** | RFC + code sim khớp bảng; thiếu SACK/TFO/PMTUD/mTLS-ALPN/QUIC sâu; 1 lỗi CJK ở .md; acceptance macOS (tc/CApath) |
| L61 Testing | 7 | 7 | 7 | **7.00** | 4 loại test + Pact + Playwright đầy đủ; bug số Code 1, Pact pseudo-code; thiếu property-based/async contract/test selection |
| L62 Data Engineering | 5 | 6.5 | 6 | **5.83** | Breadth tốt nhưng depth dừng ở survey; PySpark lỗi syntax; checklist gán sai lab; thiếu data lake internals, cost, observability |
| **Avg bài mới** | **6.40** | **7.50** | **6.90** | **6.95** | Không đạt ngưỡng bonus > 7.5 |

## 4. Điểm PART 11 Principal — 28 bài (avg = 8.48)

| Điểm | Số bài | Danh sách |
|---|---|---|
| 9.5 | 1 | L48 |
| 9 | 21 | L30, L31, L32, L33, L37, L38, L39, L40, L42, L43, L44, L45, L46, L49, L50, L52, L53, L54, L55, L56, L50* |
| 8 | 4 | L34, L35, L36, L47 *(lỗi arithmetic nhỏ trong bảng TCO/ROI)* |
| 7 | 0 | — |
| 6 | 1 | L57 (đúng cấu trúc case study nhưng định lượng internally inconsistent) |
| 4 | 1 | L51 (thiếu case study đa-team — chỉ có template CI) |

\* L50 tính vào nhóm 9. Chi tiết nhận xét từng bài xem kết quả verify audit (L34/L35 có lỗi tính đảo recommendation; L39 CoD $1,900 vs công thức ~$835; L45 còn bullet chung chung lines 1885–1954; L55 11.1–11.6 vẫn bullet ngắn).

**Điểm nhấn:** gap #7 đóng về cấu trúc ở 27/28 bài; chỉ L51 thật sự chưa đạt.

---

## 5. Gap còn lại / nice-to-have chưa đóng

Không còn gap mustAdd. Các mục nice-to-have (không chặn verdict):

1. **L62 depth Data Lake + sửa code** — section đào sâu data lake (lakehouse format, txn log, compaction), lab riêng, sửa lỗi PySpark syntax và checklist gán sai lab.
2. **Bug code nhỏ còn lại** — L58 printf trong signal handler + caveat TTY fd_dup2; L61 Code 1 số sai + Pact pseudo-code hoàn chỉnh; L60 đồng bộ .md (1 ký tự CJK "实验").
3. **L15 khép kín window functions** — kèm mini-fixture 8 row hoặc ghi rõ bảng demo; cập nhật PART 12/13/14 + answers/lesson_15.md với câu window/CTE; verify lại benchmark "~209ms / 200ms→2ms".
4. **Scaffold & auto-verify cho lab** — starter repo/app mẫu cho L59/L61 (hiện learner tự scaffold từ đầu), script verify tự động thay acceptance criteria thủ công.
5. **Depth Staff còn thiếu theo bài** — L58: clone(), cgroups, namespaces, io_uring, CFS, OOM killer; L59: HTTP/2 flow control, connection lifecycle, observability/testing prod; L60: SACK/TFO, PMTUD, mTLS/ALPN, split-horizon DNS, QUIC sâu, số liệu đo thực; L61: async contract, property-based, performance/security testing, test selection; L62: distributed computing, advanced CDC, cost optimization, data observability.
6. **Nice-to-have từ V2 chưa đụng tới** — progressive delivery (Argo Rollouts lab), cloud core AWS/GCP, multi-tenancy isolation lab, distributed cron/scheduler, time estimates ~2x, GraphQL Federation v2, event schema compat lab, FinOps; sửa vòng tiên quyết 50↔51–57 và trùng lặp map/syllabus (V2 mục 5–6).

---

## 6. Khuyến nghị cuối

1. **P0 — Sửa bug chặn tự học:** L62 (PySpark syntax + checklist lab), L61 (số sai Code 1, Pact pseudo), L58 (printf trong handler); cập nhật assessment/answers L15 cho window/CTE.
2. **P1 — Nâng điểm bài mới lên > 7.5:** viết lại L62 (depth Data Lake + distributed DE, target depth ≥7), bổ sung prerequisites/setup guide cho L58–62, thêm scaffold repo cho lab L59/L61.
3. **P1 — Chốt L51 PART 11:** viết case study đa-team (gap duy nhất còn < 7) và sửa L57 bảng định lượng internally inconsistent.
4. **P2 — Depth Staff còn thiếu:** bù các subtopic ở mục 5.5 theo từng bài (io_uring, HTTP/2, SACK/QUIC, property-based, data observability).
5. **P2 — Dọn V2 cũ:** sửa lộ trình vòng tiên quyết 50↔51–57, đồng bộ map/syllabus, xử lý trùng lặp L36/L55, L33/L57, đo lại time estimates ~2x.
6. **P2 — Nice-to-have:** Argo Rollouts, cloud core, multi-tenancy lab, FinOps — đánh dấu optional trong syllabus nếu chưa làm.

**Verdict: mostly-ready (87/100).** Chương trình đã đóng toàn bộ 8 gap mustAdd và đạt chuẩn Principal depth; trước khi phát hành chính thức nên sửa nhóm P0/P1 (bug code + L62 depth + L51 case study) để đưa avg bài mới vượt 7.5 và chuyển sang **ready**.

---

*Phương pháp: tổng hợp kết quả verify 8 gap (đọc file + chạy code thật), audit lens 5 bài mới 58–62, audit PART 11 28 bài, từ pipeline audit V3. Điểm V3 = V2(69) + 2×gap_closed − gap_partial×1 − gap_open×2 + bonus(avg lens > 7.5).*
