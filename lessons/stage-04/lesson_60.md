# Lesson 60 — TCP/TLS/DNS Internals: Bắt tay Ba Lần, Kiểm Soát Động Thắt, Chuỗi Chứng Chỉ và Cuộc Hành Trình Của Một Tên Miền

> **Stage 4 · Distributed Systems · Bài 60**
> TCP/TLS/DNS Internals: Handshake, Congestion Control, Certificate Chain, TTL, DNSSEC

---

## PART 1 – Learning Objectives

**Tên bài:** TCP/TLS/DNS Internals
**Module:** Distributed Systems (Stage 4)
**Thời gian ước tính:** 4–5 giờ

**Objectives — sau bài này bạn có thể:**

1. Giải thích 3-way handshake (SYN → SYN-ACK → ACK), TIME_WAIT, và tại sao cần 2×MSL.
2. Mô tả TCP congestion control: Slow Start, Congestion Avoidance, Fast Retransmit/Fast Recovery, và các thuật toán hiện đại (CUBIC, BBR) — kèm số liệu tính toán cwnd.
3. Đọc và verify một certificate chain (leaf → intermediate → root), phân biệt RPKI/CAA, mô hình X.509 và ASN.1/DER.
4. Truy vết một truy vấn DNS qua hệ thống phân cấp (stub → recursive → root → TLD → authoritative), giải thích TTL, cache poisoning, và ký DNSSEC (RRSIG, DS, DNSKEY).
5. Liên hệ TCP+TLS+DNS với các bài trước: gRPC (Lesson 59) chạy trên HTTP/2 → TLS → TCP; hiểu tầng nào chịu trách nhiệm gì khi request "chậm".

**Prerequisites:**
- Bài 59 (gRPC and Protobuf) — bạn đã dùng gRPC mà không cần biết bên dưới TCP/TLS xử lý thế nào; bài này mở nắp máy.
- Kiến thức network cơ bản: IP, port, packet, client/server.
- Đã chạy được `curl`, `openssl`, `dig` ở mức basic.

**Liên hệ bài trước:** Bài 59 kết thúc với câu hỏi "vì sao 1 packet loss làm chậm nhiều gRPC stream?" — câu trả lời nằm ở TCP head-of-line blocking + HTTP/2 multiplexing, chủ đề chính của PART 5 và PART 7.

**Liên hệ bài sau:** Bài 61 (Testing Strategies) sẽ dùng chính công cụ phân biệt lỗi theo tầng này để viết integration test: mỗi tầng (DNS, TCP, TLS, app) cần fault-injection test riêng.

---

## PART 2 – Problem First

### Tình huống mở đầu

Bạn là Backend Engineer của một API gateway. Một service trả response `502 Bad Gateway` **đúng 30 giây** (timeout mặc định của gateway). Khi debug:

- `curl -v` cho thấy **TCP kết nối OK** (3-way handshake hoàn tất trong vài ms), **TLS handshake OK** (`SSL connection using TLS_AES_256_GCM_SHA384`), nhưng HTTP response delay **29.8s**.
- Logs DNS chỉ mất **4ms**. Vậy packets đi đâu?

Cảm giác đầu tiên của nhiều engineer là "restart service" hoặc "tăng timeout". Đó là phản ứng không có bằng chứng. Bạn reproduce bằng cách gửi request tới một server cố tình drop ACK lần thứ 3 (mô phỏng bằng `tc netem`), và quan sát cwnd cùng timeout trên client.

### Câu hỏi mở bài

> **"Khi một request 'chậm', lỗi nằm ở DNS, TCP, TLS hay application? Bạn chứng minh bằng bằng chứng nào — không phải bằng cảm giác?"**

### Bài này trang bị gì

"Công cụ phân biệt lỗi theo tầng" — mỗi tầng có **tín hiệu thất bại riêng**:

| Tầng | Tín hiệu thất bại | Công cụ đọc |
|---|---|---|
| DNS | SERVFAIL, NXDOMAIN, query timeout | `dig`, `delv` |
| TCP | retransmits, zero-window, handshake chậm | `ss -ti`, `tcpdump` |
| TLS | handshake alerts (`certificate_expired`...) | `openssl s_client -time` |
| Application | business timeout, 5xx | application logs, tracing |

Không tầng nào thay thế tầng khác. Kỹ sư đọc đúng bằng chứng ở đúng tầng thì sửa đúng chỗ; đọc sai tầng thì "fix" cả tháng không hết.

---

## PART 3 – Runnable Code First

### Code 1 — Bắt tay TCP quan sát được (Linux/macOS)

```bash
# Terminal A: server
nc -l 9999

# Terminal B: client với packet capture (cần quyền root cho tcpdump)
sudo tcpdump -i lo -nn 'port 9999' -c 6

# Terminal B (sau khi tcpdump đang chạy): kết nối
nc 127.0.0.1 9999
```

**Output mong đợi (3-way handshake):**

```
12:00:01.100  127.0.0.1.54321 > 127.0.0.1.9999: Flags [S], seq 1000, win 65535
12:00:01.100  127.0.0.1.9999 > 127.0.0.1.54321: Flags [S.], seq 500, ack 1001, win 65535
12:00:01.100  127.0.0.1.54321 > 127.0.0.1.9999: Flags [.], ack 1, win 65535
```

Giải thích: packet 1 client báo ISN=1000 (`seq 1000`); packet 2 server báo ISN=500 và xác nhận `ack 1001` (=1000+1); packet 3 client xác nhận `ack 501` (=500+1, hiển thị relative). Hai chiều đã đồng bộ sequence number — TCP sẵn sàng truyền dữ liệu.

### Code 2 — Đọc certificate chain bằng OpenSSL

```bash
echo | openssl s_client -connect example.com:443 -servername example.com 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

**Output (ví dụ):**

```
subject=C = US, O = Internet Corporation for Assigned Names and Numbers, CN = example.com
issuer=C = US, O = Let's Encrypt, CN = R3
notBefore=Nov 17 11:14:04 2025 GMT
notAfter=Feb 15 11:14:03 2026 GMT
```

Xem full chain (leaf → intermediate; root không gửi — client tự verify bằng CA store):

```bash
echo | openssl s_client -connect example.com:443 -servername example.com -showcerts 2>/dev/null
```

### Code 3 — DNS trace với TTL thực tế

```bash
dig +trace example.com A        # đi root → .com → example.com
dig example.com A +noall +answer  # thấy record A + ttl (ví dụ ttl 3600)
# Chạy 2 lần trong 5s: lần 2 dùng cache, TTL giảm dần (ví dụ ttl 3595)
```

**Output mẫu (lần 1):**

```
example.com.    3600    IN    A    93.184.216.34
```

**Output mẫu (lần 2, 5 giây sau):**

```
example.com.    3595    IN    A    93.184.216.34
```

TTL countdown bằng chứng cache đang sống; khi TTL về 0, resolver phải query lại authoritative.

### Code 4 — Python mô phỏng congestion control (pure, không cần root)

```python
# tcp_cc_sim.py — mô phỏng cwnd qua Slow Start + Congestion Avoidance
# Chạy: python3 tcp_cc_sim.py  (không cần socket thật, không cần root)

MSS = 1460  # bytes — giá trị tiêu chuẩn trên Ethernet (RFC 9293)

