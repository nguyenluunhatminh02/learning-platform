# Answer Key — Lesson 29: Monitoring, Logging, and Observability

> Nguồn: `lessons/stage-04/lesson_29.html`. Đáp án do giảng viên biên soạn để đối chiếu — học viên nên tự suy luận trước khi xem.

---

## 1. Đáp án PART 12 — Knowledge Assessment (11 câu)

### Phần A — 5 câu hiểu biết

**Câu 1 — Phân biệt monitoring và observability. Ví dụ khi nào cần cái nào.**

- **Monitoring** = trả lời *"Có gì đó sai không?"* — câu hỏi đã biết trước (threshold), output là alert/dashboard cố định. Bản chất: biết **khi nào** có vấn đề.
- **Observability** = trả lời *"Tại sao nó sai?"* — câu hỏi chưa biết trước (exploratory), tra query tùy ý trên logs/metrics/traces. Bản chất: hiểu **tại sao** có vấn đề, từ **outputs** để suy ra **internal state** mà không deploy code mới.
- Monitoring là **tập con** của observability: không có monitoring thì không có observability, nhưng có monitoring chưa chắc đủ.

*Ví dụ:*
- Cần **monitoring**: biết p99 checkout vượt 2s (threshold đã biết từ trước) → alert on-call. Biết "khi nào" sự cố xảy ra.
- Cần **observability**: sau khi alert fire, truy vết vì sao p99 tăng — trace cho thấy payment-service timeout, log cho thấy DB connection pool hết — trả lời câu hỏi *chưa được dự đoán trước* bằng cách query exploratory. Nếu phải thêm log rồi deploy rồi chờ → bạn chỉ có monitoring.

**Câu 2 — So sánh 3 trụ cột. Khi nào dùng? Trade-offs?**

| Trụ cột | Bản chất | Dùng khi | Ưu | Nhược |
|---|---|---|---|---|
| **Logs** | Sự kiện rời gạc, chi tiết, cardinality CAO | Cần **chi tiết** tại thời điểm cụ thể (what happened, ngữ cảnh đầy đủ) | Chi tiết nhất, dễ grep/join bằng correlationId | Đắt ở scale (GB–TB/ngày), không aggregate được |
| **Metrics** | Time-series aggregate, cardinality THẤP | Phát hiện **rằng** có sự cố (nhanh, rẻ), alert bằng toán (`rate()`, `histogram_quantile()`) | Rẻ, giữ 1–2 năm, alert được bằng công thức | Mất ngữ cảnh: biết p99 cao nhưng không biết request nào chậm |
| **Traces** | Request lifecycle qua nhiều service (span + causality) | Tìm **chỗ nào** trong call chain gây chậm/lỗi | Causality rõ ràng, service map tự động | Đắt, phải sampling, đứt gãy nếu propagation sai |

*Bổ sung cho nhau:* Metrics phát hiện *rằng* có sự cố → Traces chỉ ra *chỗ nào* → Logs cho *chi tiết* lúc đó (join qua traceId/correlationId). Không trụ nào thay thế trụ khác.

**Câu 3 — Context propagation. Tại sao quan trọng? Một service không propagate thì sao?**

- **Là gì:** cơ chế truyền `traceId` + `spanId` (context) qua service boundaries, chuẩn **W3C Trace Context** qua HTTP header `traceparent: 00-{traceId}-{spanId}-{flags}`. Service downstream **extract** context từ header → tạo child span nối vào cùng trace.
- **Tại sao quan trọng:** trace chỉ có ý nghĩa khi mọi span cùng một `traceId` và hierarchy parent-child đúng. Không có nó, mỗi service chỉ thấy span cô lập của mình — không có end-to-end view, không trả lời được "service nào làm chậm request này".
- **Service trong chuỗi 8 service không propagate:** trace **đứt thành mảnh** — đúng pain của PART 2. Hệ quả cụ thể: (1) không thấy waterfall xuyên 8 service; (2) root span "mồ côi" (orphan), service map có cạnh đứt; (3) debug quay lại kiểu đoán mò. Đây là lỗi kinh điển nhất (PART 8, Lỗi 3): service quên `extract`, dùng raw `fetch` thay vì instrumented client, hoặc Kafka message không mang header.

**Câu 4 — Metric cardinality. Nguy hiểm? Quản lý? Ví dụ label nổ?**

- **Là gì:** số tổ hợp **unique** của tập label của một metric. 1 label set = 1 time series. `http_requests_total{method,route,status}` với 3 method × 50 route × 10 status = 1500 series.
- **Nguy hiểm:** developer thêm `user_id`/`session_id`/`request_id` làm label → 1M user = 1M series × mỗi metric → **Prometheus OOM, query timeout, storage ×100, scrape vượt timeout → series bị drop (mù thêm)**. Đây là Lỗi 1 của PART 8.
- **Ví dụ nổ:** `orders_total{user_id="12345"}`, `http_requests_total{request_id="uuid"}` — mỗi giá trị một series.
- **Quản lý:** (1) drop label nguy hiểm qua `metric_relabel_configs`; (2) thay per-entity metric bằng histogram label coarse (region/route); (3) dùng **exemplar/traces** để tra chi tiết user thay vì metric; (4) cardinality budget per metric + review label trong code review + alert khi series > ngưỡng. Label phải **low-cardinality**: `user_id`/`request_id` **không bao giờ** làm label.

**Câu 5 — Pull (Prometheus) vs push (StatsD). Khi nào? Hệ thống bắt buộc dùng push?**

