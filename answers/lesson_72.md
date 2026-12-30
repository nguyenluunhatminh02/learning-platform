# Answer Key – Lesson 72: Advanced Concurrency — Lock-free Algorithms, Actor Model, Virtual Threads, Reactive Backpressure

**Stage 05 | Module: Advanced Backend | Lesson 72**
**Nguồn:** `lessons/stage-05/lesson_72.html`
**Ngày tạo:** 2026-12-23
**Mục đích:** Đáp án tham khảo cho PART 12 (11 câu) + gợi ý/rubric PART 10 (3 labs) + thời gian dự kiến
**Lưu ý:** KHÔNG sửa HTML — file này chỉ là answer key đi kèm.

---

## PHẦN 1: ĐÁP ÁN PART 12 – KNOWLEDGE ASSESSMENT (11 câu)

### A. Trắc nghiệm (5 câu, chọn 1)

#### Câu 1 (C1): Lock-free algorithm guarantee:

**Đáp án: B. Ít nhất 1 thread luôn make progress**

**Giải thích:**
- **Lock-free = system-wide progress:** trong mọi trường hợp, luôn có ≥1 thread hoàn thành bước tiếp theo của nó — không thread nào "giữ" resource cả nên không thể deadlock (PART 4.1).
- A sai: "mỗi thread hoàn thành trong bounded steps" là định nghĩa của **wait-free** — mạnh hơn lock-free; hầu hết production code (Java `Atomic*`, C++ `std::atomic`) là lock-free chứ không phải wait-free (PART 4.1 Key insight).
- C sai: lock-free không loại bỏ data race — nó loại bỏ *deadlock*; correctness vẫn phụ thuộc vào thiết kế algorithm (ABA, memory reclamation vẫn là bug — PART 5.1).
- D sai: lock-free chỉ thắng khi **contension cao** trên cùng data structure; với contention thấp, CAS loop retry overhead có thể chậm hơn synchronized đơn giản (đây là lý do decision matrix PART 9.2 nói "chỉ khi profile chứng minh").

---

#### Câu 2 (C2): Actor Model tránh deadlock bằng cách:

**Đáp án: B. Không cho phép shared state giữa các actors**

**Giải thích:**
- Deadlock cần **circular wait** trên shared resources. Actor Model: mỗi actor có **private state**, communicate qua async message passing → không có shared state → không có lock → không có circular wait (PART 4.2: "No shared state = no locks = no deadlocks").
- A sai: timeout cho message chỉ là fault-handling, không ngăn deadlock (và timeout không thuộc cốt lõi của actor model).
- C sai: lock ordering là kỹ thuật *giảm xác suất* deadlock trong shared-state model (PART 4.1); actor không dùng lock nên không cần.
- D sai: deadlock detection/recovery là cách chữa *sau khi* deadlock xảy ra — actor **phòng ngừa** bằng cách loại bỏ cấu trúc gây ra nó.
- Số liệu case study PART 11 Attempt 3: actor model (Akka) → 80K TPS, **no deadlocks** vì transfer giữa 2 actors = message chain, mỗi actor xử lý tuần tự.

---

#### Câu 3 (C3): Virtual threads phù hợp nhất cho:

**Đáp án: B. I/O-bound workloads**

**Giải thích:**
- Virtual thread: khi gặp blocking I/O → capture continuation → unmount khỏi carrier → carrier chạy VT khác. **10.000 VT chờ HTTP consume ~0 OS threads** thay vì 10.000 OS threads (10GB stack) (PART 4.3, Code 3: 10K requests — VT ~2.3s vs pool 200 ~18.7s).
- A sai: CPU-bound work **không faster** — VT vẫn cần đúng bằng ấy CPU time; không có gì để yield (PART 4.3 Key insight, C7 bên dưới).
- C sai: real-time systems cần deadline deterministic — VT scheduling là work-stealing (ForkJoinPool), không guarantee deadline (PART 5.3).
- D sai: embedded systems thường không có JVM đủ footprint — không phải use case.
- Case study PART 7.3 (Twitter): migrate sang VT → code đơn giản hơn ~40%, throughput ~2x **cho I/O-bound** workload.

---

#### Câu 4 (C4): Reactive backpressure prevent:

**Đáp án: B. Out of memory do queue overflow**

**Giải thích:**
- Backpressure = **flow control**: consumer signal producer "slow down" → queue/ buffer bounded → không OOM (PART 4.4: "prevent system overload *trước khi* crash — thay vì reactive 'OOM rồi restart'").
- A sai: backpressure không prevent data loss — nếu implement sai (drop policy) thậm chí có thể *gây* loss; mục tiêu là prevent **overload**, không phải loss.
- C sai: network latency là nguyên nhân *khiến* speed mismatch, không phải thứ backpressure prevent.
- D sai: thread starvation là vấn đề của scheduler/lock (xem Failure 3 pinning) — backpressure không giải quyết.
- Failure 4 PART 8: missing backpressure → OOM + GC thrashing; solution = Reactive Streams `request(n)` hoặc Node.js `pipe()` với `highWaterMark`.
- Case study PART 7.4 (Netflix): backpressure prevent OOM khi user seek video (spike) — "1 seek storm có thể kill toàn bộ backend".

