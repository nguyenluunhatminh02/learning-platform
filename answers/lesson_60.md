# Answer Key – Lesson 60: TCP/TLS/DNS Internals – Handshake, Congestion Control, Certificate Chain, TTL, DNSSEC

**Stage 04 | Distributed Systems | Lesson 60**
**Ngày tạo:** 2026-12-22
**Mục đích:** Đáp án tham khảo cho PART 12 (assessment) + PART 10 (labs) + self-check trong bài
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (10 câu)

### A. Câu trắc nghiệm (5 câu, chọn 1)

#### Câu 1: TCP 3-way handshake dùng mục đích chính nào?

**Đáp án: B. Đồng bộ sequence number hai chiều + tránh kết nối cũ gửi dữ liệu thừa**

**Giải thích:**
- TCP là full-duplex: mỗi bên phải xác nhận ability nhận *và* gửi → cần 3 packet để đồng bộ ISN hai chiều (SYN → SYN-ACK → ACK).
- 3-way đồng thời tránh *old duplicate connection*: SYN cũ đến muộn không tự dựng lại connection (server phản hồi SYN-ACK, client đã quên → RST).
- A sai: window size chỉ là một field trong segment, không phải mục đích handshake. C sai: mã hoá là việc của TLS. D sai: phân giải tên miền là DNS.

---

#### Câu 2: Sau Fast Retransmit (3 duplicate ACK), cwnd được đặt gần bằng:

**Đáp án: B. ssthresh (½ giá trị trước loss)**

**Giải thích:**
- 3 dup ACK chứng minh đường vẫn truyền được → Fast Recovery (RFC 5681/6582): `ssthresh = cwnd/2`, `cwnd = ssthresh` — không về 1 MSS.
- A (1 MSS) là hành vi của **RTO timeout**, không phải Fast Retransmit — timeout mới là "không có bằng chứng đường còn sống".
- C (IW) và D (0) sai hoàn toàn.

---

#### Câu 3: Khi verify certificate chain, SAN (Subject Alternative Name) được dùng để:

**Đáp án: B. Đảm bảo hostname khớp với chứng chỉ**

**Giải thích:**
- SAN chứa `DNS:example.com` hoặc `IP:203.0.113.1` — client so tên truy cập với SAN để xác nhận "cert này có quyền nói thay cho tên này".
- CN bị deprecated cho hostname validation theo RFC 2818/6125 — ngày nay bắt buộc check SAN.
- A sai: CA cấp cert nằm trong field `issuer`. C sai: thời hạn nằm trong `notBefore/notAfter`. D sai: session key trao đổi qua key exchange (X25519/ECDHE), không nằm trong cert.

---

#### Câu 4: TTL của record DNS càng lớn thì:

**Đáp án: B. Dữ liệu cache sống lâu hơn, khả năng dùng IP cũ sau khi đổi cao hơn**