| | Pull (Prometheus) | Push (StatsD/OTLP/Pushgateway) |
|---|---|---|
| Cơ chế | Prometheus chủ động scrape `/metrics` mỗi scrape_interval | App push sang collector |
| Ưu | Đơn giản, service discovery, **health check miễn phí** (scrape fail = target down), không cần app biết collector | Đi xuyên **NAT/firewall**, tốt cho batch jobs ngắn ngủi |
| Nhược | Khó qua firewall NAT; network overhead | Collector phải sống; discovery khó hơn; app phải biết endpoint |

- **Dùng pull khi:** Kubernetes/cloud-native, service discovery tốt (K8s, Consul) — chuẩn phổ biến nhất.
- **Dùng push khi:** (1) **batch jobs ngắn ngủi** sống ngắn hơn scrape interval (job chết trước khi scrape); (2) hệ thống **đằng sau NAT/firewall** không mở port cho scrape; (3) legacy systems không sửa được để expose endpoint; (4) multi-region app push về central. Ngoài ra OTLP push là chuẩn thống nhất 3 signals của OpenTelemetry.

### Phần B — 3 câu phân tích tình huống

**Câu 6 — 100 services × 1GB logs/ngày = 100GB/ngày. Giảm cost nhưng giữ khả năng debug. Thứ tự biện pháp + trade-off.**

*Thứ tự khuyến nghị (từ rẻ/hiệu quả nhất, ảnh hưởng debug ít nhất → mạnh hơn):*

1. **Log level governance + tắt debug production** — debug/trace tắt qua config cho mọi service. *Trade-off:* mất chi tiết kỹ khi cần; bật lại được qua config (không cần deploy nếu dynamic config). Giảm nhiều nhất nếu đang log thừa.
2. **Filter noise trước khi index** — drop health-check 200, log sampling (log 1/100 lỗi giống nhau + **counter** `errors_total`). *Trade-off:* mất mẫu chi tiết từng lỗi, nhưng vẫn biết volume qua counter. Làm tại ingest (Vector/Logstash) để không tốn index.
3. **Structured logging + giảm log thừa** — log business milestone (info) thay vì mỗi dòng code; rate limit log/token bucket per logger. *Trade-off:* cần review code, văn hóa team.
4. **Sampling theo mức** — info 10%, error 100% (như PART 7, Tình huống 2). *Trade-off:* mất ngữ cảnh info ở request cụ thể — bù bằng trace exemplar.
5. **Chọn storage rẻ hơn: Loki thay vì Elasticsearch** — index chỉ metadata, query bằng LogQL/grep: chi phí ~10× rẻ hơn. *Trade-off:* không full-text search mạnh, query chậm hơn — vẫn debug được theo label (service, level, correlationId).
6. **Tiered retention + cold storage** — hot 7 ngày (ES/Loki), warm 30 ngày, cold S3/Parquet nhiều năm. Query hiếm. *Trade-off:* query archive chậm hơn, cần tool riêng (Athena/ClickHouse).
7. **Giữ nguyên 100% log chỉ cho audit/compliance** — tách log audit (payment) khỏi log debug; audit log đồng bộ append-only, retention 7 năm. *Trade-off:* chi phí đó là bắt buộc, không cắt được.

*Giữ khả năng debug bằng cách:* correlationId/traceId có mặt ở mọi log còn giữ → join được với trace (1%–10% trace) và metric; debug bằng "metrics → traces → logs" thay vì log full-text mọi thứ.

**Câu 7 — Alert fatigue (bỏ qua 80%, lỡ incident). Thiết kế lại chiến lược alerting.**

*Thiết kế lại theo 4 trụ:*

1. **Alert trên symptom (SLI), không trên cause/ resource:**
   - Bỏ: `CPU > 80%`, mọi warning, alert trên mỗi service.
   - Giữ/đặt mới: error rate, latency p99, business success rate — tức là **điều user cảm nhận**. Resource metric chỉ làm dashboard, không page.
2. **SLO burn-rate alerting (2-window kiểu Google SRE Workbook):**
   - Định nghĩa SLO (vd success rate 99.9% theo 30 ngày).
   - Alert theo **error budget burn rate**: window ngắn 1h với ngưỡng burn cao (page: burn > 14.4× ≈ hết budget trong ~2h) + window dài 6h với ngưỡng thấp (ticket: burn > 1×). → phát hiện incident nghiêm trọng nhanh nhưng không spam.
3. **Vận hành Alertmanager:**
   - **Grouping + dedup** theo alertname/instance; **silencing** có chủ đích khi maintenance.
   - **Mỗi alert bắt buộc có runbook link** — "không viết được runbook thì không phải alert".
   - **Threshold tune theo historical data**, không phải cảm tính.
4. **Đo chính hệ thống alerting (meta):**
   - Metric: alert action rate = % alert dẫn tới hành động (target > 50%); time-to-acknowledge.
   - **Alert review định kỳ hàng tháng:** xóa alert không ai từng hành động trong 30 ngày.
   - Quy tắc: alert phải **actionable** — on-call làm gì tiếp theo phải rõ ngay.

*Kết quả mong đợi:* alert giảm vài trăm → vài chục; incident được phát hiện qua burn-rate (trước khi user phàn nàn); on-call bền vững trở lại.

**Câu 8 — Trace latency cao nhưng không rõ bottleneck; sampling 1% quá thấp. Làm gì? So sánh 3 hướng.**

*Thứ tự hành động đề xuất:*

1. **Khoanh vùng trước bằng metrics + exemplars (rẻ, ngay được):**
   - Dùng **Exemplars** (Prometheus histogram kèm sample traceId) — click từ điểm p99 spike trên Grafana → jump sang trace mẫu cụ thể. Không cần tăng sampling toàn bộ.
   - Aggregate metrics theo `route`/`region`/`dependency` để biết *phần nào* của hệ thống (service, endpoint) đang chậm — thu hẹp phạm vi trước khi trace.
   - *Ưu:* chi phí ~0, không đổi pipeline. *Nhược:* exemplar vẫn lấy được trace sample; nếu exemplar không bật thì chỉ thấy metric tổng quát.