---

#### Câu 5 (C5): ABA problem trong lock-free algorithms xảy ra khi:

**Đáp án: B. Giá trị đổi từ A→B→A giữa lúc read và CAS**

**Giải thích:**
- Thread 1 đọc `head = A`; thread 2 dequeue A, dequeue B, enqueue A trở lại; thread 1 CAS(A→B) **thành công** nhưng state đã sai — B đã bị dequeue → corrupted (PART 5.1, Failure 1).
- A sai: 2 threads cùng update cùng 1 giá trị là contention bình thường — CAS xử lý được (một thằng thắng, một thằng retry — Diagram 1).
- C sai: CAS fail liên tục là **livelock** (một failure mode khác, PART 1 mục tiêu 6), không phải ABA.
- D sai: memory allocation fail không liên quan — ABA xảy ra *khi CAS thành công*.
- Solution: `AtomicStampedReference` (value + version counter) hoặc hazard pointers (PART 5.1, Failure 1 code).

---

### B. Câu ngắn (3 câu — trả lời 3–5 ý mỗi câu)

#### Câu 6 (C6): So sánh lock-free vs wait-free. Cho ví dụ cụ thể khi nào dùng mỗi loại.

**Đáp án (3–5 ý):**

1. **Lock-free:** guarantee **system-wide progress** — luôn ≥1 thread make progress; 1 thread cá nhân *có thể* retry mãi (starvation cá nhân) nhưng tổng thể hệ thống không bao giờ kẹt. **Wait-free:** guarantee **mỗi thread** hoàn thành trong **bounded steps** (worst-case deterministic) — mạnh hơn, khó hơn nhiều.
2. **Độ phức tạp:** wait-free thường cần helping techniques / nhiều mức atomic hơn → implementation phức tạp hơn, thường chậm hơn trong common case để đổi lấy worst-case guarantee. Lock-free: simple CAS loop (đọc → tính → `compareAndSet` → retry nếu fail).
3. **Ví dụ lock-free (dùng khi):** hot path cần low latency nhưng chấp nhận được việc 1 thread thỉnh thoảng retry — vd `AtomicInteger` counter, `ConcurrentLinkedQueue` (Michael-Scott queue), Treiber Stack (Lab 1), rate limiter counter. Đây là phần lớn production code.
4. **Ví dụ wait-free (dùng khi):** cần **hard guarantee** mỗi caller hoàn thành — vd wait-free snapshot/sequence lock cho monitoring, các data structure trong real-time systems, hay `LongAdder`-style thiết kế where reader không bao giờ retry. Trong thực tế hiếm — phần lớn hệ thống backend **không cần** wait-free vì lock-free đã đủ với typical latency SLO.
5. **Quy tắc chọn (PART 9.2):** mặc định lock-free khi profile chứng minh bottleneck là lock contention; chỉ nâng lên wait-free khi có yêu cầu worst-case latency cứng (real-time) — và chi phí implement/duy trì tăng đáng kể.

---

#### Câu 7 (C7): Tại sao virtual threads không faster cho CPU-bound work? Giải thích cơ chế scheduling M:N và continuation.

**Đáp án (3–5 ý):**

1. **M:N scheduling:** N virtual threads multiplex trên M carrier threads (M = số CPU cores). Memory ~O(N) (stack allocate khi cần), OS threads = M — khác biệt lớn nhất với platform thread 1:1 (PART 4.3, Diagram 3).
2. **Continuation mechanism:** khi VT gặp blocking op (socket read, `Thread.sleep`, lock contested) → JVM **capture continuation** (trạng thái stack frame) → **unmount** khỏi carrier → carrier rảnh chạy VT khác; I/O xong → continuation **mount lại** vào carrier bất kỳ (PART 5.3).
3. **Tại sao CPU-bound không nhanh hơn:** CPU-bound work **không bao giờ yield** — VT không gặp blocking op nên không có continuation để capture, không có gì để "trốn". VT vẫn phải chạy đúng bằng ấy instruction trên carrier → tổng CPU time bằng nhau. Virtual thread chỉ **thay thế được thời gian chờ**, không thay thế được thời gian tính (PART 4.3 Key insight).
4. **Thậm chí có thể chậm hơn:** overhead mount/unmount + scheduling; 1 VT busy-spin còn có thể **starve** VT khác trên cùng carrier (work-stealing scheduler — PART 5.3) → nên tránh CPU-bound loop dài trong VT mà không yield.
5. **Kết luận:** value proposition = "synchronous-looking code with asynchronous performance" (case study Twitter PART 7.3) — giành được performance từ việc **không lãng phí OS thread khi chờ I/O**, không phải từ việc tính nhanh hơn. Workload I/O-bound 10K concurrent → VT thắng (Code 3: 2.3s vs 18.7s); CPU benchmark thì VT ≈ platform thread.