**Giải thích:**
- TTL = thời gian cache được phép sống trước khi phải query lại authoritative.
- TTL cao → ít query lên authoritative (giảm tải hạ tầng) nhưng **đổi IP chậm** — chính là lý do phải hạ TTL trước migration 24–48h (PART 8 #5).
- A sai: TTL cao nghĩa là query *ít* hơn. C sai: DNSSEC không phụ thuộc TTL. D sai: TCP fallback xảy ra khi response > 512/4096 bytes hoặc DNSSEC, không liên quan TTL.

---

#### Câu 5: DNSSEC RRSIG ký ở đâu?

**Đáp án: B. Ký cả RRset tại authoritative zone, client verify bằng DNSKEY/DS chain**

**Giải thích:**
- RRSIG ký **cả RRset** (tất cả record cùng tên + type) tại authoritative zone — ký từng packet (A sai) sẽ không chống được việc attacker cắt ghép record.
- Client verify bằng DNSKEY của zone; DNSKEY được bảo chứng xuống từ parent qua record **DS** → chain niềm tin root → TLD → zone.
- C sai: recursive resolver không có private key của zone. D sai: TLS session key không liên quan DNSSEC.

---

### B. Câu ngắn (3 câu — trả lời 3–5 câu)

#### Câu 6: Vì sao TIME_WAIT tồn tại 2×MSL thay vì đóng ngay khi FIN exchange xong?

**Đáp án:**

1. **ACK cuối đến muộn không làm RST phá connection mới.** Nếu server gửi data/FIN cuối mà client đã đóng ngay, client trả RST — RST đó có thể tới đúng port vừa được connection *mới* (cùng 4-tuple) tái sử dụng → connection mới bị reset oan.
2. **Segment "chết" không lẫn dữ liệu vào connection mới.** Segment còn sống trong mạng (delay vài giây) đến sau khi connection mới mở trên cùng 4-tuple sẽ bị nhầm là dữ liệu của connection mới.
3. **2×MSL** (Maximum Segment Lifetime, Linux thường 60s → 120s) = thời gian đủ để mọi segment cũ trong mạng hết hạn, và để ACK cuối (nếu có) đi hết đường.
4. Hệ quả thực tế: TIME_WAIT là **bình thường** — đếm nó rồi kết luận "leak" là đọc sai tầng (PART 7 Case 5).

---

#### Câu 7: Phân biệt mất gói do congestion và do link error — hệ quả gì khi chọn thuật toán CC?

**Đáp án:**

**Phân biệt:**
- **Congestion (cung vượt cầu nút mạng):** mất gói là tín hiệu *đúng* — nên giảm cwnd, nhường băng thông. CUBIC (loss-based) phản ứng mạnh: mỗi loss → halving → đường loss cao làm throughput sụt mạnh.
- **Link error (nhiễu, sóng yếu):** mất gói *không* nghĩa là mạng nghẽn — giảm cwnd là phản ứng sai, tự làm giảm throughput vô cớ. BBR (model-based) ước bottleneck bandwidth + min RTT từ mẫu packet, **không phản ứng theo loss** → giữ được throughput.

**Hệ quả khi chọn CC:**
- Đường xa/lossy không do over-load (satellite, intercontinental, link nhiễu ~2% loss) → **BBR** (Cloudflare deploy BBR thay CUBIC trên nhiều PoP — Case 1).
- Datacenter ổn định, loss chủ yếu do queue, muốn tương thích đơn giản → **CUBIC** (mặc định Linux).
- Trước khi tune phải **xác nhận loss là congestion hay link error** bằng tcpdump + loss pattern — chọn CUBIC/BBR là quyết định có bằng chứng, không phải trend.

---

#### Câu 8: Khi migrate service sang IP mới, tại sao phải hạ TTL trước 24–48h và hạ bao nhiêu là hợp lý?

**Đáp án:**

1. **Tại sao trước:** Cache của recursive resolver khắp Internet còn sống theo TTL cũ. Nếu đổi IP ngay mà TTL cũ = 24h → **nửa traffic đi server cũ trong 24h**: server cũ tắt → fail; còn lại → split-brain. Phải đợi hết cache cũ *trước* khi đổi record.
2. **Thời điểm:** hạ TTL **trước migration bằng đúng TTL cũ** (ví dụ TTL 24h → hạ trước ≥24h, lý tưởng 24–48h) để mọi cache có thời gian hết hạn với giá trị mới.
3. **Bao nhiêu là hợp lý:** **60–300s** — đủ thấp để đổi IP có hiệu lực gần như ngay, đủ cao để không DDoS chính authoritative server của mình bằng query liên tục.
4. **Quy trình:** hạ TTL → đợi hết cache cũ (verify bằng `dig` lặp lại thấy TTL countdown) → đổi IP → (tuỳ chọn) nâng TTL lại sau 24–48h. Quên bước này là incident kinh điển của mọi team infra.

---

### C. Câu mở (2 câu — phân tích)

#### Câu 9: Thiết kế kế hoạch rotate certificate 90-day cho hệ thống có 200 service internal

**Đáp án mẫu (Staff/Principal level):**

**1. Ai làm renewal — automation bắt buộc, không tay:**
- ACME protocol (certbot / cert-manager / lego) tự renew, **auto-renew trước 30% lifetime** (~ngày 60/90) — không team nào renew tay 200 service.
- Mỗi service mount cert từ secret manager (Vault / Kubernetes secret) + sidecar/cronjob renew, không hardcode file cert.
- Đối với internal: private PKI (Vault PKI engine) cấp cert ngắn hạn (ví dụ 90d, hoặc ngắn hơn 24h–7d với SPIFFE/SPIRE), cùng automation.

**2. Ai verify:**
- **Tự động:** monitor expiry 14/7/1 ngày + alert — incident mẫu Stack Exchange 2010/2012 (cert hết hạn → down hàng giờ) chính là fail mode này.
- **CI/CD gate:** deploy pipeline verify cert còn hạn ≥ N ngày, SAN đúng service name, chain đầy đủ.
- **Runtime:** endpoint mTLS verify peer cert (chain + SAN + expiry) — sai là fail fast, không "nhận tạm".
- **CA choice:** đa dạng hoá CA (đừng dồn 200 service vào 1 CA — DigiNotar 2011 lesson: 1 intermediate compromise = blast radius toàn bộ).

**3. Fail khi renewal hỏng xử lý thế nào:**
- **Detect trước:** alert ở T-14d, T-7d, T-1d — không đợi client reject.
- **Grace:** cert cũ vẫn valid tới notAfter → renew fail có cửa sổ sửa (không phải down ngay).
- **Fail closed nhưng có circuit breaker:** mTLS nên fail closed, nhưng rollout theo fleet + rollback — thay vì 200 service cùng chết vì 1 CA/1 renewal job hỏng.
- **Break-glass:** quy trình cấp cert thủ công khẩn cấp (offline CA) + runbook, drill định kỳ.

**4. Liên hệ mTLS trust anchor:**
- Internal mTLS → **private PKI** làm trust anchor (root key air-gap, rotation chủ động, kiểm soát được) thay vì Web PKI.
- Trade-off (PART 9): private PKI = tự chịu trách nhiệm root key ceremony, rotation, incident response; Web PKI = ủy thác nhưng bị ràng buộc policy CA public.
- Policy cần thiết: root key air-gap + HSM, intermediate rotation định kỳ, internal policy equivalent CAA, log nội bộ append-only kiểu CT.

**KPI đề xuất:** % service auto-renew OK > 99%, incident do cert hết hạn = 0, time-to-detect expiry alert < 5 phút.

---

#### Câu 10: Phân tích symptoms: dig 5ms, curl timeout 30s, ss -ti thấy retrans 12, rtt 50ms, cwnd=4

**Đáp án mẫu (phân tích theo tầng):**

**1. Phân tích theo tầng (từ ngoài vào trong):**

| Bằng chứng | Tầng | Kết luận |
|-------------|------|----------|
| `dig` 5ms | DNS | **DNS OK** — không phải lỗi phân giải tên miền |
| curl timeout 30s = gateway timeout | Application | Request không hoàn tất trong timeout |
| `ss -ti`: retrans 12, cwnd=4 | **TCP** | **Mất gói đáng kể + cwnd bị kẹp thấp** — congestion control đang thắt chặt |
| rtt 50ms | TCP | RTT bình thường (không phải path chết hoàn toàn) |

**Giả thuyết root cause (xếp theo xác suất):**
1. **TCP loss do congestion / middlebox (xác suất cao nhất):** 12 retrans + cwnd=4 → throughput ≈ 4×1460×8/0.05 ≈ **0.93 Mbit/s** — với response lớn sẽ vượt 30s timeout. Cần xác định loss do queue (congestion) hay link error/middlebox drop.
2. **TLS/application chậm sau handshake** — nhưng retrans cao cho thấy vấn đề nằm dưới HTTP; nếu handshake TLS đã OK (như PART 2 case) thì app chỉ là victim.
3. **Zero-window / receiver không đọc** — kiểm tra `ss -ti` thêm `rwnd`/`rcv_space` (nếu zero-window thì bottleneck ở receiver đọc chậm).

**3 bằng chứng thu thập tiếp theo:**
1. **`tcpdump`/`ss -ti` chi tiết:** mẫu loss có đều theo RTT (congestion) hay tập trung (middlebox/MTU)? Kiểm tra `cwnd`, `retrans`, `lost`, `rto`, zero-window flags — xác nhận loss-based hay có PMTU black hole (DF bit + ICMP bị drop).
2. **`openssl s_client -connect ... -time` + `curl -w` chi tiết:** tách thời gian DNS / TCP connect / TLS handshake / TTFB / total — chứng minh delay nằm ở đâu trong handshake vs transfer.
3. **So sánh theo control:** cùng request qua đường khác (VPN/other network) hoặc iperf3 tới cùng host — nếu iperf3 cũng loss cao → path/network; nếu iperf3 sạch mà curl loss → middlebox/TLS-specific. Thêm `mtr`/`traceroute` để thấy hop nào bắt đầu drop.

**Kết luận mẫu:** "Tầng DNS OK, bằng chứng retrans 12 + cwnd=4 chỉ đích danh TCP congestion/loss. Tôi sẽ xác nhận bằng tcpdump loss pattern + tách timing curl trước khi chọn fix (BBR? fix middlebox? giảm response size?)."

---

## PHẦN 2: GỢI Ý/ĐÁP ÁN LAB PART 10 + RUBRIC

### Lab 60.1 — Bóc gói & phân tích handshake + certificate chain (30–40 phút)

**Mục tiêu:** Capture 3-way handshake thật, đọc certificate chain, đo TLS handshake, truy vết DNS.

**Gợi ý đáp án / cách làm đúng:**

**Bước 1 — Capture 3-way handshake:**
```bash
sudo tcpdump -i any -nn 'port 443' -c 10 -w /tmp/tls.pcap
# terminal khác:
curl -v https://example.com
# đọc pcap:
sudo tcpdump -r /tmp/tls.pcap -nn
```
**Kết quả mong đợi (acceptance a):** đúng 3 packet:
```
Flags [S],  seq=x                    # SYN: client ISN = x
Flags [S.], seq=y, ack=x+1           # SYN-ACK: server ISN = y, ack = x+1
Flags [.],  ack=y+1                  # ACK: ack = y+1
```
→ seq/ack khớp nhau (ack = seq+1 mỗi chiều) = 2 chiều đã đồng bộ ISN.

**Bước 2 — Trích certificate chain:**
```bash
echo | openssl s_client -connect example.com:443 -servername example.com -showcerts 2>/dev/null > /tmp/chain.pem
openssl x509 -in /tmp/chain.pem -noout -subject -issuer -dates
openssl verify -CAfile /etc/ssl/certs/ca-certificates.crt \
  <(awk '/BEGIN CERTIFICATE/,/END CERTIFICATE/{print; if(++n==1) exit}' /tmp/chain.pem)
```
**Kết quả mong đợi (acceptance b):**
```
subject=... CN = example.com
issuer =... CN = R3   (Let's Encrypt)
notBefore=...  notAfter=...
```
- Leaf (example.com) **được intermediate (R3) ký**; R3 **được root (ISRG Root X1) ký**; root **tự ký (self-signed) và nằm trong trust store của OS/browser** — root **không được gửi đi network** (client tự verify bằng CA store).
- Verify chain: leaf → intermediate → root, hết.

**Bước 3 — Đo TLS handshake RTT:**
```bash
openssl s_client -connect example.com:443 -servername example.com -time </dev/null 2>/dev/null | grep -E 'Protocol|Cipher|Start time|Handshake'
# hoặc đọc tcpdump timestamps: packet SYN → packet Finished của client
```
**Kết quả mong đợi (acceptance c):** `Protocol : TLSv1.3`, `Cipher : TLS_AES_256_GCM_SHA384` (hoặc suite khác của TLS 1.3) — và handshake time ≈ 1 RTT TLS sau 1 RTT TCP (tổng ~2 RTT từ zero connection).

**Bước 4 — Truy vết DNS:**
```bash
dig +trace example.com A
dig example.com A +noall +answer   # thấy record A + ttl, ví dụ ttl 3600
# chạy lần 2 trong 5s → ttl 3595 (TTL countdown = cache đang sống)
```
**Kết quả mong đợi (acceptance d):** tối thiểu 3 cấp: **root (.) → TLD (.com) → authoritative (example.com)**, mỗi cấp là một dòng referral.

**Acceptance criteria (checklist):**
- [x] (a) 3 packets SYN / SYN-ACK / ACK với seq/ack khớp (ack = seq+1)
- [x] (b) Leaf + ≥1 intermediate; giải thích ký ai: intermediate ký leaf, root ký intermediate, root ở trust store
- [x] (c) TLS version + cipher suite đọc được từ `openssl s_client`
- [x] (d) DNS trace ≥ 3 cấp (root → TLD → authoritative)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Capture đúng handshake, đọc đúng chain, trace DNS đủ cấp |
| **Performance** | 20% | Đo được RTT handshake, TTL countdown quan sát được |
| **Code quality** | 30% | Lệnh chính xác, pcap/chain lưu đúng chỗ, giải thích khớp bằng chứng |

**Điểm chi tiết:**
- **Functional (50%):**
  - 15%: Chỉ ra đúng 3 packet handshake, seq/ack khớp nhau
  - 15%: Liệt kê leaf + ≥1 intermediate, giải thích quan hệ ký (intermediate → leaf, root → intermediate, root trong trust store)
  - 10%: TLS version + cipher suite đúng (từ s_client)
  - 10%: DNS trace ≥ 3 cấp + TTL countdown quan sát được
- **Performance (20%):**
  - 10%: Báo được handshake RTT từ tcpdump timestamps (SYN → Finished)
  - 10%: Chạy 2 lần dig thấy TTL giảm (bằng chứng cache sống)
- **Code quality (30%):**
  - 10%: Lệnh đúng syntax, output là output thật chứ không copy "nhớ"
  - 10%: Pem/pcap được lưu và đọc lại được
  - 10%: Giải thích khớp bằng chứng, không lẫn tầng (không đổ lỗi DNS khi TCP OK)

---

### Lab 60.2 — Mô phỏng & quan sát TCP Congestion Control (40–50 phút)

**Mục tiêu:** Chạy mô phỏng cwnd (không cần root), giải thích epoch, bonus đo throughput với tc netem.

**Gợi ý đáp án:**

**Bước 1 — Chạy mô phỏng (starter: PART 3 Code 4 `tcp_cc_sim.py`):**
```bash
python3 tcp_cc_sim.py
```
**Expected output (khớp bảng PART 5.3):**
```
 RTT   cwnd (pkt)                phase            event
--------------------------------------------------------
   1           10           Slow Start
   2           20           Slow Start
   3           40           Slow Start
   4           64 Congestion Avoidance
   5           65 Congestion Avoidance
   6           66 Congestion Avoidance
   7           67 Congestion Avoidance
   8           68        Fast Recovery        3 dup ACK
     -> sau Fast Recovery: ssthresh=34, cwnd=34
   9           34 Congestion Avoidance
  10           35 Congestion Avoidance
  11           36 Congestion Avoidance
  12           37 Congestion Avoidance

Kết luận: throughput ~ cwnd/RTT. Ví dụ cwnd=32 pkt, RTT=50ms -> 32*1460*8/0.05 ≈ 7.5 Mbit/s
```

**Bước 2 — Giải thích epoch (acceptance a):**
- **RTT 1–3 (Slow Start):** cwnd 10 → 20 → 40 — exponential ×2 mỗi RTT (IW=10 theo RFC 6928).
- **RTT 4–7 (Congestion Avoidance):** chạm ssthresh=64 bị chặn → +1/RTT (hàng đầu RTT 4 = 64, rồi 65, 66, 67).
- **RTT 8 (loss):** mất gói ở cwnd=68 → Fast Recovery: **ssthresh = 68/2 = 34, cwnd = 34** (không về 1 MSS — 1 MSS là RTO timeout).
- **RTT 9–12:** CA tăng tuyến tính lại từ 34.
- **Bài học:** exponential-then-linear; **ssthresh sau loss = half cwnd trước loss**.

**Bước 3 — Throughput (acceptance b):**
```
throughput ≈ cwnd × MSS × 8 / RTT
Ví dụ: 32 pkt × 1460 B × 8 / 0.05 s ≈ 7.5 Mbit/s
```
Sinh viên tự tính với cwnd và RTT bất kỳ → đúng đơn vị và cùng độ lớn là đạt.

**Bước 4 — Bonus có root (acceptance c):**
```bash
sudo tc qdisc add dev lo root netem loss 5%
iperf3 -s    # terminal A
iperf3 -c localhost -t 10   # terminal B
ss -ti dst 127.0.0.1 | head   # retrans, cwnd, rtt
# so sánh: 0% (qdisc del) vs 5% vs 10%
sudo tc qdisc del dev lo root   # dọn dẹp BẮT BUỘC sau khi thử
```
**Kết quả mong đợi:** throughput giảm dần theo loss 0% → 5% → 10%; `ss -ti` thấy retrans tăng, cwnd dao động/giảm. Giải thích: CUBIC loss-based mỗi loss → halving → loss cao throughput sụt mạnh; BBR model-based không phản ứng loss → giữ throughput (ý niệm loss-based vs model-based, Case 1).

**Acceptance criteria (checklist):**
- [x] (a) Bảng cwnd đúng exponential-then-linear; ssthresh sau loss = half cwnd trước loss
- [x] (b) Dự đoán throughput ≈ cwnd/RTT (tính được Mbit/s)
- [x] (c) (Bonus) Ghi throughput 3 kịch bản loss + giải thích CUBIC vs BBR

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 40% | Mô phỏng chạy đúng, bảng cwnd đúng model, giải thích epoch đúng |
| **Performance** | 30% | Tính throughput đúng, (bonus) đo được 3 kịch bản loss |
| **Code quality** | 30% | Code chạy được không cần root, dọn dẹp qdisc, output khớp claim |

**Điểm chi tiết:**
- **Functional (40%):**
  - 15%: `python3 tcp_cc_sim.py` chạy được, output khớp bảng PART 5.3
  - 15%: Giải thích đúng 4 epoch (SS / CA / Fast Recovery / CA lại) + ssthresh = 68/2 = 34
  - 10%: Phân biệt được Fast Recovery (3 dup ACK, cwnd=ssthresh) vs RTO (cwnd=1 MSS)
- **Performance (30%):**
  - 15%: Tính throughput ≈ cwnd×MSS×8/RTT đúng (ví dụ 32 pkt → ~7.5 Mbit/s @ 50ms)
  - 15%: (Bonus) Ghi được throughput 3 kịch bản loss 0/5/10% + `ss -ti` retrans/cwnd
- **Code quality (30%):**
  - 10%: Mô phỏng pure Python, không cần root/socket thật, code đọc được
  - 10%: (Bonus) `tc qdisc del` dọn dẹp sau thử — không để loss 5% treo trên lo
  - 10%: Ghi chú "mô phỏng minh hoạ theo RFC 5681 — không phải đo thực" khi dùng số liệu

---

### Lab 60.3 (tuỳ chọn, 20 phút) — DNS TTL & migration drill

**Mục tiêu:** Quan sát TTL countdown và hiểu vì sao hạ TTL trước migration.

**Gợi ý đáp án:**
```bash
# Zone bạn kiểm soát, hoặc mock bằng local resolver / zone TTL cao
dig example.com A +noall +answer     # ttl 3600
sleep 10
dig example.com A +noall +answer     # ttl 3590
# lặp lại mỗi 10s → 3580 ... → 0 → query lại authoritative → record mới sau khi đổi IP
```
**Ghi dòng thời gian cache hết hạn:** `3600 → 3590 → ... → 0 → record mới`.

**Giải thích (acceptance):** Phải hạ TTL **trước** migration 24–48h (bằng TTL cũ) vì:
1. Cache recursive resolver khắp nơi còn sống theo TTL **cũ** — đổi IP ngay → traffic vẫn đi server cũ tới khi cache hết hạn.
2. Hồi đó mới hạ TTL là **quá muộn** — cache đã mang TTL cũ 24h, không "giật" lại được.
3. Hợp lý: **60–300s** — đổi IP có hiệu lực gần như ngay mà không tự DDoS authoritative.

**Acceptance criteria (checklist):**
- [x] Ghi được dòng thời gian cache hết hạn (TTL countdown → 0 → record mới)
- [x] Giải thích được tại sao phải hạ TTL **trước** migration 24–48h (không phải sau)

**Rubric chấm:**

| Tiêu chí | Điểm | Mô tả |
|----------|------|-------|
| **Functional** | 50% | Quan sát được TTL countdown và record đổi sau expire |
| **Performance** | 20% | Timeline ghi đủ (mốc thời gian + giá trị TTL) |
| **Code quality** | 30% | Lệnh dig đúng, giải thích đúng thứ tự pre-lowering |

**Điểm chi tiết:**
- **Functional (50%):** 25% TTL countdown quan sát được; 25% giải thích đúng "trước bằng TTL cũ, hạ 60–300s"
- **Performance (20%):** Timeline đủ mốc (ít nhất 3 sample + mốc expire)
- **Code quality (30%):** Lệnh dig chuẩn; kết luận không lẫn tầng (không đổ "DNS lỗi" khi chỉ là cache)

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian (toàn bài):** 4–5 giờ (theo PART 1)

**Phân bổ gợi ý:**
- **PART 1–2 (Learning Objectives + Problem First):** 15 phút
- **PART 3 (Runnable Code First):** 30 phút
- **PART 4–5 (First Principles + Deep Technical):** 60–75 phút
- **PART 6–9 (Visual + Real-World + Failure + Trade-offs):** 45 phút
- **PART 10 (Labs):** 90–110 phút
- **PART 11–12 (Staff + Assessment):** 45 phút
- **PART 13–14 (Flashcards + Summary):** 20 phút

**Chi tiết Labs:**
- **Lab 60.1 (handshake + cert chain):** 30–40 phút *(cần sudo tcpdump — không có quyền thì làm phần openssl/dig, −10 phút)*
- **Lab 60.2 (congestion control):** 40–50 phút *(mô phỏng Python không cần root; bonus tc netem +10–15 phút, cần root)*
- **Lab 60.3 (DNS TTL drill, tuỳ chọn):** 20 phút

**Recommendation:** Làm Lab 60.1 + Lab 60.2 (70–90 phút) là đạt completion criteria; Lab 60.3 làm nếu có zone kiểm soát hoặc mock resolver.

---

## PHẦN 4: CÂU TỰ KIỂM TRA (nếu có)

**Không có câu tự kiểm tra riêng ngoài PART 12** — 10 câu assessment (5 trắc nghiệm + 3 ngắn + 2 mở) cover toàn bộ kiến thức cần thiết.

**Flashcards (PART 13) — 8 cards, đáp án để tự chấm:**

| # | Câu | Đáp án |
|---|-----|--------|
| 1 | 3-way handshake gồm packet nào, đồng bộ gì? | SYN (client ISN), SYN-ACK (server ISN + ack client), ACK (ack server) — đồng bộ ISN hai chiều |
| 2 | Slow Start kết thúc khi nào? | cwnd ≥ ssthresh, hoặc chạm timeout/duplicate ACK |
| 3 | Fast Recovery kích hoạt bởi tín hiệu gì? | 3 duplicate ACK (mất gói nhưng ACK vẫn về → không chờ RTO) |
| 4 | Leaf ký bởi ai, root lấy từ đâu? | Intermediate CA ký leaf; root nằm trong trust store OS/browser, root tự ký (self-signed) |
| 5 | Kaminsky attack khai thác lỗ hổng nào? | Dự đoán transaction ID/source port → inject fake response vào cache (mitigate: 0x20, port randomization, DNSSEC) |
| 6 | TLS 1.3 khác TLS 1.2 ở số RTT? | TLS 1.3: 1-RTT full (0-RTT resumption); TLS 1.2: 2-RTT |
| 7 | Vì sao 0-RTT có replay risk? | Early data không chống replay — chỉ an toàn với idempotent request (GET/HEAD), không với POST tạo đơn |
| 8 | CUBIC vs BBR khác nhau ở tín hiệu nào? | CUBIC: loss-based (phản ứng mất gói); BBR: model-based (ước BtlBw × RTprop) |

**Completion Criteria (PART 14) — self-check:**
- [ ] Mô tả được 3-way handshake với seq/ack chính xác
- [ ] Tính được cwnd sau 1 epoch Slow Start và sau 1 loss (10→20→40→64...; 68→34)
- [ ] Truy vết được certificate chain và verify SAN
- [ ] Giải thích được TTL, khi nào hạ TTL trước migration (60–300s, trước 24–48h)
- [ ] Phân biệt được CUBIC vs BBR và chọn được cái nào cho scenario cụ thể
- [ ] Hoàn thành Lab 1 và Lab 2 với acceptance criteria
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm: đạt ≥8/10)
- [ ] Đọc thuộc ≥5 flashcard

**Benchmark tự chấm:** ≥8/10 câu PART 12 + ≥6/8 flashcard + Lab 60.1 (a–d) & Lab 60.2 (a–b) pass = hoàn thành bài.