2. **Tăng head-based rate có chủ đích (nhanh, đơn giản):**
   - Tăng 1% → 5–10% tạm thời trong incident; hoặc **parent-based + force keep cho lỗi/slow** (giữ 100% trace lỗi, trace > 500ms như extension Lab 3).
   - *Ưu:* implement ngay (đổi config), overhead tăng có thể dự đoán. *Nhược:* vẫn có thể bỏ sót trace "interesting" nếu quyết định **trước khi** biết trace có đau không; tăng đồng loạt = tăng chi phí cho cả trace nhảm.

3. **Tail-based sampling (đúng nhất, đắt nhất):**
   - Chờ trace **hoàn thành** rồi quyết định dựa trên tổng duration/status/error → giữ đúng 100% trace slow/error.
   - *Ưu:* "interesting traces" không bao giờ bị bỏ. *Nhược:* collector phải **buffer đủ trace** (memory cao), latency export cao hơn, độ phức tạp High (cần OTel Collector `tail_sampling` processor, chi phí buffer).

*Kết luận:* incident ngay → (2) trước; muốn đúng lâu dài → (3); đã có exemplar → (1) trước để đỡ phải sampling mù. Trade-off chung: **cost vs visibility** (Bảng 3, PART 9).

### Phần C — 2 câu thiết kế hệ thống

**Câu 9 — Observability stack cho e-commerce: 50 microservices, 1M RPS, global. Logging, metrics, tracing, alerting, dashboards. Cost, scalability, compliance (audit 7 năm).**

*Kiến trúc tổng thể (Grafana stack + OpenTelemetry — neo chuẩn, tránh lock-in):*

```
App (OTel SDK auto-instrumentation + structured JSON logs + prom-client)
  → local buffer/batch + compress (zstd)
  → OTel Collector DaemonSet (per-node) → central Collector (per-region)
      ├─ metrics → Prometheus (per-region) → Thanos/Mimir (global query + object storage)
      ├─ logs    → Loki (per-region) + ship cold → S3 Parquet
      └─ traces  → Tempo (per-region, object storage)
  → Grafana (unified dashboards: Metrics / Traces / Logs, correlated view)
  → Alertmanager → Slack/PagerDuty
Compliance lane (tách riêng): payment audit logs → ES cluster riêng (hot 30d / warm 1y / frozen S3 7y), append-only sync-write
```

| Thành phần | Công cụ | Lý do / policy |
|---|---|---|
| **Logs** | Pino/OTLP → Loki (+ ES riêng cho audit) | Structured JSON mọi service; sampling info 10%, error 100%; cold S3 Parquet sau 7 ngày; audit payment 7 năm tách cluster |
| **Metrics** | Prometheus federation per-region → Thanos | Labels coarse: `region,route,status` — **không** `user_id`; recording rules cho dashboard; cardinality budget per metric |
| **Traces** | OTel SDK → Tempo | Head-based 1% + **100% lỗi** (parent-based force keep) + 100% giao dịch > 10M VND; tail-based nếu platform team sẵn sàng |
| **Alerting** | Alertmanager + SLO burn-rate | Symptom-based (error rate, p99, success rate); 2-window burn 1h/6h; grouping/dedup; runbook bắt buộc |
| **Dashboards** | Grafana | Per-service health (QPS, error rate, p99, orders/min) + business dashboard + service map (từ span dependency) |
| **Context** | W3C `traceparent` + correlationId | Mọi network client qua wrapper instrumented; Kafka header cũng mang traceparent |

*Sampling/retention policy:*
- Traces: 1% head + 100% error + 100% order giá trị lớn; Tempo giữ span hot 1–3 ngày → aggregate service-dependency graph.
- Logs: hot Loki 7–14 ngày; cold S3 Parquet 90 ngày; audit ES 7 năm (tiered: hot 30d, warm 1y, frozen/S3 7y).
- Metrics: Prometheus 15 ngày + Thanos object storage 1–2 năm (query lịch sử giá rẻ).

*Cách estimate chi phí (thứ tự tính):*
1. **Metrics:** `số metric families × label sets × scrape interval` → series count; giá ~storage MB/tháng + RAM Prometheus (đặc biệt tránh cardinality nổ — chi phí nhảy bậc).
2. **Logs:** `GB/ngày × retention × $/GB` — so sánh ES (đắt, full-text) vs Loki (~10× rẻ) vs S3 Parquet (rẻ nhất, query hiếm).
3. **Traces:** `RPS × avg spans/request × sampling rate × avg span size` → GB/ngày Tempo; tính theo GB (không theo index).
4. **Network egress** per-region (2 tầng Collector để giảm), compute cho collector/grafana.
5. **Ngân sách tổng:** đặt % doanh thu (vd 1–3%) và **cardinality budget**; đo bằng `prometheus_tsdb_head_series`, log ingest rate, trace GB/ngày.

*Scalability:* Collector stateless + load-balancing exporter (hash theo traceId); sharding TSDB theo tenant/series (Thanos/Mimir); Loki index metadata only; multi-region federation.

*Compliance:* audit log **không** đi chung pipeline với debug log; append-only, đồng bộ (không buffer-lossy); retention 7 năm theo tier; truy cập audit restricted.

**Câu 10 — Alerting theo SLO cho payment service. SLIs, SLOs, error budget, quy tắc alert. Cân bằng nhạy/false positive. Dùng error budget ra quyết định release.**