---

#### Câu 8 (C8): Design system cần process 1M events/second, mỗi event cần 10ms xử lý. Chọn concurrency pattern nào? Justify bằng số liệu (cores, memory, throughput ceiling).

**Đáp án (3–5 ý — tính số liệu trước, chọn pattern sau):**

1. **Throughput ceiling tính trước:** mỗi event tốn 10ms xử lý. Nếu 10ms là **100% CPU**: 1 core xử lý được `1 / 0.01s = 100 events/s` → cần `1,000,000 / 100 = 10,000 cores`. Nếu 10ms gồm cả I/O (giả sử 2ms CPU + 8ms chờ I/O): 1 core ≈ 500 events/s CPU-bound-equivalent → cần ~2,000 cores (hoặc ~200 cores nếu 10ms chủ yếu là chờ).
2. **Không pattern nào tạo ra CPU:** kết luận đầu tiên — nếu 10ms thuần CPU thì **bắt buộc** giảm work/event (optimize code) hoặc **shard ngang** trên nhiều nodes; concurrency pattern chỉ quyết định cách distribute + coordinate, không tăng năng suất 1 core.
3. **Chọn pattern — Hybrid theo decision tree PART 6:**
   - **Ingest + ordering theo key:** **Actor Model** (shard actors theo event key — mỗi actor xử lý tuần tự → không race, không lock; 1M/s ÷ 100 actors shard = 10K events/s/actor, xa giới hạn 1 actor xử lý được ~50–100K msg/s tùy message size).
   - **I/O portions (DB write, external API):** **Virtual Threads** — 10K concurrent I/O không cần 10K OS threads (memory ~50MB thay vì 10GB stack — PART 4.3).
   - **Rate mismatch upstream/downstream:** **Reactive Backpressure** — nếu downstream xử lý chậm hơn 1M/s, `request(n)` / bounded queue giữ memory bounded, tránh OOM (PART 4.4).
   - **Hot path counter (metrics, rate limit):** **Lock-free** CAS — ultra-low latency, ít contention trên single counter (PART 9).
4. **Số liệu memory:** shard 100 actors × ~1MB mailbox = ~100MB (bounded!); virtual threads 10K ≈ 50MB; platform threads cùng số → 10GB — đây là lý do không chọn traditional threads (PART 3 Code 3).
5. **Justify trade-off:** Actor cho **consistency** (state transition đơn giản như sequential code — PART 4.2) nhưng throughput ceiling per actor hữu hạn → phải shard; lock-free throughput cao nhất nhưng complexity/bug risk (ABA — PART 8 Failure 1) chỉ chấp nhận cho hot path nhỏ; **không dùng lock-free cho toàn bộ pipeline** (case study PART 11: Attempt 2 lock-free 50K TPS nhưng complex, Junior khó maintain → hybrid thắng).

---

### C. Câu coding (2 câu — pseudocode/code thật, không cần chạy)

#### Câu 9 (C9): Implement lock-free queue (Michael-Scott queue) dùng CAS — mô tả cấu trúc node, enqueue/dequeue bằng CAS loop, và chỉ ra 2 điểm dễ bug.

**Đáp án:**

**Cấu trúc node + queue:**
```java
class Node<T> {
    volatile T value;          // null = dummy node
    volatile Node<T> next;
}
AtomicReference<Node<T>> head;  // trỏ dummy node đầu (deque tại đây)
AtomicReference<Node<T>> tail;  // trỏ node cuối (enqueue tại đây)
// Khởi tạo: head = tail = new Node<>(null)  // dummy
```

**Enqueue (thêm vào tail):**
```java
void enqueue(T value) {
    Node<T> newNode = new Node<>(value);
    while (true) {
        Node<T> last = tail.get();
        Node<T> next = last.next;
        if (last == tail.get()) {          // verify không đổi giữa 2 lần đọc
            if (next == null) {            // last thật sự là node cuối
                if (last.next.compareAndSet(null, newNode)) {
                    tail.compareAndSet(last, newNode);  // advance tail (best-effort)
                    return;
                }
            } else {
                tail.compareAndSet(last, next);          // helps: tail chưa update → push forward
            }
        }
    }
}
```

**Dequeue (lấy từ head):**
```java
T dequeue() {
    while (true) {
        Node<T> first = head.get();
        Node<T> next = first.next;
        if (first == head.get()) {
            if (first == next) return null;        // queue rỗng (dummy tự trỏ)
            T val = next.value;                     // đọc value của node sau dummy
            if (head.compareAndSet(first, next)) {
                return val;
            }
        }
    }
}
```