def simulate(rtt_list, ssthresh=64, initial_cwnd=10, loss_at_rtt=None):
    """
    In bảng cwnd ĐẦU mỗi RTT (giá trị trước khi tăng), mô hình RFC 5681 đơn giản hoá:
    - Slow Start: cwnd x2 mỗi RTT, chặn tại ssthresh
    - Congestion Avoidance: +1 MSS mỗi RTT
    - loss_at_rtt: mô phỏng 3 dup ACK -> ssthresh = cwnd/2, cwnd = ssthresh (Fast Recovery)
    """
    cwnd = initial_cwnd  # IW=10 theo RFC 6928
    print(f"{'RTT':>4} {'cwnd (pkt)':>12} {'phase':>20} {'event':>16}")
    print("-" * 56)
    for rtt in rtt_list:
        if rtt == loss_at_rtt:
            # 3 dup ACK -> Fast Recovery: cwnd = ssthresh = cwnd/2 (RFC 5681/6582)
            phase, event = "Fast Recovery", "3 dup ACK"
            print(f"{rtt:>4} {cwnd:>12} {phase:>20} {event:>16}")
            ssthresh = max(cwnd // 2, 2)
            cwnd = ssthresh
            print(f"     -> sau Fast Recovery: ssthresh={ssthresh}, cwnd={cwnd}")
        elif cwnd < ssthresh:
            phase = "Slow Start"            # cwnd x2 mỗi RTT
            print(f"{rtt:>4} {cwnd:>12} {phase:>20}")
            cwnd = min(cwnd * 2, ssthresh)  # chặn tại ssthresh
        else:
            phase = "Congestion Avoidance"  # +1 MSS/RTT
            print(f"{rtt:>4} {cwnd:>12} {phase:>20}")
            cwnd += 1
    print(f"\nKết luận: throughput ~ cwnd/RTT. "
          f"Ví dụ cwnd=32 pkt, RTT=50ms -> 32*1460*8/0.05 ≈ 7.5 Mbit/s")

if __name__ == "__main__":
    simulate(rtt_list=range(1, 13), ssthresh=64, initial_cwnd=10, loss_at_rtt=8)
```

**Cách chạy:** `python3 tcp_cc_sim.py`

**Expected output (chạy thật, khớp bảng ở PART 5.3):**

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

*(Mô phỏng minh hoạ theo RFC 5681 — không phải đo thực. RTT 1 in giá trị *đầu* RTT = IW=10; hàng loss in giá trị trước loss (68) rồi ghi chú kết quả Fast Recovery (34).)*

---

## PART 4 – First Principles

1. **TCP cần tin cậy trên nền không tin cậy.** IP không đảm bảo thứ tự hay giao; TCP thêm sequence number, ACK, retransmit — chi phí là **state hai phía** (connection table, TIME_WAIT, congestion state). Đây là trade-off nền tảng: reliability không miễn phí.

2. **Congestion = cung vượt cầu của nút mạng.** Trung tâm thiết kế của TCP là *"không làm sập mạng chung"* — nên phản ứng với mất packet như **tín hiệu mất tải**, không chỉ như lỗi truyền. Đó là lý do CUBIC (loss-based) và BBR (model-based) khác nhau ở cách diễn giải cùng một tín hiệu.

3. **TLS tách kênh xác thực khỏi truyền tải.** TCP chứng minh "đang nói chuyện với ai" **không được** — một attacker ở giữa có thể giả IP. TLS thêm identity (certificate) + confidentiality + integrity (AEAD), và key exchange (X25519/ECDHE) **tách khỏi** certificate: forward secrecy ngay cả khi private key của server bị lộ.

4. **DNS là hệ thống phân cấp cache cuối cùng.** Tên miền → IP là một hàm distributed có **mục đích thay đổi được** (load balance, migration, failover), nên cần TTL: **độ tươi dữ liệu đổi lấy tải hạ tầng**. TTL cao = ít query lên authoritative nhưng đổi IP chậm; TTL thấp thì ngược lại.

5. **Mỗi tầng một cơ chế chống thất bại.** TCP chống mất gói (retransmit), TLS chống giả mạo (signature), DNSSEC chống poisoning (ký zone). Không tầng nào thay thế tầng khác — và failure mode của tầng này không được tầng kia bù trừ.

---

## PART 5 – Deep Technical Exploration

### 5.1 TCP handshake & state machine

**3-way handshake (RFC 793, cập nhật RFC 9293):**

1. **SYN:** client chọn **ISN ngẫu nhiên** — tại sao ngẫu nhiên? Tránh *sequence prediction attack*: attacker đoán được sequence number kế tiếp thì có thể inject packet vào connection đã thiết lập. ISN ngẫu nhiên khiến dự đoán gần như không khả thi.
2. **SYN-ACK:** server xác nhận `ack = ISN_client + 1`, đồng thời gửi ISN của mình.
3. **ACK:** client xác nhận `ack = ISN_server + 1`.

Tại sao cần 3 packet thay vì 2? Vì TCP là **full-duplex**: mỗi bên phải xác nhận ability nhận *và* gửi. SYN-SYN chỉ xác nhận một chiều. Đồng thời 3-way tránh *old duplicate connection*: SYN cũ đến muộn không tự dựng lại connection (server phản hồi SYN-ACK, client đã quên → RST).

**SYN queue & SYN cookies:** khi SYNs đến nhanh hơn server accept(), SYN queue đầy → client thật bị drop. **SYN cookies** (RFC 4987) encode state trong ISN của SYN-ACK (timestamp + MSS option + cookie cryptographic) — server không giữ state cho đến khi ACK cuối về. Trade-off: mất một số TCP option ban đầu.

**TIME_WAIT (2×MSL):** sau FIN exchange, bên chủ động close giữ socket ở TIME_WAIT trong **2 × MSL** (Maximum Segment Lifetime, thường 60s Linux → 120s). Hai lý do:

- **ACK cuối đến muộn không làm RST phá connection mới.** Nếu server gửi data/FIN cuối và client đã đóng, client trả RST — RST đó có thể tới đúng port vừa được connection *mới* tái sử dụng → connection mới bị reset oan.
- **Socket cũ không tái sử dụng port gây dữ liệu lẫn.** Segment "chết" còn sống trong mạng (delay vài giây) đến sau khi connection mới mở trên cùng 4-tuple sẽ bị nhầm là dữ liệu của connection mới.

Đây là lý do PART 9 nói "TIME_WAIT là bình thường, không phải leak".

### 5.2 TLS 1.3: 1-RTT full, 0-RTT resumption

- **TLS 1.2:** ClientHello → ServerHello + Cert + ServerHelloDone → ClientKeyExchange + CCS + Finished → CCS + Finished = **2 RTT** (RFC 8446 thay RFC 5246).
- **TLS 1.3 (RFC 8446):** key share **trong ClientHello** → server trả ServerHello + EncryptedExtensions + Certificate + CertificateVerify + Finished → client Finished = **1 RTT**. Từ zero connection: TCP 1-RTT + TLS 1-RTT = **2 RTT** (so với 3 RTT TLS 1.2).
- **0-RTT resumption:** client gửi early data ngay trong ClientHello cùng session ticket. **Replay risk:** early data không được bảo vệ chống replay — attacker capture ClientHello 0-RTT rồi replay. An toàn với **idempotent** request (GET, HEAD), **không an toàn** với POST tạo đơn, trừ khi server chống replay bằng single-use token (RFC 8446 §8).

SNI: ClientHello gửi tên server (SNI) **trước khi mã hoá** — đó là privacy leak, và lý do ECH (Encrypted Client Hello) đang được triển khai.

### 5.3 Congestion control chi tiết (RFC 5681, 6582)

**Khái niệm:**
- **cwnd** (congestion window): sender chỉ gửi không vượt `min(cwnd, rwnd)` — rwnd do receiver báo qua window field.
- **ssthresh** (slow start threshold): ngưỡng chuyển Slow Start → Congestion Avoidance.
- **MSS** = 1460 bytes (Ethernet), **IW** = 10 MSS (RFC 6928, trước đây 1–4 MSS).

**Các pha:**

| Pha | Quy tắc | Mục đích |
|---|---|---|
| Slow Start | cwnd ×2 mỗi RTT (tăng 1 MSS cho mỗi ACK) | Khám phá bandwidth nhanh từ 0 |
| Congestion Avoidance | cwnd +1 MSS mỗi RTT (tăng tuyến tính) | Đội gần bandwidth khả dụng mà không overshoot |
| Fast Retransmit | 3 duplicate ACK → retransmit ngay, không chờ RTO | Recovery nhanh hơn RTO (RTO tối thiểu 1s) |
| Fast Recovery | cwnd = ssthresh (không về 1 MSS) | 3 dup ACK chứng minh đường vẫn truyền được |
| Timeout (RTO) | cwnd = 1 MSS, ssthresh = cwnd/2 | Mất nặng — không có bằng chứng đường còn sống |

**Bảng số liệu mẫu (MSS=1460, IW=10, ssthresh=64):**

| RTT | cwnd (pkt) | Ghi chú |
|---|---|---|
| 1 | 10 | IW=10 (RFC 6928) |
| 2 | 20 | Slow Start: ×2 |
| 3 | 40 | Slow Start: ×2 |
| 4 | 64 | chạm ssthresh=64 (bị chặn) → chuyển CA |
| 5 | 65 | CA: +1/RTT |
| 6 | 66 | CA |
| 7 | 67 | CA |
| 8 | 68 → 34 | mất gói ở cwnd=68 → ssthresh=68/2=34, Fast Recovery: cwnd=34 |
| 9 | 34 | CA tăng lại từ ssthresh |

Sau loss đầu: **cwnd = ssthresh = 34** (half của 68), rồi tăng tuyến tính trở lại.

**RTO (Retransmission Timeout):** `RTO = SRTT + 4 × RTTVAR` — theo Jacobson/Karn algorithm. Karn: retransmit không dùng sample RTT (không rõ ACK thuộc segment nào). RTO quá nhỏ → spurious retransmit (retransmit không cần thiết, phình cwnd sai); quá lớn → recovery chậm (phải chờ 1s+ mỗi lần).

### 5.4 Thuật toán hiện đại

- **CUBIC (Linux default):** hàm cubic theo **thời gian** (không theo RTT), điểm tăng chậm lại rồi tăng nhanh lại khi chạm "cwnd tối đa trước đó" (W_max). Tốt cho **đường dài, mất gói cao** (satellite, intercontinental) vì không phụ thuộc RTT nhiều. Vẫn **loss-based**.
- **BBR (Google, 2016):** mô hình bottleneck: ước **bottleneck bandwidth** (BtlBw) và **min RTT** (RTprop) từ mẫu packet; đặt cwnd ≈ BtlBw × RTprop. **Không phản ứng theo mất gói** — mất gói do link error không làm BBR giảm. Chống **bufferbloat** (buffer router lớn làm RTT phình). Đã deploy ở Google, Cloudflare; BBRv2/v3 cải thiện fairness với loss-based và coexistence.
- **Chọn cái nào:** xem bảng trade-off PART 9.

### 5.5 Certificate chain (X.509)

**Cấu trúc:** mỗi cert X.509 được encode bằng **ASN.1/DER** (binary, deterministic — cần deterministic để signature match). Trong cert chứa: subject, issuer, validity (notBefore/notAfter), public key, **SAN (Subject Alternative Name)**, extensions (Basic Constraints CA:true/false, Key Usage, CRLDP, AIA).

**Chain verify:**

```
leaf (CN=example.com, SAN=example.com)
  ↑ ký bởi private key của
intermediate (C=US, O=Let's Encrypt, CN=R3, BasicConstraints CA:true)
  ↑ ký bởi
root (ISRG Root X1) — nằm trong trust store của OS/browser, root tự ký (self-signed)
```

**Tại sao cần intermediate?** Root key phải **air-gapped** (không online) để giảm rủi ro bị đánh cắp. Intermediate ký online, có thể revoke; root sống lâu, tự ký. Khi intermediate bị compromise → revoke ảnh hưởng hàng triệu site (DigiNotar 2011 — xem PART 7).

**Hostname validation:** ngày nay dùng **SAN**, không phải CN (CN bị deprecated cho hostname validation theo RFC 2818/6125). SAN chứa DNS:example.com hoặc IP:203.0.113.1.

**Revocation:** **CRL** (danh sách certificate bị thu hồi, tải theo lịch — chậm) và **OCSP** (query real-time — nhưng leak privacy: CA biết bạn đang check cert nào; OCSP stapling cho server tự trả lời). **Certificate Transparency (CT):** log public append-only; Chrome/ Safari **require SCT** (Signed Certificate Timestamp) — phát hiện cert rogue được cấp cho tên miền của bạn mà bạn không biết.

**RPKI vs CAA (khác certificate chain — bổ sung cho outline):**
- **CAA (RFC 8659):** DNS record `CAA 0 issue "letsencrypt.org"` — chỉ định CA nào được phép cấp cert cho domain. CAA **không ngăn được** CA giả mạo nhưng là policy signal.
- **RPKI (Resource Public Key Infrastructure):** bảo vệ **BGP routing** (ASN/IP prefix origin), không phải web cert. Liên quan ở chỗ: Facebook 2021 mất route BGP → DNS chết theo (PART 7). Đừng nhầm RPKI = web PKI.

### 5.6 DNS chi tiết (RFC 1035, 2308, 4033, 8482)

**Quy trình phân giải:**

1. **Stub resolver** (OS/library: `getaddrinfo`) — query localhost hoặc configured resolver.
2. **Recursive resolver** (8.8.8.8, 1.1.1.1, ISP) — đi tìm câu trả lời thay cho client, **cache** kết quả theo TTL.
3. **Root servers** (13 cụm a–m.root-servers.net) — trả lời: "hỏi .com".
4. **TLD servers** (.com) — trả lời: "hỏi authoritative của example.com".
5. **Authoritative server** (của zone) — trả lời: "A = 93.184.216.34, TTL 3600".

**Iterative vs recursive:** stub → recursive là recursive query (recursive flag); giữa các cấp là iterative (server chỉ trả lời referral, không đi tiếp thay bạn).

**Transport:** mặc định **UDP/53**, response ≤ 512 bytes (hoặc ≤ 4096 với **EDNS0** — OPT record mang UDP payload size + DNSSEC OK bit). Response lớn hơn → **TCP fallback** (truncated flag TC=1 → client retry qua TCP). DNSSEC cũng kích hoạt TCP fallback (ký làm response to).

**Record types:** A (IPv4), AAAA (IPv6), CNAME (alias — không được dùng cùng owner với A), NS, MX, TXT, SOA (Start Of Authority: serial zone, retry, expire — zone transfer AXFR/IXFR dùng SOA serial so sánh).

**Negative caching (RFC 2308):** NXDOMAIN được cache theo TTL của SOA `minimum` field — resolver trả lời NXDOMAIN nhanh mà không cần query lại. Sai lầm kinh điển: developer đổi record nhưng quên negative cache → "sửa rồi mà vẫn không thấy".

**Cache poisoning & Kaminsky attack (2008):** attacker đoán **transaction ID (16-bit)** + **source port** của query rồi gửi fake response trước server thật. Fake response chứa A record cho `random.attacker.com → IP attacker` với TTL cao; mỗi lần guess thành công, poison mở rộng wildcard cho cả zone. **Mitigation:** source port randomization (2008), **0x20 randomization** (query name mixed case, response phải lặp lại đúng — RFC 5452), DNSSEC (ký — không đoán được).

**DNSSEC (RFC 4033–4035):**

- **RRSIG:** ký cả **RRset** (tất cả record cùng tên+type) tại authoritative zone. Client verify bằng **DNSKEY** của zone.
- **DS (Delegation Signer):** record ở **parent zone** trỏ tới DNSKEY của child zone → chain niềm tin từ root xuống zone.
- **DNSKEY:** public key ký RRSIG; phân KSK (key signing, ký DS) và ZSK (zone signing, ký RRSIG).
- **NSEC/NSEC3:** chứng minh "record này KHÔNG tồn tại" (chống forgery của NXDOMAIN). NSEC3 hash tên để chống zone walking (vẫn leak timing — NSEC5 đang nghiên cứu).

**Adoption thực tế:** theo các báo cáo ICANN/Cloudflare, khoảng **~30% domains** ký DNSSEC (số liệu minh hoạ, thay đổi theo thời điểm) — phần lớn web traffic không dùng DNSSEC; DoH/DoT là hướng thay thế thực dụng hơn cho privacy.

### 5.7 mDNS / DoH / DoT

- **mDNS (5353):** multicast trong LAN, `hostname.local` — không đi Internet.
- **DoT (DNS over TLS, port 853):** mã hoá DNS, giữ framing DNS gốc → **vẫn debuggable** (decrypt bằng key).
- **DoH (DNS over HTTPS, port 443):** chạy như HTTPS bình thường → privacy tốt, **bypass captive portal** và DNS hijack của ISP; trade-off: traffic lẫn với web, khó inspect bằng tool network truyền thống (Wireshark thấy TLS chung), harder to block/allow per-domain bằng firewall.

### 5.8 SACK (Selective ACK) — cơ chế block & scoreboard (RFC 2018, 6675)

**Vấn đề của cumulative ACK thuần:** ACK chỉ báo "đã nhận liên tục tới byte X". Giả sử sender gửi seq 1000–5000, segment 3000–3999 bị loss nhưng 4000–4999 đã đến nơi: receiver vẫn trả `ACK = 3000` (chỉ xác nhận tới trước hole) — sender **không biết** 4000–4999 đã nằm trong buffer receiver, nên retransmit cả dải sau hole (NewReno) hoặc chờ RTO.

**SACK option:** receiver đính kèm vào ACK danh sách các block `[left, right)` — dải byte đã nhận **không liên tục** với cumulative ACK:

```
Gửi: seq 1000–5000 (5 segment), mất segment 3000–3999
Receiver đã nhận 1000–2999 và 4000–4999:
  ACK = 3000            (cumulative — chỉ tới trước hole)
  SACK blocks: [4000, 5000)
Sender suy ra: chỉ thiếu 3000–3999 → retransmit đúng 1 segment
```

**Scoreboard (RFC 6675):** sender duy trì bảng các range đã được SACK, và:
- **3 duplicate ACK kèm SACK info** → retransmit **ngay segment đầu tiên bị thiếu**, không phải cả dải.
- Trong Fast Recovery, sender theo dõi **`pipe`** (ước tính byte còn in-flight) thay vì cwnd tuyệt đối — cwnd phình theo byte đã SACK, thu về khi recovery xong.
- Số block tối đa mỗi ACK: **thường 3–4 block** (TCP option giới hạn 40 bytes, mỗi block 8 bytes; trừ khi có timestamp option chiếm chỗ).
- **DSACK (RFC 2883):** receiver báo block nhận trùng (retransmit thừa) → sender phát hiện **spurious retransmit**, không giảm ssthresh oan.

**Quan sát thực tế:**
- `tcpdump -nn 'tcp[tcpflags] & tcp-sack != 0'` hoặc Wireshark filter `tcp.options.sack`.
- `ss -ti` → field `sacked:N` (byte xác nhận qua SACK) cùng `retrans:`.
- Linux hiện đại dùng **RACK (RFC 8985)** + TLP để phát hiện mất gói theo timestamp, nhưng vẫn cần **SACK scoreboard** làm input — SACK là dữ liệu, RACK là policy.

**Liên hệ PART 5.3:** không có SACK, một loss giữa chừng khiến recovery kéo dài (mỗi RTT chỉ bù được một phần); với SACK, 1 hole = 1 retransmit. Đây là lý do `tcp_sack=1` là mặc định Linux và vì sao "3 dup ACK → fast retransmit" trên thực tế đi kèm SACK blocks.

### 5.9 QUIC vs TCP+TLS: handshake, migration, 0-RTT, HOL (RFC 9000, 9001, 9002)

**QUIC là gì:** transport mới chạy trên **UDP**, tích hợp **TLS 1.3 bắt buộc** (không có chế độ plaintext) — crypto handshake gộp vào chính transport handshake. Dùng cho **HTTP/3**.

**So sánh handshake (sequence):**

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    Note over C,S: Đường 1 — TCP + TLS 1.3 (cold: 2 RTT)
    C->>S: SYN
    S->>C: SYN-ACK
    C->>S: ACK — TCP established (1 RTT)
    C->>S: ClientHello (key_share)
    S->>C: ServerHello + Certificate + Finished
    C->>S: Finished — TLS ready (tổng 2 RTT)
    Note over C,S: Đường 2 — QUIC + TLS 1.3 (cold: 1 RTT)
    C->>S: QUIC Initial: ClientHello (mã hoá)
    S->>C: Initial + Handshake: ServerHello, Cert, Finished
    C->>S: Handshake Finished — ready (1 RTT)
    Note over C,S: Resumption QUIC: 0-RTT early data; đổi IP: connection migration bằng CID
```

**Bảng so sánh:**

| | TCP + TLS 1.3 | QUIC |
|---|---|---|
| Cold handshake | 1 RTT TCP + 1 RTT TLS = **2 RTT** | **1 RTT** (Initial packet mang ClientHello) |
| Resumption | TCP 1 RTT + TLS 0-RTT = 1 RTT | **0-RTT** early data (cùng replay risk như TLS 0-RTT) |
| Connection nhận diện bằng | **4-tuple** (srcIP, srcPort, dstIP, dstPort) | **Connection ID (CID)** — độc lập với IP/port |
| Đổi mạng (WiFi→4G) | 4-tuple đổi → connection chết → **re-handshake** | CID giữ nguyên → **connection migration**, không handshake lại |
| Head-of-line blocking | TCP là byte-stream: 1 packet loss → **mọi stream bị chặn** (kể cả HTTP/2) | **Per-stream**: loss stream A không chặn stream B (chỉ stream A chờ) |
| Quan sát | `ss -ti`, tcpdump TCP header rõ | phần lớn header **mã hoá** → khó inspect, tooling ít hơn |

**0-RTT trade-off (giống PART 8 #7):** QUIC 0-RTT early data cũng **replayable** — chỉ an toàn cho idempotent request (GET/HEAD); policy: cấm 0-RTT cho mutating API.

**Head-of-line blocking chi tiết:**
- **TCP-level HOL:** TCP guarantee byte-stream in-order → packet loss trì hoãn mọi byte đến sau, kể cả byte thuộc stream khác. HTTP/2 multiplex nhiều stream nhưng vẫn chung 1 TCP → 1 loss block tất cả (đúng triệu chứng Lesson 59).
- **QUIC-level:** mỗi stream có frame riêng, loss recovery per-packet, receiver vẫn deliver byte stream B cho app khi stream A còn thiếu. HOL chỉ còn **trong cùng stream** (bắt buộc — app cần in-order trong stream).

**Khi nào chọn QUIC:**

| Chọn QUIC/HTTP-3 khi | Giữ TCP+TLS khi |
|---|---|
| User mobile/roaming (migration cứu connection) | Corporate middlebox/firewall **chặn UDP/443** |
| Page nhiều request song song (1 loss không nên block tất cả) | Internal service đơn giản, loss thấp, đã tune BBR/SACK |
| Lossy link (satellite, mobile) — HOL + recovery nghiêm trọng | Cần debug bằng tool TCP truyền thống (`ss -ti`, tcpdump) |
| Bị middlebox TCP interference (PART 7 Case 4) | Chưa có telemetry QUIC (packet-type counters, metric sẵn) |

**Chi phí QUIC:** chạy ở **userspace** (kernel TCP offload không áp dụng) → CPU cao hơn ở throughput ngang nhau; UDP có thể bị QoS throttle; deployment phức tạp hơn (0-RTT replay, key update).

---

### 5.10 Post-quantum TLS readiness: hybrid X25519Kyber768 (ML-KEM) & vì sao phải migrate sớm

**Vấn đề:** máy tính lượng tử chạy đủ lớn (thuật toán Shor) sẽ phá vỡ **ECDH/ECDSA/RSA** — nền tảng của mọi key exchange và chữ ký trong TLS 1.3 hiện tại. Khi đó, attacker **không cần giải session ngay**: họ ghi (harvest) traffic mã hoá hôm nay và giải nó **sau này** khi có máy tính lượng tử — gọi là **"harvest-now-decrypt-later" (HNDL)**. Hệ quả: dữ liệu có vòng đời bảo mật dài hơn thời gian đến ngày "quantum-ready" (bí mật thương mại, hồ sơ y tế, dữ liệu quốc gia) **đã bị lộ từ hôm ghi**, kể cả khi TLS đang "xanh" ở thời điểm ghi.

**Giải pháp hiện tại — hybrid key exchange:**
- **X25519Kyber768** (IETF draft, nay là **ML-KEM-768** theo FIPS 203): mỗi bên gửi **hai key share** — classical X25519 *và* Kyber/ML-KEM — session key lấy từ **cả hai**. Attacker phải phá cả hai, không chỉ một → an toàn ngay cả khi một trong hai bị phá sau này.
- Đây là **hybrid** (không phải pure PQ): nếu Kyber có lỗ hổng không ngờ, lớp X25519 vẫn bảo vệ; ngược lại Shor không đụng được ML-KEM.
- Wire format: mở rộng `key_share` trong ClientHello/ServerHello; kích thước handshake lớn hơn nhiều (Kyber public key ~1.2 KB so với 32 B của X25519) → ảnh hưởng nhỏ tới handshake size, không đổi RTT.

**Timeline dự kiến (tham chiếu, có thể trôi):**

| Mốc | Diễn biến |
|---|---|
| 2024 | Chrome/BoringSSL thử nghiệm X25519Kyber768; Cloudflare, AWS ghi nhận hybrid PQ trong thực nghiệm |
| 2024–2025 | FIPS 203/204/205 chuẩn hoá ML-KEM/ML-DSA/SLH-DSA (NIST); IETF TLS hybrid key exchange tiến triển |
| 2025–2030 (ước tính) | Hỗ trợ PQ rộng rãi ở browser, CDN, LB; một số khu vực/ứng dụng bắt buộc cho dữ liệu nhạy cảm |
| Chưa có mốc chắc | Máy tính lượng tử đủ lớn phá 2048-bit RSA/ECDH — ước tính 10–20+ năm nữa, nhưng HNDL không chờ mốc đó |

**Khi nào doanh nghiệp cần quan tâm:**
- **Ngay bây giờ nếu:** dữ liệu phải bí mật >10–15 năm (y tế, pháp lý, quốc phòng, M&A), hoặc tuân thủ yêu cầu chuẩn hoá PQ sắp tới, hoặc hệ thống ký số/timestamp dài hạn (chữ ký ký hôm nay phải còn tin được sau này — PQ breaks *signing* lẫn *key exchange*).
- **Có thể theo dõi rồi migrate khi:** CDN/LB nhà cung cấp bật hybrid PQ làm mặc định (đa số chỉ cần bật flag), traffic nội bộ ngắn hạn, không có nghĩa vụ lưu trữ lâu dài.
- **Đầu tư cần làm sớm:** inventories (dữ liệu nào sống lâu), crypto agility (dễ đổi thuật toán mà không sửa toàn bộ code — abstract layer cho TLS config), nâng cấp TLS library/OpenSSL ≥3.x để sẵn sàng hybrid groups.

**Liên hệ PART 5.2 / 5.5:** PQ không đổi mô hình cert chain hay 1-RTT handshake — chỉ thay *thuật toán* dưới key_share; readiness là bài toán **lifecycle + inventory**, giống cert 90-day (PART 7 Case 2): chủ động trước sự cố.

---

## PART 6 – Visual Explanation (Mermaid)

### 6.1 Sequence diagram — TCP 3-way handshake + TLS 1.3

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: SYN (seq=x)
    S->>C: SYN-ACK (seq=y, ack=x+1)
    C->>S: ACK (ack=y+1)
    Note over C,S: TCP established (1 RTT)
    C->>S: ClientHello (key_share, ciphersuites)
    S->>C: ServerHello + EncryptedExtensions + Certificate + CertificateVerify + Finished
    C->>S: Finished
    Note over C,S: TLS 1.3 ready (1 RTT, total 2 RTT từ zero)
```

### 6.2 State diagram — TCP congestion

```mermaid
stateDiagram-v2
    [*] --> SlowStart: cwnd=IW(10)
    SlowStart --> CongestionAvoidance: cwnd >= ssthresh
    SlowStart --> FastRecovery: 3 dup ACK
    CongestionAvoidance --> FastRecovery: 3 dup ACK
    FastRecovery --> CongestionAvoidance: cwnd = ssthresh
    CongestionAvoidance --> Timeout: RTO
    Timeout --> SlowStart: cwnd=1, ssthresh=cwnd/2
```

### 6.3 Flowchart — Certificate chain verify

```mermaid
flowchart TD
    L[Leaf cert example.com] --> I[Intermediate: R3 Let's Encrypt]
    I --> R[Root: ISRG Root X1<br/>trusted store]
    R --> OK[Verify OK]
    L -.SAN mismatch.-> ERR1[hostname mismatch]
    I -.OCSP revoked.-> ERR2[certificate revoked]
    R -.not in store.-> ERR3[self-signed / untrusted]
```

### 6.4 Flowchart — DNS resolution journey + TTL

```mermaid
flowchart LR
    U[Stub resolver] --> C[Recursive resolver<br/>cache?]
    C -->|miss| RT[Root NS .]
    RT --> TLD[.com NS]
    TLD --> AU[example.com authoritative]
    AU -->|A + TTL=3600| C
    C -->|hit: TTL countdown| U
    C -.DNSSEC: verify RRSIG/DS.-> V[DNSKEY chain OK]
```

### 6.5 Chart — cwnd theo RTT

```mermaid
xychart-beta
    title "cwnd theo RTT (mô phỏng minh hoạ: IW=10, ssthresh=64, loss ở RTT=8)"
    x-axis "RTT" [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    y-axis "cwnd (packet)" 0 --> 70
    bar [10, 20, 40, 64, 65, 66, 67, 68, 34, 35, 36, 37]
```

*(Giá trị minh hoạ theo mô hình RFC 5681; loss ở RTT=8: cwnd 68 → 34 = ssthresh sau Fast Recovery — khớp bảng ở PART 5.3 và output Code 4.)*

---

## PART 7 – Real-World Engineering

### Case 1 — Cloudflare & BBR

Cloudflare deploy **BBR** thay CUBIC trên nhiều PoP → throughput cải thiện đáng kể trên đường truyền xa/lossy (ví dụ: Africa, Nam Mỹ, satellite). **Lesson:** mất gói không phải lúc nào cũng = congestion. Với CUBIC, một link 2% loss do nhiễu làm throughput sụt mạnh; BBR vẫn ước đúng bottleneck bandwidth và giữ throughput. Đây là lý do PART 4 nhấn mạnh "phản ứng với mất gói như tín hiệu mất tải" — nhưng tín hiệu đó **có thể sai** khi loss do link error.

### Case 2 — Let's Encrypt & 90-day cert

LE cấp cert **90 ngày** + automation (**ACME**, certbot, cert-manager) thay cho cert 1–2 năm thủ công. **Trade-off:** luân chuyển key **giảm window private key leak** (key bị đánh cắp chỉ còn giá trị vài tháng thay vì vài năm) và ép automation — nhưng **mọi thứ phải auto-renew trước 30% lifetime**, không thì tự hại mình.

**Incident mẫu:** Stack Exchange 2010, 2012 — **cert hết hạn** → toàn bộ site down hàng giờ. Đây là failure mode "renewal hỏng" (xem Lab/Assessment câu 9): monitoring expiry 14/7/1 ngày là bắt buộc.

### Case 3 — DNS incidents

- **Facebook/Oct 2021:** BGP route bị withdraw (do config sai) → DNS servers không trả lời được → **~6 giờ down** toàn bộ Facebook, Instagram, WhatsApp. Lesson: DNS sống nhờ BGP (RPKI) — correlated failure giữa tầng routing và tầng name resolution.
- **Kaminsky 2008:** cache poisoning toàn cục → cảnh báo toàn ngành về source port randomization.
- **DNSSEC adoption thấp** (~30% domains) → phần lớn Internet vẫn tin recursive resolver + UDP không ký. DoH/DoT là mitigation thực dụng cho privacy, không thay thế authenticity của DNSSEC.

### Case 4 — TCP middlebox & gRPC (liên kết Lesson 59)

gRPC chạy HTTP/2 trên TLS trên TCP: **multiplexing nhiều stream trên 1 TCP connection** → **1 packet loss = head-of-line blocking cả request stream** — TCP phải retransmit trước khi HTTP/2 biết byte nào mất; trong khi đó stream không bị loss cũng bị "chặn" chờ. Bài 59 đã thấy triệu chứng; bài này giải thích nguyên nhân tầng.

**Giải pháp:** **HTTP/3 (QUIC)** — loss của stream A không chặn stream B (QUIC có per-stream flow control + retransmit ở tầng stream). Đây là preview cho "network-aware design": chọn transport theo failure mode, không theo trend.

### Case 5 — TIME_WAIT exhaust

Server mở **nghìn connection/ngày** (client-initiated short connections) → TIME_WAIT đầy ephemeral ports (Linux ~28k port/IP) → không mở connection mới được (`cannot assign requested address`). **Mitigation:** (a) HTTP **keep-alive / connection reuse** (giảm connection mới — giải pháp đúng về bản chất); (b) `SO_REUSEADDR` (Linux) cho phép bind port nhanh hơn nhưng **không xóa lý do tồn tại TIME_WAIT**; (c) client không reconnect ngay cùng 4-tuple. TIME_WAIT là **bình thường**, đếm nó rồi kết luận "leak" là đọc sai tầng.

---

## PART 8 – Failure Scenarios

1. **SYN flood:** attacker gửi SYN hàng loạt không bao giờ ACK → SYN queue đầy → **client thật không kết nối được** (dịch vụ có vẻ "up" nhưng không nhận connection). **Mitigation:** SYN cookies (`net.ipv4.tcp_syncookies=1` — bật mặc định Linux), tăng syn backlog, SYN proxy ở edge.

2. **TCP timeout giả định sai:** RTO = SRTT + 4×RTTVAR (Karn, Jacobson). RTO quá nhỏ → **spurious retransmit** (gửi lại không cần thiết, làm mất bandwidth, confuse receiver); RTO quá lớn → recovery chậm (mỗi timeout mất ≥1s). Trên đường RTT biến động mạnh (mobile), RTO ban đầu thường 1s, backoff nhân 2 mỗi lần fail.

3. **TLS: clock skew + expired cert:** client từ chối với `SSL_CERT_EXPIRED` / `certificate has expired`; **SAN mismatch** khi truy cập bằng IP thay hostname (cert cấp cho `example.com`, không có `IP:...`) — lỗi kinh điển khi gọi internal service bằng IP. Clock skew: server tin lệch giờ khiến notBefore/notAfter tính sai.

4. **Intermediate CA bị compromise (DigiNotar 2011):** attacker cấp cert rogue cho `*.google.com` → MITM Gmail tại Iran. Browser phải **remove DigiNotar khỏi trust store** — ảnh hưởng hàng triệu site dùng chain của họ. Lesson cấu trúc: short-lived cert + đa dạng CA + CT monitoring giảm blast radius, không patch "sửa DigiNotar".

5. **DNS TTL quá dài khi migrate:** đổi IP server mới nhưng cache cũ sống 24h → **nửa traffic đi server cũ** (nếu server cũ tắt → fail; nếu còn → split-brain). **Pre-lowering:** hạ TTL zone xuống 60–300s **trước migration 24–48h** (bằng TTL cũ), đợi hết cache cũ, rồi đổi IP. Quên bước này là incident kinh điển của mọi team infra.

6. **DNS cache poisoning / Kaminsky:** attacker đoán transaction ID + source port, trả fake response trước server thật → cache của recursive resolver chứa IP attacker cho mọi subdomain của victim zone. **Mitigation:** 0x20, port randomization, **DNSSEC** (không ký được = không tin).

7. **0-RTT TLS replay:** attacker capture ClientHello 0-RTT rồi replay → thực hiện lại request. **GET/HEAD idempotent ok; POST tạo đơn, transfer tiền — KHÔNG.** Policy: chỉ 0-RTT cho safe methods; server có thể dùng anti-replay cache nhưng phức tạp — nhiều team **cấm 0-RTT cho mutating API**.

8. **Bufferbloat:** router buffer lớn + CUBIC (luôn cố lấp buffer) → **RTT phình** (ping 500ms dù bandwidth đầy). Biểu hiện: tải file lớn trong khi call video → video giật. **Mitigation:** BBR (không lấp buffer), fq/codel qdisc, AQM. Đây là lý do "bandwidth đầy nhưng ping cao" — đọc sai tầng (cho là app) thì không fix được.

---

## PART 9 – Engineering Trade-offs

| Quyết định | Lựa chọn A | Lựa chọn B | Khi nào chọn |
|---|---|---|---|
| Congestion control | CUBIC (mặc định Linux) | BBR | BBR: đường xa, mất gói không do over-load; CUBIC: tương thích, đơn giản, loss-based truyền thống |
| TLS handshake | TLS 1.2 (2-RTT) | TLS 1.3 (1-RTT, 0-RTT resumption) | 0-RTT chỉ cho idempotent request; TLS 1.3 là mặc định mới |
| Cert lifetime | 1 năm+ | 90 ngày (LE) + automation | Luôn 90d khi có automation; key leak window ngắn |
| DNS TTL | TTL cao (24h) | TTL thấp (60s) | TTL thấp: đổi IP nhanh, giảm stale; cao: giảm query load khi ổn định |
| DNS transport | UDP/53 | DoH (HTTPS) | DoH: privacy, bypass captive portal; UDP: debuggable, nhẹ |
| Trust anchor | Web PKI (browser/OS store) | Private PKI (mTLS internal) | Internal service-to-service: private CA + mTLS (liên kết lesson mTLS) |
| Connection reuse | 1 conn/request | HTTP keep-alive / multiplex | Multiplex (HTTP/2) cần cân nhắc head-of-line blocking → HTTP/3 |
| TIME_WAIT | Giữ 2×MSL | SO_REUSEADDR skip | Giữ mặc định; skip chỉ khi client-initiated & đã xác minh không nhiễu |

---

## PART 10 – Hands-on Labs

### Lab 1 — Bóc gói & phân tích handshake + certificate chain (30–40 phút)

**Dụng cụ:** `tcpdump`/`tshark`, `openssl s_client`, `dig`. Lưu ý: `tcpdump` cần **quý root** (`sudo`); nếu không có quyền, dùng `tshark` với Wireshark UI hoặc bỏ qua bước capture và làm phần openssl/dig.

**Bước:**

1. Capture 3-way handshake của `curl https://example.com`:
   ```bash
   sudo tcpdump -i any -nn 'port 443' -c 10 -w /tmp/tls.pcap
   # terminal khác:
   curl -v https://example.com
   # đọc pcap:
   sudo tcpdump -r /tmp/tls.pcap -nn
   ```
2. Trích certificate chain:
   ```bash
   echo | openssl s_client -connect example.com:443 -servername example.com -showcerts 2>/dev/null > /tmp/chain.pem
   # tách leaf, verify:
   openssl x509 -in /tmp/chain.pem -noout -subject -issuer -dates
   openssl verify -CAfile /etc/ssl/certs/ca-certificates.crt <(awk '/BEGIN CERTIFICATE/,/END CERTIFICATE/{print; if(++n==1) exit}' /tmp/chain.pem)
   ```
3. Đo số RTT handshake: tcpdump timestamps (packet SYN → packet Finished của client).
4. Truy vết DNS: `dig +trace example.com A` — vẽ timeline query.

**Acceptance criteria:**

- (a) Chỉ ra đúng **3 packets SYN / SYN-ACK / ACK** với seq/ack khớp nhau (ack = seq+1).
- (b) Liệt kê đúng **leaf + ≥1 intermediate**, giải thích ai ký ai (intermediate ký leaf, root ký intermediate, root nằm ở trust store).
- (c) Báo được **TLS version + cipher suite** (từ `openssl s_client` output: `Protocol : TLSv1.3`, `Cipher : TLS_AES_256_GCM_SHA384`).
- (d) Truy vết DNS tối thiểu **3 cấp** (root → TLD → authoritative).

### Lab 2 — Mô phỏng & quan sát TCP Congestion Control (40–50 phút)

**Dụng cụ:** Python (mô phỏng — **không cần root**); và nếu có quyền root: `tc netem` + `iperf3` hoặc `ss -ti`.

**Starter code:** `tcp_cc_sim.py` ở PART 3 (chạy `python3 tcp_cc_sim.py`).

**Bước:**

1. Chạy `tcp_cc_sim.py`, in bảng cwnd/RTT.
2. Giải thích epoch: Slow Start (exponential) → CA (linear) → loss → halving → CA lại.
3. **(Bonus, cần root):** tạo loss giả lập rồi đo:
   ```bash
   sudo tc qdisc add dev lo root netem loss 5%
   iperf3 -s   # terminal A
   iperf3 -c localhost -t 10   # terminal B
   # quan sát:
   ss -ti dst 127.0.0.1 | head   # retrans, cwnd, rtt
   # so sánh loss 0% (qdisc del) vs 5% vs 10%
   sudo tc qdisc del dev lo root   # dọn dẹp sau khi thử xong
   ```
4. So sánh throughput 3 kịch bản loss.

**Acceptance criteria:**

- (a) Bảng cwnd đúng mô hình **exponential-then-linear**; ssthresh sau loss = **half** cwnd trước loss.
- (b) Dự đoán được throughput tối đa ≈ **cwnd/RTT** (ví dụ tính Mbit/s từ cwnd packet × MSS × 8 / RTT).
- (c) **(Bonus)** Ghi được số throughput 3 kịch bản loss và giải thích tại sao loss cao làm CUBIC sụt giảm mạnh hơn BBR (ý niệm: loss-based vs model-based).

### Lab 3 (tuỳ chọn, 20 phút) — DNS TTL & migration drill

**Bước:** hạ TTL zone xuống 60s (hoặc dùng zone bạn kiểm soát / mock bằng local resolver), đổi IP (hoặc mock record), đo thời gian cache hết hạn bằng `dig` lặp lại mỗi 10s; ghi lại **TTL countdown** (3600 → 3590 → ... → 0 → record mới).

**Acceptance:** ghi được dòng thời gian cache hết hạn; giải thích tại sao phải hạ TTL **trước** migration 24–48h (không phải sau).

---

## PART 11 – Staff Engineer Perspective

### Senior Engineer — làm đúng tầng, đọc đúng bằng chứng

Khi một endpoint chậm, Senior **không "thử restart"** mà thu thập bằng chứng theo tầng, theo đúng thứ tự từ ngoài vào trong: `dig` cho DNS latency, `tcpdump -ttt` cho handshake RTT, `openssl s_client -time` cho TLS handshake time, `ss -ti` cho retrans/cwnd/rtt, application logs cho business latency. Senior biết **TIME_WAIT là bình thường** (không phải leak — hiểu 2×MSL ở PART 5), biết certificate phải **verify SAN chứ không chỉ issuer** (issuer đúng vẫn có thể hostname mismatch), và trước khi "tune congestion control" phải **xác nhận mất gói là do queue (congestion) hay do link lỗi** — chọn CUBIC hay BBR là quyết định có bằng chứng (tcpdump + loss pattern), không phải trend. Senior cũng là người đầu tiên **hạ TTL trước migration** và **bật SYN cookies** trên edge. Kỹ năng cốt lõi: mỗi câu trả lời kèm "tôi đo bằng gì".

### Staff Engineer — thiết kế hệ thống chịu lỗi cross-layer

Staff nhìn ra bài toán **vượt một connection**: ví dụ gRPC (Lesson 59) multiplex trên 1 TCP → 1 packet loss block nhiều RPC. Staff chủ động chọn giữa **retry budget + hedging** (không retry blind — retry budget chặn thundering herd), đặt **deadline nhỏ hơn client timeout** (để server fail fast thay vì gateway timeout trước), và cân nhắc chuyển workload nhạy latency sang **QUIC/HTTP-3** hoặc tách connection pool theo **failure domain**. Staff định nghĩa **SLO theo tầng** — ví dụ: DNS p99 < 10ms, TLS handshake < 100ms, handshake failure rate < 0.01% — để incident được **phân loại tự động** thay vì 30 phút tranh luận "lỗi DNS hay lỗi app" (đúng bài toán PART 2). Staff cũng chuẩn hoá **certificate lifecycle**: auto-renew trước 30% lifetime, monitoring expiry 14/7/1 ngày, và bắt buộc **Certificate Transparency monitoring** để phát hiện cert rogue được cấp cho tên miền của mình — đây là lớp phòng vệ mà DigiNotar (PART 7) cho thấy không có CT thì không phát hiện được.

### Principal Engineer — định hình chiến lược hạ tầng & rủi ro hệ thống

Principal đặt câu hỏi ở **cấp tổ chức**, không cấp ticket: *"Chúng ta tự làm PKI hay dùng public Web PKI?"* — private PKI cho internal mTLS kiểm soát được nhưng tự chịu trách nhiệm root key air-gap, rotation, incident response; Web PKI ủy thác cho hàng chục CA. *"Risk của 0-RTT TLS với non-idempotent API là gì — chấp nhận hay cấm?"* — Principal biến câu hỏi thành **policy** (cấm 0-RTT cho mutating API trong toàn công ty) thay vì để từng team tự quyết. *"DNSSEC có đáng đầu tư khi adoption thấp, hay chọn DoH + DNS monitoring?"* — Principal cân bằng chi phí vận hành DNSSEC (signing infrastructure, key ceremony, break DNS khi sai) với rủi ro cache poisoning thực tế.

Principal **quantifies rủi ro bằng con số**: DigiNotar cho thấy một intermediate CA compromise ảnh hưởng toàn bộ trust chain → nên **đa dạng hoá CA và short-lived cert** làm **mitigation cấu trúc**, không phải patch từng incident. Principal cũng quyết định **policy congestion control toàn fleet** (BBR ở edge gateway phục vụ user cuối, CUBIC nội bộ datacenter vì loss-based đã đủ và tránh surprise), cân nhắc **bufferbloat** ảnh hưởng UX toàn cầu (video call nội bộ giật do tải file — cần AQM/fq-codel ở switch edge), và viết **design review checklist**: mọi proposal distributed system phải nêu rõ **failure mode ở từng tầng TCP/TLS/DNS**, **cơ chế detect** (metric/log nào), và **blast radius** nếu từng tầng fail đồng thời (**correlated failure** — Facebook 2021 là BGP+DNS, không phải hai incident riêng). Nguyên tắc xuyên suốt: Senior đo tầng của mình, Staff thiết kế cross-layer, Principal định hình chiến lược & policy toàn tổ chức.

---

## PART 12 – Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

1. TCP 3-way handshake dùng mục đích chính nào?
   A. Trao đổi window size duy nhất
   B. Đồng bộ sequence number hai chiều + tránh kết nối cũ gửi dữ liệu thừa
   C. Mã hoá kênh truyền
   D. Phân giải tên miền

2. Sau Fast Retransmit (3 duplicate ACK), cwnd được đặt gần bằng:
   A. 1 MSS
   B. ssthresh (½ giá trị trước loss)
   C. IW ban đầu
   D. 0

3. Khi verify certificate chain, SAN (Subject Alternative Name) được dùng để:
   A. Xác định CA cấp chứng chỉ
   B. Đảm bảo hostname khớp với chứng chỉ
   C. Tính thời hạn hết hạn
   D. Mã hoá session key

4. TTL của record DNS càng lớn thì:
   A. Client luôn query authoritative mỗi lần
   B. Dữ liệu cache sống lâu hơn, khả năng dùng IP cũ sau khi đổi cao hơn
   C. DNSSEC tự động bật
   D. Response luôn đi qua TCP

5. DNSSEC RRSIG ký ở đâu?
   A. Ký từng gói UDP khi gửi
   B. Ký cả RRset tại authoritative zone, client verify bằng DNSKEY/DS chain
   C. Ký bởi recursive resolver
   D. Ký bằng TLS session key

### 3 câu ngắn (trả lời 3–5 câu)

6. Vì sao TIME_WAIT tồn tại 2×MSL thay vì đóng ngay khi FIN exchange xong?

7. Phân biệt sự mất gói do congestion (cần giảm cwnd) và do link error (BBR không phản ứng mạnh) — hệ quả gì khi chọn thuật toán CC?

8. Khi migrate service sang IP mới, tại sao phải hạ TTL trước 24–48h và hạ bao nhiêu là hợp lý?

### 2 câu mở (phân tích)

9. Thiết kế kế hoạch rotate certificate 90-day cho hệ thống có 200 service internal: ai làm renewal, ai verify, fail khi renewal hỏng xử lý thế nào, và liên hệ mTLS trust anchor?

10. Một hệ thống có symptoms: `dig` 5ms nhưng curl timeout 30s, `ss -ti` thấy `retrans 12 rtt 50ms` và cwnd=4. Phân tích theo tầng, giả thuyết root cause, và 3 bằng chứng bạn sẽ thu thập tiếp theo để xác nhận.

### 2 câu về Post-quantum TLS (PART 5.10)

11. Vì sao hybrid key exchange X25519Kyber768 (ML-KEM) an toàn hơn pure ML-KEM khi một trong hai lớp bị phát hiện lỗ hổng — và "harvest-now-decrypt-later" đe doạ loại dữ liệu nào?

12. Một ngân hàng có dữ liệu giao dịch phải bí mật 20 năm. Theo PART 5.10, họ cần hành động gì *ngay bây giờ* thay vì chờ máy tính lượng tử xuất hiện?

---

## PART 13 – Flashcards

1. **Q:** 3-way handshake gồm 3 packet nào và mỗi packet đồng bộ gì?
   **A:** SYN (client ISN), SYN-ACK (server ISN + ack client), ACK (ack server) — đồng bộ ISN hai chiều.

2. **Q:** Slow Start kết thúc khi nào?
   **A:** cwnd ≥ ssthresh, hoặc chạm timeout/duplicate ACK.

3. **Q:** Fast Recovery được kích hoạt bởi tín hiệu gì?
   **A:** 3 duplicate ACK (mất gói nhưng ACK vẫn về → không cần chờ RTO).

4. **Q:** Leaf cert signed bởi ai, root cert lấy từ đâu?
   **A:** Intermediate CA ký leaf; root nằm trong trust store của client (OS/browser), root tự ký (self-signed).

5. **Q:** Kaminsky attack khai thác lỗ hổng nào của DNS?
   **A:** Dự đoán transaction ID/source port của query → inject fake response vào cache (mitigate: 0x20, port randomization, DNSSEC).

6. **Q:** TLS 1.3 khác TLS 1.2 ở số RTT handshake?
   **A:** TLS 1.3: 1-RTT full handshake (0-RTT resumption); TLS 1.2: 2-RTT.

7. **Q:** Tại sao 0-RTT TLS có replay risk?
   **A:** Early data không bị bảo vệ chống replay — chỉ an toàn với idempotent request.

8. **Q:** CUBIC và BBR khác nhau ở tín hiệu nào để tăng cwnd?
   **A:** CUBIC phản ứng theo mất gói (loss-based); BBR ước bandwidth/RTT của bottleneck (model-based).

---

## PART 14 – Summary & Completion Criteria

### Tóm tắt 30 giây

**TCP** cung cấp tin cậy + kiểm soát nghẽn (SYN handshake, cwnd, CUBIC/BBR); **TLS** cung cấp identity + bảo mật (certificate chain X.509, handshake 1-RTT TLS1.3); **DNS** phân giải tên miền có phân cấp + cache TTL + DNSSEC chống poisoning. Ba tầng cùng trả lời: **"gói đi đâu, nói chuyện với ai, tên gọi trỏ tới đâu"** — mỗi tầng có tín hiệu thất bại riêng mà kỹ sư phải đọc được.

### Completion checklist (đánh dấu localStorage)

- [ ] Mô tả được 3-way handshake với seq/ack chính xác
- [ ] Tính được cwnd sau 1 epoch Slow Start và sau 1 loss
- [ ] Truy vết được certificate chain và verify SAN
- [ ] Giải thích được TTL, khi nào hạ TTL trước migration
- [ ] Phân biệt được CUBIC vs BBR và chọn được cái nào cho scenario cụ thể
- [ ] Hoàn thành Lab 1 và Lab 2 với acceptance criteria
- [ ] Trả lời được 5+3+2 câu assessment (tự chấm, không đáp án)
- [ ] Đọc thuộc ≥5 flashcard

### Mermaid sơ đồ tổng kết

```mermaid
flowchart TD
    App[gRPC/HTTP app<br/>Lesson 59] --> TLS[TLS 1.3<br/>identity + confidentiality<br/>cert chain verify]
    TLS --> TCP[TCP<br/>reliability + congestion control<br/>cwnd, CUBIC/BBR]
    TCP --> IP[IP / physical]
    App -.name resolution.-> DNS[DNS<br/>hierarchical cache, TTL, DNSSEC]
    DNS -.A/AAAA record.-> TCP
```

### Ghi chú kỹ thuật & nguồn

- Prism.js khi làm HTML: `bash`, `python`, `mermaid` (CDN `mermaid@10`); output `openssl` là plain text.
- Mọi lệnh chạy được trên Linux/macOS; `sudo tcpdump`/`tc netem` cần quyền root — alternative không root: Lab mô phỏng Python (PART 3 Code 4).
- Số liệu congestion (IW=10, MSS=1460, ssthresh) là giá trị **minh hoạ tiêu chuẩn RFC 6928 (IW), RFC 5681 (CA algorithms), RFC 6582 (NewReno fast recovery)** — ghi rõ "mô phỏng minh hoạ" nếu không đo thực.
- **Nguồn RFC trích trong bài:** RFC 793 / 9293 (TCP), RFC 5681 (congestion control), RFC 6582 (fast recovery), RFC 6928 (IW=10), RFC 4987 (SYN cookies), RFC 8446 (TLS 1.3), RFC 6066 (SNI), RFC 1035 (DNS), RFC 2308 (negative caching), RFC 4033–4035 (DNSSEC), RFC 5452 (0x20), RFC 8482 (minimal responses), RFC 8659 (CAA), RFC 5246 (TLS 1.2, lịch sử).

### Liên hệ bài trước & bài sau

- **Bài 59 (gRPC and Protobuf):** gRPC = business logic + serialization, chạy trên HTTP/2 → TLS → TCP. Bài này giải thích 3 tầng dưới: vì sao handshake tốn 2 RTT, vì sao 1 packet loss chặn nhiều stream, vì sao cert sai làm gRPC `UNAVAILABLE`.
- **Bài 61 (Testing Strategies):** các tín hiệu lỗi theo tầng (PART 2) trở thành mục tiêu fault-injection test: test DNS timeout riêng, test TLS expired cert riêng, test TCP retransmit dưới netem riêng — mỗi tầng một test, đúng như mỗi tầng một cơ chế chống thất bại (First Principles #5).