*Định nghĩa:*
- **SLI (Service Level Indicator):**
  1. *Availability:* tỷ lệ payment request thành công không lỗi 5xx / không timeout (`payment_success_rate`).
  2. *Latency:* % request hoàn tất < 2s (hoặc p99 < 2s đo được qua histogram).
- **SLO:** ví dụ **99.9% success rate theo cửa sổ 30 ngày trượt** và **p99 latency < 2s giữ cho 99% thời gian theo tháng**.
- **Error budget:** `1 − SLO` = 0.1%/tháng ≈ **43.8 phút downtime/tháng** (hoặc 0.1% request được phép fail). Budget là *ngân sách sai sót* chia sẻ giữa kỹ thuật và kinh doanh.

*Quy tắc alerting (symptom + burn-rate):*

| Alert | Expr ( PromQL dạng) | for | Severity |
|---|---|---|---|
| Fast burn (page) | burn rate 1h > 14.4× (hết budget ~2h) | 2m | P1 → PagerDuty |
| Slow burn (ticket) | burn rate 6h > 1× | 30m | P2 → Slack/ticket |
| Latency SLO | `histogram_quantile(0.99, rate(...)) > 2` duy trì vượt budget latency | 10m | P2 |
| Payment failure rate thô (backup) | failure rate > 1% (5m) — symptom trực tiếp, không phải CPU | 2m | P1 |

*Công thức burn-rate (multiwindow-multierror-burn-rate của Google SRE):*
`burn = error_rate / (1 − SLO)` — nếu SLO 99.9% thì error rate bình thường = 0.1%; burn 14.4× nghĩa là đang đốt budget 14.4 lần nhanh hơn bình thường.

*Cân bằng nhạy vs false positive:*
1. Alert trên **error budget burn**, không trên ngưỡng cảm tính → alert = "sắp hết ngân sách sai", mọi người hiểu tại sao.
2. **2-window:** window ngắn + ngưỡng cao cho page (chỉ incident nghiêm trọng); window dài + ngưỡng thấp cho ticket (xu hướng xấu) → giảm spam mà không lỡ incident.
3. Mỗi alert có **runbook**; grouping/dedup; xóa alert không actionable (review 30 ngày).
4. **Không page** cho warning đơn lẻ — dùng anomaly trên dashboard cho việc thăm dò.

*Dùng error budget ra quyết định release:*
- **Budget còn nhiều (> 70%):** tự do release, risk-taking được phép.
- **Budget cạn (< 30%):** chỉ release bugfix bắt buộc; feature mới **đóng băng** cho tới khi budget hồi phục.
- **Budget hết (0%):** **feature freeze** bắt buộc — mọi thay đổi trừ hotfix; đây là "hợp đồng" giữa SRE và product: ngừng xả nợ để lấy lại độ tin cậy.
- Áp dụng cả **pre-release check:** nếu staging error budget burn bất thường → chặn deploy.

### Phần D — 1 bài tổng hợp (mức Principal): Kế hoạch 6 tháng đổi observability cho startup 20 microservices (đang dùng CloudWatch mọi thứ)

**1. Đánh giá hiện trạng (Tuần 1–3):**
- **Đo:** MTTR hiện tại (từ incident log), % incident tìm ra root cause bằng tool vs đoán mò; chi phí CloudWatch/ tháng theo service (LogGroup, metrics custom, API calls); alert volume + action rate; coverage: bao nhiêu service có structured log/trace; cardinality log group bất thường; sampling hiện có không.
- **Phỏng vấn:** on-call engineers (điều gì đau nhất khi page?), tech leads 5–6 service representative, product/CS (user-facing incidents), finance (chi phí observability).
- **Kết quả:** gap analysis + baseline metrics (để sau này chứng minh ROI) + quick wins list (vd: tắt log debug thừa — giảm chi phí ngay).

**2. Mục tiêu và chỉ số thành công (Tuần 3–4, cùng leadership):**
- **MTTR:** giảm 50% (vd 4h → 2h) trong 6 tháng.
- **Độ phủ:** 100% service có 3 signals (logs structured, metrics SLO, traces) — đo bằng % service report OTel.
- **Chi phí/service:** giảm cost observability 30–40% (tách audit, retention tiered, Loki thay CloudWatch Logs cho log thường).
- **Chất lượng alert:** action rate > 50%; alert/page giảm 70%; mỗi alert có runbook.
- **Release safety:** error budget visible cho mỗi service then chốt.

**3. Chọn công cụ và kiến trúc (Tuần 4–6):**
- **Chọn:** OpenTelemetry SDK (neo chuẩn, neutral vendor) + **Grafana stack** (Prometheus/Thanos, Loki, Tempo, Grafana, Alertmanager) self-host hoặc Grafana Cloud tùy bandwidth team SRE.
- **Vì sao:** (a) OTel tránh lock-in — khác biệt lớn nhất so với CloudWatch proprietary; (b) stack OSS chi phí kiểm soát được, một vendor UI; (c) Prometheus pull + service discovery phù hợp hạ tầng container đang có.
- **Trade-off phải chấp nhận:** self-host = operational burden (cần 1–2 SRE lo stack); learning curve PromQL/LogQL; nếu team rất mỏng → Grafana Cloud (trả tiền nhưng không lo vận hành) — quyết định dựa trên bandwidth, đã phỏng vấn ở bước 1.
- **Không chọn:** ở lại CloudWatch thuần (chi phí tăng O(log), quan sát kém đã chứng minh); multi-vendor hỗn tạp (cognitive load).