**2 điểm dễ bug (bắt buộc chỉ ra):**
1. **ABA trên head/tail:** thread 1 đọc `head = A`; thread 2 dequeue A, dequeue B, enqueue A trở lại (A được allocate lại); thread 1 CAS(A→B) thành công nhưng B đã bị dequeue → **corrupted queue**. Fix: `AtomicStampedReference` với version counter tăng mỗi update, hoặc hazard pointers (PART 5.1, Failure 1).
2. **Race khi set `next` trước khi CAS / tail lagging:** nếu ghi `last.next = newNode` *không* atomic với việc advance `tail`, một dequeuer đọc được `next == null` (chưa thấy node mới) hoặc `tail` trỏ node đã bị dequeue → phải có cơ chế **helping** (đọc lại `last == tail.get()` để verify, và helps advance `tail` khi `next != null`). Bug kinh điển: update `next` ngoài vòng verify, hoặc không re-check `tail` sau khi đọc `next` → node bị mất hoặc dequeue trả value sai.
   - *(Bug thứ 3 nếu có thể nêu thêm: đọc `next.value` trước khi chắc `next` không đổi — cần `first == head.get()` re-check trước khi commit CAS.)*

---

#### Câu 10 (C10): Build actor-based rate limiter: `TokenBucket` actor nhận `request` messages, reply `allow` hoặc `deny`. Viết pseudocode cho receive() và giải thích tại sao không cần lock.

**Đáp án:**

**Pseudocode:**
```
class TokenBucket extends Actor {
    private tokens: number        // số token hiện có
    private capacity: number      // bucket size (burst tối đa)
    private refillRate: number    // token/giây (VD: 1000/s)
    private lastRefill: timestamp

    receive(msg):
        // 1. Refill lazy theo thời gian trôi qua (không cần timer thread riêng)
        now = clock.now()
        elapsed = now - lastRefill
        tokens = min(capacity, tokens + elapsed * refillRate)
        lastRefill = now

        // 2. Xử lý request
        if msg.type == "request":
            if tokens >= 1:
                tokens -= 1
                msg.reply({ decision: "allow", remaining: tokens })
            else:
                msg.reply({ decision: "deny", retryAfterMs: (1 - tokens) / refillRate })
        else if msg.type == "status":
            msg.reply({ tokens: tokens, capacity: capacity })
}
```

**Ví dụ run (tương tự actor bank PART 3 Code 2):**
```
bucket.send(request) → allow   // tokens 999
... 1000 requests nhanh → deny // tokens 0, refill 1000/s
```

**Tại sao không cần lock (3–4 ý):**
1. **Isolation:** `tokens`, `lastRefill` là **private state** của actor — không actor nào đọc/ghi trực tiếp; mọi thay đổi đi qua message (PART 4.2).
2. **Xử lý tuần tự:** mỗi actor xử lý **1 message tại 1 thời điểm** (mailbox drain tuần tự — Code 2: `while (mailbox.length > 0)`) → không có 2 `receive()` chạy song song → không race, không need atomic/lock — state transition đơn giản như sequential code.
3. **Không circular wait:** `request` là request/reply async (callback `msg.reply`) — caller không giữ lock nào trong lúc chờ → không thể deadlock (đúng cái mà synchronized version với lock trên bucket + client sẽ gặp khi contention cao).
4. **Scalability:** nếu 1 bucket không đủ throughput (mỗi message ~μs), shard nhiều `TokenBucket` actors theo API key/client id — mỗi bucket tự contained, vẫn không lock (đây là cách actor system scale — WhatsApp2M connections/actor, PART 7.2).

---

### D. Câu design (1 câu)

#### Câu 11 (C11): Design real-time gaming backend: 10,000 players, mỗi player send 10 updates/second (100K msgs/s total). State cần sync giữa players trong cùng room (mỗi room 100 players). Chọn concurrency model cho: (a) room state management, (b) network I/O, (c) global leaderboard. Justify trade-offs.

**Đáp án:**

**Số liệu nền:** 10.000 players ÷ 100/room = **100 rooms**; 100K msgs/s ÷ 100 rooms = **1.000 msgs/s/room** — mỗi room chỉ cần 1 actor xử lý ~1 msg/ms → xa dưới ceiling của 1 actor (PART 5.2).