**4. Di chuyển không downtime — strangler pattern cho observability (Tháng 2–4):**
- **Giai đoạn A — dual-write telemetry (không đổi luồng chính):** thêm OTel SDK export **song song** CloudWatch (app vẫn chạy bình thường; OTel backend là consumer phụ). Signal đầu tiên: **metrics + traces cho 1–2 service critical** (payment, checkout) — vì đó là nơi MTTRain nhất.
- **Giai đoạn B — strangler từng signal:** sau khi Grafana parity (dashboard/alert tương đương), **chuyển alert source sang Grafana** cho service đã onboard; CloudWatch Logs vẫn là primary log; dần dần onboard service theo thứ tự giá trị (critical path trước, CRUD sau).
- **Giai đoạn C — cắt:** khi parity đủ (so sánh MTTR, alert fidelity trong 2 tuần song song), tắt CloudWatch custom metrics/log group tương ứng service đã migrate; giữ CloudWatch cho things chưa thay được (nếu có).
- **Theo dõi signal nào trước:** (1) parity alert — alert Grafana có fire đúng lúc alert CloudWatch không; (2) trace completeness; (3) chi phí song song (đảm bảo dual-write không phình budget quá mức — đặt giới hạn); (4) MTTR trên incident thật đầu tiên với tool mới.

**5. Đào tạo và thực hành (Tháng 3–5, song song):**
- **Conventions chung (RFC nội bộ 1 trang):** tên `service.name`, schema log JSON bắt buộc (correlationId, level, msg), quy tắc label metric (low-cardinality, danh sách cấm: user_id, request_id), mức severity alert, SLO template.
- **Quy trình review:** PR review checklist — cardinality label, log level, alert có runbook chưa, span có đặt đúng tên business không.
- **On-call:** thiết kế lại runbook gắn với alert mới; blameless postmortem; exercise "debug khi observability chết" (meta-monitoring).
- **Đào tạo:** workshop ½ ngày: PromQL/LogQL cơ bản, "đi từ alert → trace → log" trên 1 incident đã có; mỗi team 1 champion.

**6. Đo ROI cho CFO (Tuần 1 baseline → Tháng 5–6 report):**
- **Chi phí trực tiếp:** so sánh bill observability trước/sau (CloudWatch vs stack mới) — % giảm absolute.
- **Chi phí cơ hội (MTTR):** `MTTR giảm × giá trị doanh thu mỗi giờ incident` (vd incident 2h → 1h, 10 incident/tháng × doanh thu giờ) — đây là con số CFO hiểu.
- **Chất lượng release:** số incident production sau deploy, % rollback — giảm = release tự tin hơn.
- **Talent/on-call:** giảm page đêm, giảm burnout/turnover on-call (proxy: số page/ngày, action rate).
- **Trình bày:** baseline (bước 1) vs sau 6 tháng trên 4–5 chỉ số ở trên; nếu giảm chi phí + tăng MTTR improvement → ROI rõ; nếu chi phí tăng nhưng MTTR giảm nhiều hơn → tính bằng money của incident tránh được.

---

## 2. Lab PART 10 — Gợi ý/đáp án chi tiết + rubric

### LAB 1 — Structured Logging có correlation (Trung bình)

**Đáp án các TODO (giải pháp mẫu):**

```typescript
// TODO 1: logger JSON + redact
const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  base: { service: "auth-api", env: process.env.NODE_ENV ?? "dev" },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: { level: (label) => ({ level: label }) },
  redact: {
    paths: ["req.headers.authorization", "body.password", "body.cardNumber", "body.email"],
    censor: "[REDACTED]",
  },
});

const storage = new AsyncLocalStorage<{ correlationId: string; userId?: string }>();

function ctxLog(): pino.Logger {
  const ctx = storage.getStore();
  return ctx ? logger.child({ correlationId: ctx.correlationId, userId: ctx.userId }) : logger;
}

// TODO 2: correlation middleware
app.use((req, res, next) => {
  const correlationId =
    (req.headers["x-correlation-id"] as string | undefined) ?? randomUUID();
  const start = process.hrtime.bigint();
  storage.run({ correlationId }, () => {
    ctxLog().info({ method: req.method, path: req.path }, "request started");
    res.on("finish", () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      ctxLog().info(
        { status: res.statusCode, durationMs: Number(durationMs.toFixed(2)) },
        "request finished"
      );
    });
    next();
  });
});

// TODO 3a: /login — log email đã mask, KHÔNG log password
app.post("/login", (req, res) => {
  const log = ctxLog();
  const email = String(req.body.email ?? "");
  const maskedEmail = email.replace(/^(.).*(@.*)$/, "$1***$2"); // m***@domain.com
  log.info({ email: maskedEmail, ip: req.ip }, "login attempt");
  // password/card đã bị redact ở tầng logger nếu lỡ đưa vào log object
  res.json({ ok: true });
});

// TODO 3b: /orders/:id — request start/finish + duration (đã có ở middleware)
app.get("/orders/:id", (req, res) => {
  ctxLog().info({ orderId: req.params.id }, "order fetched");
  res.json({ id: req.params.id });
});

// TODO 4: LOG_LEVEL=warn chỉ hiện warn/error — verify:
//   LOG_LEVEL=warn npx tsx lab1/index.ts
//   → không thấy "login attempt" (info), nhưng thấy log.error nếu thêm error path
```

*Mask card dạng `****1234`:* xử lý trong code trước khi log (redact của pino chỉ censor cả giá trị): `cardNumber.slice(-4).padStart(12, "*")` → `"****1234"`, hoặc regex `/\d{12}(\d{4})/` → `"****$1"`.

**Các test case — cách verify:**
1. JSON hợp lệ: `jq -e .` từng dòng stdout không lỗi.
2. Mọi dòng cùng request có `correlationId` giống nhau (gửi `x-correlation-id: cf-001` → mọi dòng có `cf-001`).
3. `grep -c 'secret\|4111111111111234'` = 0 (không lộ password/PAN); email đã mask.
4. `LOG_LEVEL=warn`: info biến mất, error vẫn thấy.

**Extension:** `pino.destination({ path: "app.log", size: "10m", ... })` + `pino-roll` để rotation; `pino-loki` để ship sang Loki.

**Rubric LAB 1:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | 4/4 test pass: JSON hợp lệ; correlationId đồng nhất per request; không lộ password/PAN (grep = 0); LOG_LEVEL=warn lọc đúng info nhưng giữ error; email mask `m***@domain.com` | Log là plain text; correlationId phải truyền tay từng handler; password/PAN xuất hiện trong output; LOG_LEVEL không có tác dụng |
| **Performance (30)** | DurationMs đo từ `hrtime` thật (không setTimeout đoán); log path không block response (async write); 100 request liên tiếp không drop log | Dùng `setTimeout` để "đo" duration; log đồng bộ network làm chậm handler; mất log khi burst |
| **Code quality (30)** | Dùng `AsyncLocalStorage` + `logger.child` (không truyền logger qua tham số); redact ở tầng logger (không hy vọng caller tự mask); formatters level dạng string; tách ctxLog helper | Truyền correlationId qua từng hàm bằng tay; redact nằm rải rác ở handler; hardcode level; mọi thứ nằm trong 1 file không có helper |

**Ước lượng thời gian Lab 1:** **45–60 phút** (setup pino ~5', TODO 1 logger+redact ~10', TODO 2 middleware ALS ~15', TODO 3 handlers ~10', TODO 4 verify level + test ~10', mask email/card ~5').

---

### LAB 2 — Metrics và Alerting (Nâng cao)

**Đáp án các TODO (giải pháp mẫu):**

```typescript
// TODO 1 + 2: HTTP metrics
const httpRequestsTotal = new Counter({
  name: "http_requests_total",
  help: "Total HTTP requests by method/route/status",
  labelNames: ["method", "route", "status"] as const,
  registers: [registry],
});
const httpDuration = new Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds",
  labelNames: ["method", "route", "status"] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5], // buckets yêu cầu trong task
  registers: [registry],
});

// TODO 3: business metrics
const ordersTotal = new Counter({
  name: "orders_total",
  help: "Orders by status",
  labelNames: ["status"] as const,
  registers: [registry],
});
const revenueVndTotal = new Counter({
  name: "revenue_vnd_total",
  help: "Revenue in VND",
  labelNames: ["currency"] as const,
  registers: [registry],
});

// TODO 4: custom metrics
const cartAbandonedTotal = new Counter({
  name: "cart_abandoned_total",
  help: "Abandoned carts",
  registers: [registry],
});
const activeSessions = new Gauge({
  name: "active_sessions",
  help: "Currently active sessions",
  registers: [registry],
});

// TODO 5: middleware đo latency + count
app.use((req, res, next) => {
  const end = httpDuration.startTimer({ method: req.method, route: req.path });
  res.on("finish", () => {
    const labels = { method: req.method, route: req.path, status: String(res.statusCode) };
    httpRequestsTotal.inc(labels);
    end(labels);
  });
  next();
});

// TODO 6: POST /checkout
app.post("/checkout", (req, res) => {
  ordersTotal.inc({ status: "created" });
  revenueVndTotal.inc({ currency: "VND" }, Number(req.body.amount ?? 0));
  res.status(201).json({ ok: true });
});

// TODO 7: GET /metrics
app.get("/metrics", async (_req, res) => {
  res.set("Content-Type", registry.contentType);
  res.end(await registry.metrics());
});
```

**Prometheus scrape 10s** (`prometheus.yml`): `scrape_interval: 10s`, target `localhost:3100`.

**Alerts (đã cho trong bài — điểm cần hiểu):** `HighErrorRate` dùng `rate() / rate() > 0.05` trong 2m; `HighLatencyP99` dùng `histogram_quantile(0.99, sum by (le) (rate(..._bucket[5m]))) > 1`.

**Test / verify:**
1. `curl localhost:3100/metrics | grep '^# TYPE'` → đúng kiểu: counter (`http_requests_total`, `orders_total`, `revenue_vnd_total`, `cart_abandoned_total`), histogram (`http_request_duration_seconds`), gauge (`active_sessions`).
2. Sau 20 request `/api/orders`: `http_requests_total{...status="201"} 20` — counter tăng đúng số request, không nhân theo endpoint.
3. Cardinality: `count({__name__=~"http.*"})` nhỏ (chỉ các label set hợp lý); **không** có label `user_id`/`request_id`.
4. Tạo error rate > 5% trong 2 phút (vd script trả 500 10% request) → `curl -s localhost:9090/api/v1/rules | jq '.data.groups[].rules[].state'` → `"firing"` trong < 3 phút.

**Extension SLO burn-rate:** thêm rule theo window 1h/6h như Google SRE Workbook (xem đáp án PART 12 Câu 10).