**(a) Room state management → Actor Model (mỗi room = 1 actor):**
- **Chọn:** `Room` actor, mỗi player update = message vào room mailbox; room áp dụng update vào state rồi broadcast snapshot/state delta cho 100 members.
- **Justify:** state transition của room phải **serial** (hai update cùng tick không được race) — actor xử lý tuần tự = đúng semantics, **no lock, no deadlock** (PART 4.2). Consistency-critical state → đúng lựa chọn (case study PART 11: "core account actors cho consistency-critical state").
- **Trade-off:** throughput ceiling per actor hữu hạn (thường ~50–100K msg/s — room 1K msg/s dư dả, nhưng nếu room lớn hơn phải **shard**); message passing overhead ~μs (medium latency 10–100μs theo Bảng PART 9.1 — chấp nhận được cho game tick); memory 100 actors ≈ vài MB (không issue); supervision tree auto-restart room crash (PART 5.2 — "let it crash" kiểu Erlang, case study WhatsApp).

**(b) Network I/O → Virtual Threads (Java 21) hoặc event-driven I/O (Netty/Node):**
- **Chọn:** 10.000 connection = 10.000 virtual threads, mỗi VT blocking-read từ 1 socket rồi forward message vào room actor.
- **Justify:** I/O-bound đặc trưng (chờ player gửi data) → đúng use case VT (PART 4.3, C3); 10K VT ≈ **~50MB** vs 10K platform threads = **10GB stack** (PART 3 Code 3); code đọc như synchronous, không callback hell (case study Twitter PART 7.3).
- **Trade-off:** pinning risk nếu dùng `synchronized` trong hot path → dùng `ReentrantLock` (Failure 3); nếu đã dùng Netty/event loop thì VT không cần — event-driven cũng work cho I/O nhưng code phức tạp hơn; **không** dùng VT cho phần compute game logic (CPU-bound → traditional pool hoặc actor scheduler).

**(c) Global leaderboard → Lock-free read + single-writer aggregation (hoặc reactive stream):**
- **Chọn:** mỗi update score được push vào **bounded queue** (backpressure) → 1 **single-writer** aggregator actor/thread cập nhật leaderboard structure (heap/sorted map lock-free cho **read** — `ConcurrentSkipListMap`); hoặc Reactive Streams với `request(n)` để consumer tự điều pace.
- **Justify:** leaderboard là **global shared state** nhưng yêu cầu **eventual consistency** (rank lệch vài trăm ms không ai chết) — không cần strong consistency như room state → chọn cấu trúc **lock-free read** cho 10K player query song song (PART 4.1, Bảng PART 9.1: lock-free = very high throughput, ultra-low latency); **single writer** loại bỏ write contention hoàn toàn (mô hình LMAX — PART 7.1: "single writer per queue, lock-free publishing, 6M orders/s"); **bounded queue + backpressure** prevent OOM khi spike (PART 4.4, Failure 4).
- **Trade-off:** eventual consistency (rank có thể trễ — chấp nhận được, ghi rõ SLA); nếu ép strong consistency toàn cục → bottleneck centralized lock → throughput collapse; shard theo region rồi merge định kỳ là lựa chọn hybrid khi data lớn (PART 9.2: "hybrid thường tốt nhất").

**Tổng kết design (mô hình hybrid — PART 11 key learning):** actor cho room state (consistency), virtual threads cho network I/O (I/O concurrency), lock-free + backpressure cho leaderboard (read throughput + flow control) — **không có silver bullet**, mỗi phần đúng tool cho đúng job.

---

## PHẦN 2: GỢI Ý / ĐÁP ÁN LAB PART 10 + RUBRIC

### Ước lượng thời gian lab

| Lab | Tên | Thời gian | Phụ thuộc |
|-----|-----|-----------|-----------|
| **Lab 1** | Build Lock-free Stack (Treiber Stack) | **45–60 phút** | Java 17+, `LockFreeStack.java` |
| **Lab 2** | Actor-based Chat System | **60–75 phút** | TypeScript, `ts-node` (mini Actor từ PART 3 Code 2) |
| **Lab 3** | Virtual Thread HTTP Crawler (Java 21) | **45–60 phút** | Java 21 (StructuredTaskScope = preview → `--enable-preview`), `urls.txt` |
| **Tổng 3 lab** | | **150–195 phút** | Khuyến nghị làm đủ 3 (completion criteria); nếu thiếu thời gian: bắt buộc Lab 1 + Lab 3, Lab 2 có thể rút gọn còn 1 room + 10 users |

---

### Lab 72.1 — Lock-free Stack (Treiber Stack) (45–60 phút)

**Mục tiêu:** Implement Treiber Stack (lock-free LIFO) bằng `AtomicReference<Node>` + CAS loop, benchmark vs synchronized stack — chứng minh throughput ≥ 3x (PART 10 Lab 1).

**Gợi ý các bước:**
1. Copy starter code từ PART 10 Lab 1 (`LockFreeStack<T>` với `push()`/`pop()` đã có skeleton) → hoàn thành phần còn lại:
   - **AC correct:** 10 threads push/pop xen kẽ — tổng items cuối phải đúng (assert: `pushed_count - popped_count == size_final`).
   - **AC benchmark:** viết `main` — 8 threads × 500K ops cho cả lock-free và synchronized stack; in throughput (ops/s) của cả 2.