**Rubric LAB 2:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | Đúng 4 nhóm metric với đúng tên/kiểu/labels; `GET /metrics` trả registry; orders/revenue tăng đúng ở `/checkout`; alert `HighErrorRate` firing khi >5% lỗi 2m; scrape 10s hoạt động | Counter bị reset sai (tạo `new Registry()` mỗi request); `/metrics` không expose; alert không bao giờ fire hoặc fire sai khi chưa vượt ngưỡng; thiếu business metric |
| **Performance (30)** | Bucket histogram hợp lý cho API (0.01–2.5s — p99 tính được đúng); label low-cardinality (count({__name__=~"http.*"}) ổn định theo thời gian); middleware đo không làm chậm handler đáng kể (end() trên finish) | Bucket toàn giây (không thấy p99 < 1s); dùng `req.body.id` làm label (cardinality nổ); đo latency blocking |
| **Code quality (30)** | Dùng 1 `Registry` export được; tách business vs technical metric; PromQL trong alerts đọc được, có `for:` và severity; có runbook_url; comment lý do chọn bucket | Tạo registry/route sai scope; alert không có `for:` (flapping); labels thừa (vd `instance` tự thêm); hardcode ngưỡng không giải thích |

**Ước lượng thời gian Lab 2:** **75–90 phút** (hiểu starter + TODO 1–4 ~25', middleware + routes ~20', prometheus.yml + alerts.yml ~15', chạy verify + tạo error rate ~15', dashboard Grafana ~10', extension burn-rate ~10').

---

### LAB 3 — Distributed Tracing với OpenTelemetry (Nâng cao)

**Đáp án từng task:**

1. **3 file `tracing.ts`** (copy mẫu PART 3, đổi resource):
   - gateway: `service.name = "api-gateway"`; order: `"order-service"`; payment: `"payment-service"`.
   - Mỗi file: `NodeSDK` + `OTLPTraceExporter` (url `http://localhost:4318/v1/traces`) + `getNodeAutoInstrumentations()`; **import `./tracing` là dòng đầu tiên** của entrypoint.
2. **HTTP auto-instrumentation:** `instrumentations: [getNodeAutoInstrumentations()]` → tự tạo span http server/client, tự inject/extract `traceparent` khi dùng http module đã instrument (undici/fetch cần check version hỗ trợ — nếu `fetch` native không instrument thì dùng `http.get`/axios qua wrapper).
3. **Manual span:** như starter `validateOrder` — `startActiveSpan("order.validate", ...)` + `recordException` + `setStatus(ERROR)` + `finally span.end()`. Payment tương tự `payment.authorize`.
4. **Propagation:** gateway gọi order, order gọi payment qua HTTP — nhờ auto-instrumentation nên header `traceparent` tự đi theo; **không** dùng raw socket không qua SDK.
5. **Jaeger:** `docker run -d --name jaeger -p 16686:16686 -p 4318:4318 jaegertracing/all-in-one:1.57`; exporter trỏ `:4318`.
6. **Visualize:** `POST /checkout` trên gateway → Jaeger UI (`:16686`) → service "api-gateway" → Find Traces.

**Cấu trúc trace kỳ vọng:**

```
traceId T1
├── span http server (gateway)          [auto]
│   └── span outbound HTTP → order      [auto, inject T1/Sx]
│       └── span http server (order)    [auto, extract T1]
│           ├── span order.validate     [manual INTERNAL]
│           └── span outbound HTTP → payment
│               └── span http server (payment)
│                   └── span payment.authorize  [manual]
```

**Test cases — cách verify:**
1. **Trace completeness:** Jaeger "All services" → 1 trace list cả gateway, order, payment.
2. **Hierarchy:** span `payment.*` là child của `order.*` (parent spanId khớp); duration cha ≥ con.
3. **Propagation:** log outgoing headers cùng `traceparent` traceId với Jaeger; đổi 1 service sang raw `fetch` không instrument → thấy trace đứt (negative test để hiểu Lỗi 3).
4. **Error:** `items=0` → span `order.validate` đỏ (status ERROR, exception event), trace hiển thị lỗi.
5. **DB span:** nếu instrument `pg`, thấy `pg.query` child của order span. Gọi 5 lần → 5 traceId khác nhau.

**Extension tail-based sampling (OTel Collector config):**

```yaml
processors:
  tail_sampling:
    policies:
      - name: keep-errors
        type: status_code
        status_code: { status_codes: [ERROR] }
      - name: keep-slow
        type: latency
        latency: { threshold_ms: 500 }
service:
  pipelines:
    traces:
      processors: [batch, tail_sampling]
```

**Rubric LAB 3:**

| Tiêu chí | Đạt | Không đạt |
|---|---|---|
| **Functional (40)** | Trace đủ 3 services trong Jaeger; waterfall đúng thứ tự gateway > order > payment, duration cha ≥ con; error test (items=0) hiện ERROR; 5 request → 5 traceId; DB span (nếu có DB) | Trace chỉ có 1 service (propagation sai); child thành sibling (dùng `startSpan` thay vì `startActiveSpan`); traceparent không khớp Jaeger; error không hiển thị |
| **Performance (30)** | Sampling policy (extension) giữ 100% error + slow > 500ms; batch exporter (không export đồng bộ từng span); overhead auto-instrumentation cảm nhận được < 5% CPU (đo bằng nodejs_process_cpu) | Export span đồng bộ blocking event loop; sampling 100% toàn bộ không có chủ đích (hoặc 0% error bị miss); không có batch |
| **Code quality (30)** | `import "./tracing"` đầu tiên mọi entrypoint; resource attrs đủ `service.name` + version; manual span dùng `startActiveSpan` + try/catch/finally + recordException; convention tên span `domain.verb` (`order.validate`); 3 tracing.ts giống nhau trừ service.name (không copy-paste lệch) | Tracing import không đứng đầu (SDK start sau khi app đã load → miss span đầu); span.end() thiếu khi throw; tên span random (`doStuff`); mỗi service cấu hình exporter khác nhau không thống nhất |