2. **Bug hay gặp (được nêu trong "Gợi ý debug" của lesson):** `newNode.next = oldHead` phải được set **trong** loop — mỗi retry phải set lại; nếu set **ngoài** loop thì khi head thay đổi do thread khác, `next` trỏ sai → corrupt.
3. `pop()` trên stack rỗng: `oldHead == null → return null` (đã có trong starter) — nhớ test riêng case này (1 thread pop khi 9 threads chưa push).
4. Benchmark fair: cùng số thread/ops, chạy mỗi version3 lần lấy trung bình (JIT warmup — chạy1 lần đầu làm warmup rồi mới đo), in bảng `[version | time | ops/s | speedup]`.
5. **AC (≥3x):** `throughput_lockfree / throughput_sync ≥ 3` trên máy nhiều core (máy 4 core thường đạt 3–7x như expected output PART 3 Code 1: ~7x với counter).
6. **AC (no deadlock/livelock):** chạy 1M operations total, program kết thúc bình thường trong timeout hợp lý (live-lock = CAS fail liên tục nhưng program vẫn chạy — nếu thấy treo, kiểm tra logic retry).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: correct (10 threads không lost data), throughput ≥3x đo thật, no deadlock/livelock sau 1M ops, pop rỗng trả null — có bảng benchmark với JIT warmup |
| 3/4 | Đúng correct + ≥3x + pop rỗng, nhưng benchmark thiếu warmup hoặc chỉ 1 lần chạy |
| 2/4 | Stack thread-safe nhưng speedup < 3x (chưa optimize/đo đúng) hoặc chưa test race10 threads |
| ≤1/4 | Chỉ copy starter code PART 10, không benchmark, hoặc `newNode.next` set sai ngoài loop (mất thread-safety thực chất) |

---

### Lab 72.2 — Actor-based Chat System (TypeScript) (60–75 phút)

**Mục tiêu:** Build multi-room chat dùng Actor Model — 100 users, 10 rooms, không message loss, crash recovery, latency P99 < 50ms (PART 10 Lab 2).

**Gợi ý các bước:**
1. Copy mini `Actor` base class từ **PART 3 Code 2** (`actor_bank.ts` — mailbox + `drain()` tuần tự) → subclass:
   - `ChatRoom`: starter code PART 10 đã có `join`/`leave`/`message`/`crash` — hoàn thành broadcast (đã gần đầy đủ, chỉ cần verify mỗi user nhận qua `user.send`, **không** đọc state chung).
   - `User` actor: nhận `chat` messages, log/print, reply `received` ack (để đo latency).
   - `Supervisor`: monitor children; khi room throw (msg `crash`) → **restart room + replay join messages** (hoặc users tự re-join) — đây là AC crash recovery.
2. **AC (a) correctness:** script spawn 10 rooms × 10 users; mỗi user gửi 10 messages; assert mỗi message gửi đều đến đúng 10 thành viên của room (counter per message id — không message loss).
3. **AC (b) crash recovery:** gửi `crash` vào 1 room → supervisor restart → users re-join → chat tiếp tục hoạt động; assert sau recovery vẫn nhận được messages (simulate bằng `throw` trong `receive` đúng như starter).
4. **AC (c) latency:** đo P99 từ khi `send` đến khi **tất cả** recipients ack; 100 concurrent users, target **< 50ms** (Node.js single-thread + `setTimeout(0)` yield nên room nhỏ thường đạt vài ms).
5. **AC (d) no shared mutable state:** code review — grep không có biến toàn cục bị 2 actor cùng ghi; state chỉ trong instance private; ghi 1 đoạn giải thích "tại sao message passing = không cần lock".
6. Lưu ý `drain()` có `await setTimeout(0)` giữa mỗi message → tránh starvation, nhưng cũng thêm latency — nếu P99 vượt50ms, thử bỏ yield hoặc batch (trade-off fairness vs latency — ghi vào kết luận).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: 100 users/10 rooms không loss, crash → auto-restart + reconnect, P99 < 50ms đo thật, không shared mutable state (có giải thích) |
| 3/4 | Đúng (a)(b)(d), P99 50–100ms hoặc crash recovery chỉ try/catch không có replay/re-join |
| 2/4 | Chat hoạt động cơ bản nhưng crash room làm users mất vĩnh viễn (thiếu supervisor) hoặc có shared state ngoài message |
| ≤1/4 | Chỉ copy `actor_bank.ts` đổi tên class, không có multi-room/supervisor |

---

### Lab 72.3 — Virtual Thread HTTP Crawler (Java 21) (45–60 phút)

**Mục tiêu:** Crawl 10K URLs bằng Virtual Threads + `StructuredTaskScope`, rate limit 100 concurrent, handle 10% failures, so sánh với thread pool 200 (PART 10 Lab 3).