**Ước lượng thời gian Lab 3:** **100–120 phút** (3 tracing.ts + docker Jaeger ~20', auto-instrumentation chạy được ~15', manual span order/payment ~20', wiring 3 services + propagation ~25', visualize + 5 test cases ~25', extension tail-sampling ~15').

### Tổng thời gian 3 labs

| Lab | Ước lượng |
|---|---|
| LAB 1 (Structured logging) | 45–60 phút |
| LAB 2 (Metrics + alerting) | 75–90 phút |
| LAB 3 (Distributed tracing) | 100–120 phút |
| **Tổng** | **~3.5–4.5 giờ** (khớp estimated time 4–5 giờ của bài nếu bao gồm đọc lý thuyết PART 1–9) |

---

## 3. Đáp án nhanh cho câu tự kiểm (PART 14 + flashcards)

### Checklist tự đánh giá (PART 14.3)

| # | Câu checklist | Đáp án nhanh |
|---|---|---|
| 1 | Giải thích 3 pillars + trade-off? | **Logs** chi tiết/cardinality cao/đắt; **Metrics** trend rẻ/alert bằng toán nhưng mất ngữ cảnh; **Traces** causality nhưng đắt + phải sampling. Bổ sung nhau: metrics → traces → logs. |
| 2 | Lab 1 correlation ID? | Pass 4 test: JSON hợp lệ, correlationId đồng nhất per request, không lộ password/PAN, LOG_LEVEL lọc đúng. Dùng `AsyncLocalStorage` + `logger.child`. |
| 3 | Lab 2 PromQL counter/gauge/histogram? | Counter: `rate(x[5m])` (chỉ tăng); Gauge: giá trị snapshot (`active_connections`); Histogram p99: `histogram_quantile(0.99, sum by (le) (rate(..._bucket[5m])))`. |
| 4 | Lab 3 trace trong Jaeger? | Đủ 3 services, waterfall cha ≥ con, traceparent khớp traceId, error hiện đỏ, 5 request → 5 traceId. |
| 5 | Sampling strategy cho high-traffic? | **Head-based 1% + 100% error** (parent-based force keep) cho hệ thống ổn định; **tail-based** khi cần giữ đúng trace slow/error và sẵn sàng buffer; **adaptive** cho mature platform. Lý do: cost vs visibility — high traffic không thể 100%. |
| 6 | SLIs/SLOs + error budget? | SLI = success rate / latency; SLO = target (vd 99.9%/30 ngày); error budget = 1 − SLO = 0.1% ≈ 43.8 phút/tháng — ngân sách sai sót dùng để quyết định release. |
| 7 | Alert SLO burn-rate, tránh fatigue? | Alert theo burn rate 2-window (1h page + 6h ticket); symptom-based; runbook bắt buộc; grouping/dedup; review xóa alert không actionable 30 ngày; đo alert action rate. |
| 8 | Grafana dashboard service health? | QPS = `rate(http_requests_total[5m])`; error rate = `rate(5xx)/rate(total)`; p99 = `histogram_quantile(0.99, ...)`; orders/min = `rate(orders_total[5m])*60`. |
| 9 | Debug incident metrics → traces → logs? | Alert (metric anomaly) → jump exemplar/trace mẫu tìm service chậm → filter log theo correlationId/traceId của span đó. |
| 10 | Thiết kế kiến trúc observability (12C)? | OTel SDK → 2 tầng Collector → Prometheus/Thanos + Loki + Tempo → Grafana/Alertmanager; audit log tách pipeline; sampling/retention tiered; xem đáp án Câu 9. |
| 11 | Ước lượng/tối ưu chi phí? | 3 đòn bẩy: **cardinality** (metrics), **sampling** (traces), **retention/storage tier** (logs). Ước: series × scrape, GB log × $/GB, spans × sampling × size. |
| 12 | Mentor team? | Review label cardinality, alert quality (có runbook?), log level governance, naming convention (`service.name`, span `domain.verb`), blameless postmortem. |

### Flashcards (PART 13) — đối chiếu nhanh

1. **Observability:** property — hiểu internal state từ outputs (logs/metrics/traces), trả lời câu hỏi mới **không deploy code mới**. Khác monitoring: *khi nào* vs *tại sao*.
2. **Three Pillars:** Logs (chi tiết, đắt) + Metrics (trend, rẻ) + Traces (causality). Bổ sung, không thay thế — nối bằng traceId/correlationId.
3. **Structured logging:** log JSON/key-value machine-parseable, queryable, join được với trace — production bắt buộc.
4. **Metric cardinality:** số tổ hợp unique của labels; `user_id` làm label → nổ series. Solution: drop label, histogram coarse, exemplar.
5. **Distributed tracing:** request qua nhiều services; trace = tập spans (spanId, parentSpanId, start/end); debug latency + dependencies.
6. **Context propagation:** truyền traceId/spanId qua boundary bằng header `traceparent` (W3C); 1 service không propagate = trace đứt.
7. **Sampling:** head (đầu trace, rẻ, dễ bỏ sót) / tail (khi xong, giữ interesting, buffer đắt) / adaptive (theo load). Trade-off cost vs visibility.
8. **SLI/SLO/SLA:** SLI = metric đo; SLO = target (99.9%); SLA = contract + penalty; error budget = 1 − SLO.
9. **Alert fatigue:** ignore alert do false positive → lỡ incident thật. Fix: tune threshold, grouping, runbook, SLO burn-rate, đo action rate.
10. **OpenTelemetry:** framework observability neutral vendor (CNCF), SDK + API + **OTLP** cho 3 signals — industry standard chống lock-in.

---

*Đối chiếu: PART 4–9 (lý thuyết), PART 3 (3 ví dụ code), PART 10 (labs), PART 11 (Staff/Principal lens).*