**Gợi ý các bước:**
1. Chuẩn bị `urls.txt` 10.000 URLs (dùng httpbin.org/anything?id=N, http://httpbin.org/delay/1, hoặc 100 URLs lặp 100 lần cho demo) + network ổn định.
2. Copy starter code PART 10 (`VirtualCrawler.java`) — đã có Semaphore(100) + `StructuredTaskScope.ShutdownOnFailure`:
   ```
   javac --enable-preview --release 21 VirtualCrawler.java
   java --enable-preview VirtualCrawler
   ```
   (StructuredTaskScope = **preview trên Java 21** — PART 10 "Gợi ý" đã ghi rõ; final từ Java 25).
3. Hoàn thành TODO: collect results — đếm `success` (200) / `failure` (timeout, 404 → statusCode -1), in thống kê `[total | success | failed | time | peak memory]`.
4. **AC (a):** crawl 10K URLs **< 30s** (tùy network — nếu mạng yếu, giảm delay per request hoặc chạy local server).
5. **AC (b):** memory **< 200MB** — đo bằng `/usr/bin/time -v` hoặc `Runtime.getRuntime()` trước/sau; so sánh với 10GB nếu spawn 10K platform threads (PART 4.3).
6. **AC (c):** 10% failures (thêm URLs `/status/404`, `/delay/10` cho timeout) → ghi vào failed list, **không crash scope** — cách collect: trả `-1` thay vì throw (đã có trong starter), hoặc dùng `ShutdownOnFailure` nhưng chỉ throw khi lỗi *nghiệp vụ* thật sự.
7. **AC (d):** benchmark thêm bản thread pool 200 (copy loop sang `Executors.newFixedThreadPool(200)`) → bảng so sánh `[metric | VT | Pool200]` cho throughput, memory, code complexity + **3 dòng kết luận** (vd: "VT nhanh hơn X vì không bị queue 200 slot chặn; memory VT ~50MB vs pool Y MB; code VT ngắn hơn vì không cần callback/CompletableFuture").
8. Bonus: bật `-Djdk.tracePinnedThreads=full` — nếu không có output pinning thì hot path sạch (liên hệ Failure 3).

**Rubric:**

| Điểm | Tiêu chí |
|------|----------|
| 4/4 | Đủ 4 AC: 10K < 30s, memory < 200MB, 10% failures graceful, có bảng so sánh VT vs pool 200 + 3 dòng kết luận — chạy với đúng flags preview |
| 3/4 | Đúng (a)(c)(d), memory chưa đo hoặc chỉ ước lượng; hoặc dùng `newVirtualThreadPerTaskExecutor` không structured scope (mất điểm lifecycle) |
| 2/4 | Crawl được nhưng crash khi có lỗi (thiếu error handling) hoặc không rate-limit (semaphore bỏ) |
| ≤1/4 | Không chạy được (sai flags Java 21) hoặc chỉ copy starter không collect kết quả |

---

### Rubric tổng hợp (áp dụng chung 3 lab)

| Hạng mục | Điểm |
|----------|------|
| Lab 1 — Treiber Stack 4 AC | 4 |
| Lab 2 — Actor chat 4 AC | 4 |
| Lab 3 — VT crawler 4 AC | 4 |
| Giải thích kỹ thuật (why, không chỉ what — tại sao CAS/actor/VT work) | 4 |
| Vệ sinh lab (có output thật, ghi máy/phiên bản Java, không copy số liệu bài) | 4 |
| **Tổng** | **20** |

**Pass:** ≥14/20 và **không** được thiếu Lab 1 + Lab 3 (completion criteria: benchmark ≥3x + crawl 10K VT); nếu chỉ làm 2 lab thì tối đa 15/20 và ghi rõ lý do.

---

## PHẦN 3: THỜI GIAN DỰ KIẾN

**Tổng thời gian học bài:** **90–120 phút** lý thuyết (theo ước tính trên HTML) + lab **150–195 phút** → **~4–6 giờ** cho full lesson.

**Phân bổ lý thuyết:**
- **PART 1–2 (Objectives + Problem First payment 50K TPS):** 10 phút
- **PART 3 (Runnable Code ×4 — chạy thật cả 4):** 25 phút — `LockFreeCounter.java`, `actor_bank.ts`, `VirtualThreadsDemo.java`, `backpressure_demo.js`
- **PART 4–5 (First Principles 4.1–4.4 + Deep 5.1–5.4: lock-free internals, actor internals, VT deep dive, Reactive Streams spec):** 35 phút
- **PART 6–9 (Mermaid ×5 + 4 case studies + 4 failures + Bảng 6 patterns + decision matrix):** 30 phút
- **PART 10 (Labs):** 150–195 phút
- **PART 11–12 (Case study 10K→100K TPS + Assessment 11 câu):** 30 phút
- **PART 13–14 (Flashcards 8 + Summary + Completion criteria):** 10 phút

**Khuyến nghị lịch:**
1. **Ngày 1 (~2h):** PART 1–9 lý thuyết + chạy cả 4 code examples PART 3 → bắt đầu **Lab 1** Treiber Stack (45–60 phút).
2. **Ngày 2 (~2h):** làm **Lab 2** actor chat (60–75 phút) + đọc PART 11 case study (3 attempts → hybrid, 100K TPS P99 < 100ms).
3. **Ngày 3 (~1.5h):** làm **Lab 3** VT crawler (45–60 phút) → PART 12 assessment 11 câu (tự chấm ≥9/11) + 8 flashcards + ôn decision tree (PART 6 Diagram 5).

---

## PHẦN 4: CÂU TỰ KIỂM TRA / FLASHCARDS

**Không có câu tự kiểm riêng** — PART 12 (11 câu) + 8 flashcards (PART 13) + Completion criteria (PART 14) đã cover toàn bộ.

**Flashcards (PART 13) — đối chiếu nhanh:**
- F1: **CAS** = if memory == expected then update; fail → retry loop, không block. Foundation lock-free.
- F2: **Actor Model** = async message passing, no shared state → no locks → no deadlocks.
- F3: **VT khác OS thread:** M:N scheduling, continuation yield khi I/O; ideal I/O-bound, **không** faster CPU-bound.
- F4: **Backpressure** = flow control (pull `request(n)` vs push `pause/resume`) → prevent OOM.
- F5: **ABA:** value A→B→A giữa read và CAS → CAS success nhưng state sai; fix = `AtomicStampedReference` / hazard pointers.
- F6: **Structured Concurrency:** scope-based lifecycle — fork children, join tất cả trước khi scope đóng; exception propagate, cancel siblings; tránh leaked threads.
- F7: **Supervision Tree:** parent monitor children; crash → restart one-for-one / all-for-one; "let it crash" (Erlang/OTP).
- F8: **Khi nào lock-free thay actor:** hot path < 10μs + team expert → lock-free; cần fault tolerance/distributed/maintainable → actor. Lock-free = over-engineering nếu latency không khắt khe.

**Completion Criteria (PART 14) — checklist:**
- ✅ Phân biệt lock-free vs wait-free, chỉ ra ABA problem và solution (không nhìn tài liệu)
- ✅ Giải thích actor isolation → tại sao không deadlock, và mailbox overflow là gì
- ✅ Mô tả được virtual thread continuation/pinning, tại sao CPU-bound không nhanh hơn
- ✅ Chạy được 4 code examples PART 3 (lock-free counter, actor bank, virtual threads, backpressure) và giải thích output
- ✅ Implement được Treiber Stack (Lab 1) và benchmark ≥ 3x synchronized
- ✅ Build được actor chat system (Lab 2) với crash recovery
- ✅ Crawl 10K URLs bằng virtual threads (Lab 3), so sánh với thread pool
- ✅ Chọn đúng pattern cho 5 kịch bản theo decision tree PART 6 (Diagram 5)
- ✅ Trả lời được 5+3+2+1 = 11 câu assessment (tự chấm ≥ 9/11)
- ✅ Kể lại case study 10K→100K TPS kèm 3 attempts và lý do hybrid thắng:
  - Attempt 1: finer-grained locks → 30K TPS, deadlock vẫn xảy ra
  - Attempt 2: lock-free CAS → 50K TPS nhưng complex, ABA incident P2 ~1 lần/tháng
  - Attempt 3: actor (Akka) → 80K TPS, no deadlock, nhưng 1M actors ≈ 2GB + learning curve
  - **Hybrid thắng:** actors (consistency) + virtual threads (I/O) → **100K TPS, P99 < 100ms**

**5 "luật bất biến" cần nhớ (tóm tắt PART 14):**
1. **4 patterns chính:** Lock-free (CAS, ultra-low latency nhưng complex — ABA, memory reclamation), Actor (isolation + fault tolerance), Virtual Threads (M:N cho I/O-bound, synchronous-looking), Backpressure (flow control prevent OOM).
2. **Không có silver bullet** — hybrid thường tốt nhất: VT cho I/O, lock-free cho hot path, actors cho distributed state.
3. **Measure first:** profile (flame graph) để biết bottleneck trước khi optimize — case study PART 11: 70% time trong lock contention, không phải network/DB.
4. **Maintenance cost là real cost:** lock-free 50K TPS nhưng bug 2 ngày debug vs actor 80K TPS debug 2 giờ — team expertise quyết định (PART 9.2 câu 5).
5. **Lock-free ≠ wait-free:** lock-free = system-wide progress; wait-free = bounded steps mỗi thread. Hầu hết production = lock-free.

---

**Kết thúc Answer Key – Lesson 72**
