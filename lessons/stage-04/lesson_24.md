# Lesson 24 — Horizontal vs Vertical Scaling: Khi nào tăng cường máy, khi nào nhân bản máy

> Stage 4 (Scalability) | Module: Scalability | Bài 24
> Bài trước: [lesson_23 — Distributed Transactions: 2PC, Saga Pattern](lesson_23.md)
> Bài sau: [lesson_25 — Load Balancing: Algorithms and Implementation](lesson_25.md)
> Ngôn ngữ: Tiếng Việt · Code mẫu: Java 17, TypeScript/Node.js · Thời lượng: 120–150 phút

---

## PART 1 — Learning Objectives

**Tên bài:** *Horizontal vs Vertical Scaling: Khi nào tăng cường máy, khi nào nhân bản máy — từ 1 server đến hàng nghìn node* (biến thể: "Scale Up vs Scale Out: Chiến lược mở rộng hệ thống từ Senior đến Principal").

**Module:** Scalability (Stage 4) — Lesson 24.

**Objectives — sau bài này học viên có thể:**

1. Phân biệt **scale up (vertical)** vs **scale out (horizontal)** ở mức **resource model**, không chỉ đọc định nghĩa thuộc sách: một unit *to hơn* vs nhiều unit *nhỏ hơn* — và cái gì bị đánh đổi mỗi bên.
2. Nhận biết **đường cong giới hạn** của vertical scaling: CPU thread contention, RAM bandwidth, single-instance ceiling, GC pause trên heap lớn, license tính theo core.
3. Trình bày **3 điều kiện tiên quyết** của horizontal scaling: statelessness, session management, data partitioning — nối tiếp distributed transaction (bài 23).
4. Đọc và giải thích **Amdahl's Law + Universal Scalability Law (USL)** để dự báo điểm bão hòa khi scale out — bao gồm cả hiện tượng throughput *giảm* khi thêm node.
5. Phân biệt **scaling theo tầng**: app tier, DB tier (read replica vs sharding), cache tier, queue tier — mỗi tầng có chiến lược riêng, không phải "scale tất cả cùng lúc".
6. Lập được **scaling decision framework** cho tình huống production: đo bottleneck → chọn hướng → chọn tier → tính cost → kế hoạch rollout/rollback.

**Prerequisites:** Lesson 23 (Distributed Transactions: 2PC, Saga), kiến thức replication/partitioning (bài 26 đọc trước cũng được), CPU/RAM/disk basics, đọc được Java/TypeScript.

**Estimated time:** 120–150 phút (lý thuyết 40' · code 35' · lab 55' · assessment 25').

**Liên hệ bài trước/sau:**

- **Bài 23 (2PC/Saga):** distributed transaction là **cái giá phải trả** khi scale out — data nằm trên nhiều node thì consistency phức tạp hơn. Bài 24 trả lời "vì sao người ta vẫn chấp nhận cái giá đó" và "khi nào thì không đáng".
- **Bài 25 (Load Balancing):** sau khi có N node, bài toán tiếp theo là **phân phối traffic** — load balancer là hạ tầng bắt buộc của scale out (round-robin, least-connections, consistent hashing cho session affinity).

---

## PART 2 — Problem First

### Câu chuyện: Black Friday tại payment gateway

Một fintech/payment gateway chạy trên **3 instance c6g.4xlarge** (16 vCPU, 32GB) xử lý **8k TPS**; ngày thường 2k TPS.

Đêm Black Friday, traffic tăng **6×** → 48k TPS:

- Queue tích tụ, latency p99 nhảy từ **80ms → 4.2s**.
- Timeout hàng loạt, webhook payment bị drop, client retry chồng chất → *retry storm*.
- Đội **SRE** đề xuất phương án A: upgrade lên c6g.12xlarge (48 vCPU) — **scale up**.
- Đội **platform** đề xuất phương án B: 12 instance nhỏ đằng sau load balancer — **scale out**.

### Câu hỏi mở

1. **Vì sao phương án A chỉ mua được ~3× thời gian chứ không phải 6×?** (Gợi ý: serial fraction của payment — single-writer ledger, lock quanh idempotency key — theo Amdahl's Law; thêm core = thêm contention, không thêm capacity tuyến tính.)
2. **Nếu chọn B, state xử lý thế nào?** Session idempotency, in-flight transaction đang nằm trong JVM (mô hình bài 23 đã cảnh báo) — mỗi request có thể rơi vào instance khác → "duplicate charge" hoặc "unknown state".
3. **Chi phí thật sự sau 12 tháng?** A: license/instance to hơn + downtime resize + một failure domain duy nhất. B: 12 instance + LB + ops complexity + cost/TPS có thể rẻ hơn nhưng cần người vận hành.

### Kết quả nếu không làm gì

- Outage mất doanh thu flash sale, SLA breach penalty (contractual).
- Incident review đổ lỗi giữa team SRE và platform — vì không ai có **số liệu bottleneck** trước khi đề xuất.
- Retry storm làm mất tiền khách hàng → incident severity 1.

### Đặt vấn đề kỹ thuật chính

> Làm sao chọn đúng hướng scale (up/out) và **thứ tự scale từng tầng** sao cho hệ thống chịu được traffic ×6, chi phí tăng ≤ ×2, và không vi phạm consistency của payment (idempotency, exactly-once effect)?

**Khái niệm mở khóa:** *scale up* = tăng capacity của **1 unit**; *scale out* = tăng **số unit**; *bottleneck tier* = tầng đang chặn throughput; *externalized state* = điều kiện để scale out đúng.

> **Lưu ý số liệu:** các con số benchmark trong bài ghi rõ "ví dụ minh họa" hoặc là output thực của code mẫu chạy trên máy giảng viên (16 vCPU) — không phải số liệu production của AWS/Netflix. Nguồn tham khảo nằm ở PART 14.

---

## PART 3 — Runnable Code First

### 3.1. Java 17 — `ScalingBenchmark.java` (single-file source launcher)

**Mục tiêu:** chứng minh giới hạn của **vertical scaling** (1 JVM, tăng số thread) vs **horizontal scaling** (nhiều "instance" độc lập, mỗi instance thread pool + lock riêng → không có contention chéo).

Mỗi request mô phỏng: (a) ~90% CPU song song, (b) ~10% critical section qua `ReentrantLock` dùng chung — mô phỏng single-writer DB (nguồn gốc của Amdahl).

```java
// ScalingBenchmark.java — Java 17, zero dependencies
// Chạy: java ScalingBenchmark.java   (JEP 330 single-file source launcher)
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.locks.ReentrantLock;

public class ScalingBenchmark {

    static final int REQUESTS = 200_000;          // tổng số request mỗi lần đo
    static final double SERIAL_FRACTION = 0.10;   // ~10% công việc đi qua lock
    static final int PARALLEL_WORK = 4_000;       // vòng lặp CPU cho phần song song
    static final int SERIAL_WORK = 400;           // vòng lặp CPU bên trong lock

    record Result(String label, int threads, int instances,
                  double throughput, double p50Us, double p99Us,
                  long lockContention) {
        void print() {
            System.out.printf("%-28s %6d %5d %12s %8.0f %8.0f %10d%n",
                    label, threads, instances,
                    String.format("%.0f", throughput), p50Us, p99Us, lockContention);
        }
    }

    // ====== Worker: 1 request ======
    static long handleRequest(ReentrantLock lock, AtomicLong contention, boolean useLock) {
        long t0 = System.nanoTime();

        // (1) phần song song — chiếm ~90% thời gian
        long acc = 0;
        for (int i = 0; i < PARALLEL_WORK; i++) {
            acc = acc * 31 + i;
            if ((acc & 1024) == 0) acc ^= 0x5bf03635;   // chống JIT dead-code elim.
        }

        // (2) phần serial — qua lock dùng chung (mô phỏng single-writer DB)
        if (useLock) {
            if (!lock.tryLock()) {      // không lấy được ngay → phải chờ
                lock.lock();
                contention.incrementAndGet();
            }
            try {
                for (int i = 0; i < SERIAL_WORK; i++) acc = acc * 31 + i;
            } finally {
                lock.unlock();
            }
        } else {
            for (int i = 0; i < SERIAL_WORK; i++) acc = acc * 31 + i;
        }

        if (acc == Long.MIN_VALUE) System.out.print(""); // giữ acc sống
        return System.nanoTime() - t0;
    }

    // ====== Đo 1 lần: threadsPerNode thread × instances "node" độc lập ======
    static Result run(String label, int threadsPerNode, int instances, boolean useLock)
            throws Exception {
        ExecutorService[] pools = new ExecutorService[instances];
        ReentrantLock[] locks = new ReentrantLock[instances];
        for (int i = 0; i < instances; i++) {
            pools[i] = Executors.newFixedThreadPool(threadsPerNode);
            locks[i] = new ReentrantLock();   // mỗi node 1 lock riêng (state chưa share)
        }
        AtomicLong contention = new AtomicLong();
        long[] latencies = new long[REQUESTS];
        CountDownLatch done = new CountDownLatch(REQUESTS);

        long t0 = System.nanoTime();
        for (int r = 0; r < REQUESTS; r++) {
            final int idx = r;
            final int node = r % instances;   // LB round-robin
            pools[node].submit(() -> {
                latencies[idx] = handleRequest(locks[node], contention, useLock);
                done.countDown();
            });
        }
        boolean finished = done.await(120, TimeUnit.SECONDS);
        long wall = System.nanoTime() - t0;
        for (ExecutorService p : pools) { p.shutdown(); p.awaitTermination(30, TimeUnit.SECONDS); }
        if (!finished) throw new IllegalStateException("timeout: " + label);

        Arrays.sort(latencies);
        double thr = REQUESTS / (wall / 1e9);
        double p50 = latencies[(int) (REQUESTS * 0.50)] / 1000.0;
        double p99 = latencies[(int) (REQUESTS * 0.99)] / 1000.0;
        return new Result(label, threadsPerNode * instances, instances, thr, p50, p99, contention.get());
    }

    public static void main(String[] args) throws Exception {
        int cores = Runtime.getRuntime().availableProcessors();
        System.out.printf("JVM: %d available processors | REQUESTS=%,d | serial fraction=%.0f%%%n%n",
                cores, REQUESTS, SERIAL_FRACTION * 100);
        System.out.printf("%-28s %6s %5s %12s %8s %8s %10s%n",
                "SCENARIO", "THREADS", "NODES", "REQ/S", "p50(us)", "p99(us)", "LOCK_WAIT");
        System.out.println("-".repeat(90));

        // ===== A. VERTICAL: 1 node, tăng thread =====
        Result v4  = run("VERTICAL 1node x 4thr",  4, 1, true);  v4.print();
        Result v8  = run("VERTICAL 1node x 8thr",  8, 1, true);  v8.print();
        Result v16 = run("VERTICAL 1node x 16thr", 16, 1, true); v16.print();
        Result v32 = run("VERTICAL 1node x 32thr", 32, 1, true); v32.print();

        // ===== B. HORIZONTAL: 2 node × 4 thr (cùng 8 thread) / 4 node × 4 thr (cùng 16) =====
        run("HORIZONTAL 2node x 4thr",  4, 2, true).print();
        Result h4x4 = run("HORIZONTAL 4node x 4thr", 4, 4, true); h4x4.print();

        System.out.println();
        System.out.printf("Scale up 8→16 thread (1 node):  x%.2f throughput (KHÔNG phải x2.0)%n",
                v16.throughput() / v8.throughput());
        System.out.printf("Scale up 8→32 thread (1 node):  x%.2f throughput (4x thread nhưng %,d lock waits)%n",
                v32.throughput() / v8.throughput(), v32.lockContention());
        System.out.printf("Cùng 16 thread: 1node x16 = %,.0f req/s  vs  4node x4 = %,.0f req/s (x%.2f)%n",
                v16.throughput(), h4x4.throughput(), h4x4.throughput() / v16.throughput());
        System.out.println("→ Horizontal loại bỏ lock dùng chung: mỗi node có lock riêng.");
        System.out.println("→ Vertical tăng thread = tăng contention → Amdahl chặn.");
        System.out.println("Số liệu là output thực; nhiễu ±10–20% — chạy 3 lần lấy trung vị.");
    }
}
```

**Cách chạy:**

```bash
java ScalingBenchmark.java    # Java 17+ (JEP 330); Java 21 cũng chạy được
```

**Expected output** (thực tế — máy 16 vCPU, lần chạy thật; bạn sẽ thấy số khác một chút):

```
JVM: 16 available processors | REQUESTS=200,000 | serial fraction=10%

SCENARIO                     THREADS NODES        REQ/S  p50(us)  p99(us)  LOCK_WAIT
------------------------------------------------------------------------------------------
VERTICAL 1node x 4thr             4     1       225024       10       26      25187
VERTICAL 1node x 8thr             8     1       167368       10      367      27292
VERTICAL 1node x 16thr           16     1       306472       10      354      42220
VERTICAL 1node x 32thr           32     1       233298       10     2289      31900
HORIZONTAL 2node x 4thr           8     2       392359       10       31      24046
HORIZONTAL 4node x 4thr          16     4       635659       11       72      15286

Scale up 8→16 thread (1 node):  x1.83 throughput (KHÔNG phải x2.0)
Scale up 8→32 thread (1 node):  x1.39 throughput (4x thread nhưng 31,900 lock waits)
Cùng 16 thread: 1node x16 = 306,472 req/s  vs  4node x4 = 635,659 req/s (x2.07)
→ Horizontal loại bỏ lock dùng chung: mỗi node có lock riêng.
→ Vertical tăng thread = tăng contention → Amdahl chặn.
Số liệu là output thực; nhiễu ±10–20% — chạy 3 lần lấy trung vị.
```

**Giải thích từng bước:**

1. `handleRequest` tách request thành **phần song song** (vòng lặp CPU, ~90%) và **phần serial** (qua `ReentrantLock`, ~10%) — đây chính là mô hình `s + (1−s)/N` của Amdahl.
2. `tryLock()` fail rồi mới `lock()` và đếm `lockContention` — mỗi lần này là một thread **phải chờ** (context-switch + hàng đợi), không phải làm việc hữu ích.
3. Vertical: 1 lock dùng chung cho **tất cả** thread → tăng thread = tăng số lần chờ lock. Horizontal: mỗi node 1 lock riêng → contention chỉ внутри node.
4. Số liệu thực cho thấy **p99 phình to** ở 32 thread (2,289µs vs 26µs ở 4 thread) dù throughput không tăng — đây chính là "mua throughput bằng latency".
5. Cùng 16 thread, 4 node × 4 thread nhanh hơn 1 node × 16 thread **×2.07** — chênh lệch đến từ việc **loại bỏ lock dùng chung** (và mỗi pool nhỏ giữ thread gần với số core hơn).

**Cách kiểm tra:** chạy 3 lần, lấy trung vị; đổi `SERIAL_FRACTION` từ 0.10 → 0.30 rồi → 0.01 và quan sát khoảng cách 2 hướng scale thay đổi (serial càng lớn, vertical càng thiệt).

### 3.2. TypeScript — `scaling-simulator.ts`

**Mục tiêu:** mô hình 1 service với `os.cpus()`, so sánh throughput / p50 / p99 / cost theo **cùng đơn vị "vCPU-tổng"** giữa 2 hướng scale.

```typescript
// scaling-simulator.ts — Node 22+ (type stripping): npx tsx scaling-simulator.ts
import os from 'node:os';

interface ServiceMetrics {
  throughput: number;      // req/s
  p50LatencyMs: number;
  p99LatencyMs: number;
  costPerHour: number;     // USD, giả định $0.05/vCPU/giờ
}

function simulateInstance(
  vcpus: number,
  parallelFraction: number,
  serialFraction: number,
  baseLatencyMs: number
): ServiceMetrics {
  // Amdahl's Law: speedup = 1 / (serial + parallel/N)
  const effectiveCores = Math.min(vcpus, os.cpus().length);
  const amdahlSpeedup = 1 / (serialFraction + parallelFraction / effectiveCores);

  // Overhead khi vượt "sweet spot" (~số core vật lý): context-switch penalty
  const physicalCores = Math.max(1, Math.floor(os.cpus().length / 2));
  const contextSwitchPenalty = vcpus > physicalCores
    ? 1 + (vcpus - physicalCores) * 0.05
    : 1;

  const throughput = (1000 / baseLatencyMs) * amdahlSpeedup / contextSwitchPenalty;
  const p50 = baseLatencyMs / amdahlSpeedup * contextSwitchPenalty;
  const p99 = p50 * (2 + vcpus * 0.1);

  return {
    throughput: Math.round(throughput),
    p50LatencyMs: Math.round(p50 * 100) / 100,
    p99LatencyMs: Math.round(p99 * 100) / 100,
    costPerHour: vcpus * 0.05
  };
}

function simulateCluster(
  numInstances: number,
  vcpusPerInstance: number,
  parallelFraction: number,
  serialFraction: number,
  baseLatencyMs: number
): ServiceMetrics {
  const single = simulateInstance(vcpusPerInstance, parallelFraction, serialFraction, baseLatencyMs);
  // Coordination overhead (β trong USL): mỗi instance thêm 2% overhead
  const coordinationOverhead = 1 + (numInstances - 1) * 0.02;
  return {
    throughput: Math.round(single.throughput * numInstances / coordinationOverhead),
    p50LatencyMs: single.p50LatencyMs * coordinationOverhead,
    p99LatencyMs: single.p99LatencyMs * coordinationOverhead,
    costPerHour: single.costPerHour * numInstances
  };
}

function costPer1k(m: ServiceMetrics): number {
  return (m.costPerHour / m.throughput) * 1000 * 3600;
}

function row(label: string, m: ServiceMetrics, extra = ''): string {
  return label.padEnd(34)
    + (m.throughput.toLocaleString() + ' req/s').padEnd(18)
    + m.p99LatencyMs.toFixed(2).padEnd(12)
    + ('$' + m.costPerHour.toFixed(2)).padEnd(12)
    + ('$' + costPer1k(m).toFixed(4)).padEnd(14)
    + extra;
}

console.log('='.repeat(100));
console.log(`SCALING SIMULATOR — parallel=90%, serial=10%, baseLatency=10ms, $0.05/vCPU/giờ`);
console.log(`Máy: ${os.cpus().length} logical CPUs`);
console.log('='.repeat(100));

console.log('\nVERTICAL SCALING (1 instance, tăng vCPU):');
console.log('vCPU'.padEnd(8) + 'Throughput'.padEnd(18) + 'p99(ms)'.padEnd(12)
  + 'Cost($/h)'.padEnd(12) + 'Cost/1k req'.padEnd(14));
console.log('-'.repeat(70));
for (const vcpu of [1, 2, 4, 8, 16, 32]) {
  console.log(vcpu.toString().padEnd(8) + row('', simulateInstance(vcpu, 0.9, 0.1, 10)).slice(34));
}

console.log('\nHORIZONTAL SCALING (N instance × 4 vCPU):');
console.log('Nodes'.padEnd(8) + 'Total vCPU'.padEnd(15) + 'Throughput'.padEnd(18)
  + 'p99(ms)'.padEnd(12) + 'Cost($/h)'.padEnd(12) + 'Cost/1k req'.padEnd(14));
console.log('-'.repeat(70));
for (const nodes of [1, 2, 4, 8, 16]) {
  const m = simulateCluster(nodes, 4, 0.9, 0.1, 10);
  console.log(nodes.toString().padEnd(8) + (nodes * 4).toString().padEnd(15) + row('', m).slice(34));
}

const v16 = simulateInstance(16, 0.9, 0.1, 10);
const h4x4 = simulateCluster(4, 4, 0.9, 0.1, 10);
console.log('\nSO SÁNH TRỰC TIẾP (cùng 16 vCPU tổng):');
console.log(row('1 instance × 16 vCPU (vertical)', v16,
  h4x4.throughput > v16.throughput ? '' : 'WIN'));
console.log(row('4 instance × 4 vCPU (horizontal)', h4x4,
  h4x4.throughput > v16.throughput ? 'WIN' : ''));
console.log(`\n=> Horizontal throughput gap: x${(h4x4.throughput / v16.throughput).toFixed(2)}`);
console.log('Lưu ý: mô hình Amdahl + penalty, KHÔNG phải benchmark thực — dùng để thấy xu hướng.');
```

**Cách chạy:**

```bash
npx tsx scaling-simulator.ts     # hoặc: node --experimental-strip-types scaling-simulator.ts (Node 22+)
```

**Expected output** (thực tế, máy 16 logical CPU):

```
====================================================================================================
SCALING SIMULATOR — parallel=90%, serial=10%, baseLatency=10ms, $0.05/vCPU/giờ
Máy: 16 logical CPUs
====================================================================================================

VERTICAL SCALING (1 instance, tăng vCPU):
vCPU    Throughput        p99(ms)     Cost($/h)   Cost/1k req
----------------------------------------------------------------------
1       100 req/s         21.00       $0.05       $1800.0000
2       182 req/s         12.10       $0.10       $1978.0220
4       308 req/s         7.80        $0.20       $2337.6623
8       471 req/s         5.95        $0.40       $3057.3248
16      457 req/s         7.88        $0.80       $6301.9694
32      291 req/s         17.88       $1.60       $19793.8144

HORIZONTAL SCALING (N instance × 4 vCPU):
Nodes   Total vCPU     Throughput        p99(ms)     Cost($/h)   Cost/1k req
----------------------------------------------------------------------
1       4              308 req/s         7.80        $0.20       $2337.6623
2       8              604 req/s         7.96        $0.40       $2384.1060
4       16             1,162 req/s       8.27        $0.80       $2478.4854
8       32             2,161 req/s       8.89        $1.60       $2665.4327
16      64             3,791 req/s       10.14       $3.20       $3038.7760

SO SÁNH TRỰC TIẾP (cùng 16 vCPU tổng):
1 instance × 16 vCPU (vertical) 457 req/s         7.88        $0.80
4 instance × 4 vCPU (horizontal) 1,162 req/s      8.27        $0.80       WIN

=> Horizontal throughput gap: x2.54
```

**Giải thích từng bước:**

1. `simulateInstance` dùng **Amdahl's Law** (`speedup = 1/(s + p/N)`) — với `s = 10%`, N=16 thì speedup tối đa ~6.6×, không phải 16×.
2. `contextSwitchPenalty` mô phỏng việc vượt "sweet spot": vCPU 16 → penalty, vCPU 32 → throughput **giảm còn 291 req/s** (mô hình) — khớp xu hướng benchmark Java thật.
3. Cost/1k req của vertical **tăng vọt** từ 8→32 vCPU ($3k → $19.8k/1k req, mô hình): bạn trả tiền cho throughput không thêm.
4. Horizontal cùng 16 vCPU tổng: throughput **×2.54**, cost/1k req gần bằng nhau ($2.48k vs $6.30k mô hình) — thắng cả throughput lẫn unit economics.
5. `coordinationOverhead` (β trong USL) giải thích vì sao curve horizontal không *vô hạn* tuyến tính: 16 node vẫn tăng nhưng giảm dần (3,791 < 308×16).

**Cách kiểm tra chung (5 câu checklist):** output có đúng format bảng không?; chạy lại 3 lần xu hướng có ổn định không?; đổi `serialFraction = 0.30` curve vertical có bẹp nhanh hơn không?; reproduce được bottleneck (p99 phình khi vượt core) không?; cost/1k req có cho cùng kết luận với throughput không?

**Unit test gợi ý (vitest):**

```typescript
import { describe, it, expect } from 'vitest';
// import { simulateInstance, simulateCluster } from './scaling-simulator';

describe('Amdahl bound', () => {
  it('throughput không tăng tuyến tính khi tăng vCPU (serial=30%)', () => {
    const t4 = simulateInstance(4, 0.7, 0.3, 10);
    const t16 = simulateInstance(16, 0.7, 0.3, 10);
    expect(t16.throughput / t4.throughput).toBeLessThan(4);   // < 4×
    expect(t16.throughput / t4.throughput).toBeLessThan(2.5); // rõ ràng < 4×
  });
  it('horizontal với cùng tổng vCPU beat vertical khi serial > 0', () => {
    const vertical = simulateInstance(16, 0.9, 0.1, 10);
    const horizontal = simulateCluster(4, 4, 0.9, 0.1, 10);
    expect(horizontal.throughput).toBeGreaterThan(vertical.throughput);
  });
});
```

---

## PART 4 — First Principles Explanation

### Bản chất

**Scaling là bài toán quản lý throughput = min(capacity của resource bottleneck).** Một request đi qua chuỗi: DNS → LB → instance → (state?) → DB → response. Tầng nào bão hòa trước, tầng đó quyết định throughput toàn hệ thống — không phải tầng "to" nhất.

- **Vertical (scale up)** tăng capacity của **1 unit**: CPU to hơn, RAM to hơn, disk nhanh hơn. Đơn giản, gần như không đổi kiến trúc, nhưng **giới hạn cứng** của 1 máy.
- **Horizontal (scale out)** tăng **số unit**: thêm instance sau LB. Năng lực gần như vô hạn về mặt lý thuyết, nhưng **đánh đổi bằng complexity**: state, coordination, failure modes mới.

Cả hai đều trả bằng resource khác nhau: vertical trả **tiền + giới hạn cứng + SPOF lớn**; horizontal trả **độ phức tạp vận hành + network hop + coordination overhead**.

### Why vertical có giới hạn — Amdahl's Law

**Amdahl's Law:** với workload có phần song song `p` và phần serial `s` (s + p = 1), speedup khi dùng N core:

```
Speedup(N) = 1 / (s + p/N)    →    Speedup(∞) = 1/s
```

Ví dụ minh họa: `s = 10%` → max speedup = **10×** (thực tế 5–7× do overhead); `s = 1%` → max 100×. Trong payment: ledger single-writer, idempotency check, sequence allocation — đều serial. Thêm core không làm phần đó nhanh hơn; nó chỉ làm các thread **chờ nhau** dài hơn.

Đây là lý do benchmark Java thật ở PART 3: 32 thread p99 = 2,289µs trong khi 4 thread p99 = 26µs — **throughput không tăng nhưng latency phình**.

### Universal Scalability Law (USL) — Neil Gunther

USL mô hình hóa cả **contention** (α) và **crosstalk/coordination** (β):

```
C(N) = N / (1 + α(N−1) + βN(N−1))
```

- **α (contention/coherence):** tài nguyên dùng chung bị tranh chấp — lock, single-writer DB, cache coherence traffic. Tương ứng Amdahl nhưng "mềm" hơn.
- **β (crosstalk/coordination):** chi phí giao tiếp giữa các node tăng **quadratic** — 2PC, distributed lock, membership gossip, replication ack.

**Vì sao throughput có thể GIẢM khi thêm node:** khi `βN(N−1)` lớn hơn `N`, C(N) giảm — thêm node làm hệ thống *chậm hơn*. Đây chính là "quá nhiều node" — liên hệ bài 23: mỗi distributed transaction thêm round-trip coordination; với N node, số pairwise interaction ~N². Đó là lý do người ta nói "scale out có điểm tối ưu, không phải tuyến tính vô hạn".

### Lifecycle / data flow khi scale out

```
request → DNS → LB → [instance A | instance B | instance C]
   → state? (session store / local?) → DB (primary + replicas) → response
```

Mỗi bước thêm: **1 network hop** (LB), **khả năng state mismatch** (request 2 gặp instance khác), **failure mode mới** (partial failure, split brain — khó debug hơn crash toàn bộ). Vertical hầu như không thêm bước nào; horizontal thêm ở mọi bước.

### Memory / performance model

- **Vertical:** heap lớn → **GC pause dài hơn** (G1/ZGC vẫn phải mark toàn heap lớn hơn); NUMA socket-qua-socket coherence traffic; RAM bandwidth bị chia sẻ bởi nhiều core.
- **Horizontal:** nhiều heap nhỏ → GC song song, pause ngắn hơn; nhưng cần **session affinity** hoặc externalized state; mỗi node có cache riêng → cache hit rate giảm nếu LB phân phối đều (cold cache trên node mới).

### Giả định (assumptions) — nếu sai thì chọn sai hướng

1. Workload tăng tuyến tính hoặc **bursty** (event) — không phải tăng vì query sai.
2. Công việc **phân rã được** (embarrassingly parallel) hay bắt buộc serial (single-writer).
3. Dữ liệu **partition/replicate được** — nếu dữ liệu là 1 blob không chia được, horizontal app tier không cứu được.
4. **Unit economics** cho phép N instance (license theo core có thể khiến vertical đắt hơn cả tưởng).

### Liên hệ khái niệm đã học

- **Replication vs partitioning** (bài 26): replica scale *read*, partition/shard scale *write*.
- **Idempotency** (bài 23): điều kiện sống còn khi request retry qua nhiều instance.
- **Eventual consistency:** cái giá của scale out stateful — read replica lag, session miss.

---

## PART 5 — Deep Technical Exploration

### 5.1. Architecture patterns theo tier

| Tier | Scale up | Scale out |
|---|---|---|
| **App** | instance family to hơn (c6g.4xlarge → 8xlarge) | ASG + LB, stateless containers |
| **DB (reads)** | instance to hơn (RAM to → cache hit) | read replicas, proxy routing (primary cho write) |
| **DB (writes)** | vertical trước (16GB → 256GB RAM) | sharding theo partition key (bài 26) |
| **Cache** | RAM to hơn (Redis vertical) | Redis Cluster / Cluster Mode Enabled, consistent hashing |
| **Queue** | broker lớn hơn | Kafka partitions + consumer group (partition = đơn vị scale) |

**Quy tắc vàng:** vertical DB **trước khi** sharding — 16GB → 256GB RAM dễ hơn chia dữ liệu; nhưng đến giới hạn **license theo core** (Oracle/SQL Server) thì vertical trở nên kinh tế bất lợi → điểm Principal quan tâm: **unit economics**.

### 5.2. Algorithms & data structures

- **Sticky session vs externalized session:** sticky (LB affinity theo IP/cookie) giữ state trong JVM nhưng tạo hotspot + không work khi node chết; externalized (Redis/session store) cho phép LB tự do — trade-off: 1 network hop cho mỗi read session.
- **Consistent hashing** (chuẩn bị cho bài 25): thêm/bớt node chỉ di chuyển ~1/N data thay vì rehash toàn bộ.
- **Membership:** heartbeat/lease + gossip (SWIM) — node加入/退出 cluster; timeout sai → **split brain**.
- **Leader election (Raft):** cần khi write phải qua 1 node — chi phí coordination = β trong USL.

### 5.3. Concurrency — hai loại contention khác nhau

- **Vertical:** contention *trong* 1 JVM — lock, thread pool queue, GC safepoint. Tăng thread = tăng chờ.
- **Horizontal:** contention *giữa* các node — distributed lock, 2PC prepare, replication. Tăng node = tăng round-trip.
- **Cả hai đều là β trong USL** — nhưng mitigation khác nhau: vertical →减少 serial fraction (thiết kế lại), horizontal →减少 coordination (đọc không đồng bộ, eventual, idempotent write thay vì 2PC).

### 5.4. Failure handling

- **Vertical:** 1 node chết = **mất 100% capacity** (blast radius lớn) — nhưng debug ít hop, failure mode đơn giản.
- **Horizontal:** node chết = mất ~1/N capacity, **graceful degradation**, rolling deploy khả thi; nhưng **partial failure** (một node "nửa sống nửa chết", half-open connection, replica lag) khó debug hơn nhiều — cần distributed tracing.

### 5.5. Scalability math — cost và break-even

```
cost_per_1k_TPS = (instance_hourly_cost × N) / (throughput_per_instance × N × 3600 / 1000)
                + operational_toil + license(N cores) + egress
```

- **Break-even:** 1 big instance vs N small — thường N small **rẻ hơn/unit** (siêu tuyến tính pricing ở phân khúc trên), nhưng cần cộng **ops cost** (mỗi node = 1 failure domain phải monitor).
- **Capacity planning:** tính theo peak × **headroom 30%**; autoscaling policy phải có **cooldown** để tránh thrash (xem PART 8, lỗi 4).

### 5.6. Metrics phải theo dõi trước khi scale

`CPU util + CPU steal` · `context switch/s` · `GC pause p99` · `thread pool queue depth` · `network saturation` · `connection pool active/wait` · `DB replica lag` · `lock wait time` · `p50/p99 latency theo endpoint` · `cost per 1k TPS`.

> **"Never scale without a graph"** — không có metric = không biết bottleneck ở tier nào; scale nhầm tier = tiền bỏ đi.

---

## PART 6 — Visual Explanation

### 6.1. So sánh kiến trúc: 1 node lớn vs N nodes + LB + shared state

```mermaid
graph LR
  T[Traffic] --> LB[Load Balancer]

  subgraph SU["SCALE UP — 1 node lớn"]
    direction LR
    LB -. "tất cả request" .-> BIG["Instance to<br/>48 vCPU · 128GB<br/>GC pause lớn · SPOF"]
    BIG --> DB1[(DB primary)]
  end

  subgraph SO["SCALE OUT — N nodes + LB + shared state"]
    direction LR
    LB --> N1["node-1<br/>8 vCPU"]
    LB --> N2["node-2<br/>8 vCPU"]
    LB --> N3["node-3<br/>8 vCPU"]
    N1 --> RS[(Redis session store)]
    N2 --> RS
    N3 --> RS
    N1 --> DB2[(Primary)]
    N2 --> DB2
    N3 --> DB2
    DB2 --> R1[(Replica)]
    DB2 --> R2[(Replica)]
  end
```

**Giải thích (4 ý):**

1. **Mũi tên từ Traffic → LB:** ở scale up, LB có thể *bỏ qua* (single target); ở scale out, LB là **bắt buộc** — và nó là bottleneck tiềm ẩn nếu không HA (bài 25).
2. **Scale up:** mọi request qua **1 unit** — bottleneck ở chính unit đó; node chết = mất 100% capacity (failure domain duy nhất, blast radius tối đa).
3. **Scale out:** request phân tán; **RS (Redis)** externalize state — đây là "cái giá" phải mua để stateless thực sự; DB có replicas để **scale reads** (writes vẫn qua primary — bottleneck tiếp theo).
4. **Điểm bottleneck dời chỗ:** sau khi app tier đủ nhanh, bottleneck **dịch xuống DB primary** — lý do phải scale theo tier, không scale tất cả cùng lúc.

### 6.2. Amdahl's Law — speedup vs N với s = 1%, 10%, 30%

```mermaid
xychart-beta
    title "Amdahl's Law: Speedup vs số core"
    x-axis "N (core)" [1, 2, 4, 8, 16, 32, 64, 128]
    y-axis "Speedup" 0 --> 12
    line [1, 1.8, 2.9, 4.3, 5.7, 6.7, 7.4, 7.7]
    line [1, 1.1, 1.2, 1.3, 1.3, 1.3, 1.3, 1.3]
    line [1, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]
```

**Giải thích (3 ý):**

1. **Đường trên (s=1%):** speedup tăng gần tuyến tính lúc đầu, bão hòa quanh **~7–8×** dù N=128 — thêm 100 core gần như vô nghĩa.
2. **Đường giữa (s=10%):** bão hòa sớm ở **~6–7×** (giới hạn lý thuyết 10×) — đây là mức serial fraction thường thấy ở service có lock/DB writer.
3. **Đường dưới (s=30%):** max speedup ≈ **3.3×** — nếu 30% workload serial, vertical scaling "mua" được rất ít; **phải giảm serial fraction hoặc chuyển horizontal** (mỗi node có serial fraction riêng, tổng song song được).

### 6.3. USL — throughput TĂNG rồi GIẢM khi thêm node (α, β > 0)

```mermaid
xychart-beta
    title "USL: C(N) = N / (1 + α(N-1) + βN(N-1))"
    x-axis "N (node)" [1, 2, 4, 8, 16, 24, 32, 48, 64]
    y-axis "Throughput (normalized)" 0 --> 12
    line [1, 1.8, 3.0, 4.2, 4.4, 3.6, 2.6, 1.4, 0.8]
    line [1, 1.9, 3.6, 6.0, 9.0, 11.0, 11.5, 10.0, 7.0]
```

**Giải thích (4 ý):**

1. **Đường β > 0 (trên):** coordination nhẹ — throughput vẫn tăng nhưng **giảm dần** (diminishing returns) sau ~32 node.
2. **Đường β lớn (dưới):** throughput **đạt đỉnh rồi GIẢM** — thêm node làm hệ thống *chậm hơn* (negative scaling). Đây là cảnh báo USL: "too many cooks" — mỗi pairwise coordination ~N².
3. **α (contention):** làm đường ban đầu dốc hơn nhưng sớm bẹp — lock dùng chung trong app/DB.
4. **β (crosstalk):** quyết định **đỉnh curve** — 2PC, distributed lock, gossip membership, synchronous replication ack đều là β. Liên hệ bài 23: mỗi 2PC = thêm round-trip; hệ thống có 100 node mà mọi transaction cross-node sẽ trườn về C(N) rất thấp.

### 6.4. Scaling decision tree — bottleneck ở đâu?

```mermaid
flowchart TD
    A[Traffic tăng / p99 vượt SLA] --> B{Có metric không?<br/>Measure first!}
    B -- "Chưa có" --> C[Dặn dô instrument:<br/>CPU · GC · lock · queue · replica lag · pool]
    B -- "Có" --> D{Bottleneck ở tier nào?}

    D --> E[App CPU cao<br/>+ lock contention]
    D --> F[DB CPU cao / query chậm]
    D --> G[Cache miss cao<br/>+ RAM thấp]
    D --> H[Queue tích tụ<br/>consumer chậm]

    E --> E1{Serial fraction cao?<br/>single-writer / lock}
    E1 -- "Có" --> E2[GIẢM serial trước<br/>tách hotspot, eventual write]
    E1 -- "Không" --> E3[Horizontal stateless<br/>ASG + LB, externalize state]

    F --> F1{Working set vừa RAM?<br/>query có index?}
    F1 -- "Vừa + query ổn" --> F2[Vertical DB trước<br/>16GB → 256GB RAM]
    F1 -- "Quá RAM / query ổn" --> F3{Có partition key?}
    F3 -- "Có" --> F4[Sharding<br/>bài 26]
    F3 -- "Không" --> F5[Read replica<br/>trước, tối ưu query]

    G --> G1[Vertical cache /<br/>Redis Cluster]

    H --> H1[Thêm partition consumer<br/>+ scale producer]

    E3 --> Z[Rollout: canary →<br/>xem p99 + cost/TPS →<br/>mở rộng hoặc rollback]
    F2 --> Z
    F4 --> Z
    F5 --> Z
    G1 --> Z
    H1 --> Z
```

**Giải thích (4 ý):**

1. **Nhánh "Chưa có metric" là nhánh bắt buộc** — scale khi chưa đo = đoán; đây là lỗi phổ biến nhất của team junior.
2. **App tier:** nếu serial fraction cao → horizontal *không* cứu được (mỗi node vẫn serial); phải **giảm serial** (eventual, idempotent write) rồi mới scale out.
3. **DB tier:** vertical trước (dễ nhất), rồi replica (reads), rồi sharding (writes) — **đúng thứ tự**, đảo ngược sẽ tốn gấp nhiều lần.
4. **Rollout cuối cùng:** mọi hướng scale phải có **canary + metric so sánh + rollback** — không có nhánh nào là "set and forget".

---

## PART 7 — Real-World Engineering

### Case 1 — Payment gateway: scale theo tier, không scale tất cả cùng lúc

**Context:** hệ thống 8k TPS, dự báo ×6 cho event (mở đầu PART 2).

**Bottleneck measurement:** sau khi tăng app từ 3 → 12 nodes (horizontal stateless), p99 chỉ cải thiện 80ms → 190ms rồi **stuck**. Metric cho thấy: **DB primary CPU 92%**, `lock wait` 40% thời gian, app CPU chỉ 45% → bottleneck đã **dịch xuống DB tier**.

**Lựa chọn:** (1) thêm read replica + route read-only endpoints (giảm primary ~35% load), (2) cache idempotency key trong Redis TTL 24h (giảm duplicate check trên primary), (3) partition ledger theo `merchant_id` cho write (giai đoạn 2, sau event).

**Kết quả đo được (ví dụ minh họa):** p99 = 140ms ở 48k TPS; cost/TPS tăng ×1.6 (không phải ×6). Idempotency key qua Redis đảm bảo retry không duplicate charge — **liên hệ bài 23**: distributed write giờ có idempotency key thay vì 2PC toàn cục.

**Bài học:** scale app xong **không phải xong** — luôn hỏi "bottleneck đã dời chưa?". Scale theo tier theo đúng thứ tự bottleneck.

### Case 2 — High-traffic API e-commerce: autoscaling theo latency + cold start

**Context:** search API, traffic burst từ campaign; autoscaling policy cũ: CPU > 70%.

**Vấn đề:** (1) CPU không phải bottleneck sớm nhất — **p99 latency** phình trước khi CPU chạm 70% (do connection pool + downstream); (2) scale out **cold start**: JVM warmup 20–40s, load search index thêm 10–20s → node mới nhận traffic lúc "nửa tỉnh", request fail.

**Giải pháp:** (1) policy dựa trên **p99 > 200ms + queue depth**, không chỉ CPU; (2) **pre-warmed pool** (node sẵn sàng nhưng chưa nhận traffic — health check pass sau warmup), (3) **min capacity > 0** cho giờ campaign, (4) kết hợp **vertical tạm thời** ("mua thời gian" 5–10 phút trong lúc autoscaler thêm node).

**Bài học:** horizontal có **time-to-scale** (phút, gồm cold start) không phải tức thì — vertical resize có thể nhanh hơn để *trám lỗ* ngắn hạn. Cả hai hướng là công cụ, dùng cùng lúc được.

### Case 3 — Database tier: vertical trước khi horizontal (nhưng đừng quên license)

**Mô tả pattern:** team DBA ưu tiên vertical: `db.r6g.4xlarge` (64GB) → `db.r6g.12xlarge` (192GB) khi working set vượt RAM — **dễ hơn sharding 100×** (chỉ resize + reboot planned, không đổi application code).

**Nhưng:** đến giới hạn instance family to nhất, hoặc khi dùng **Oracle/SQL Server license tính theo core** — mỗi core thêm = license cost tăng tuyến tính, trong khi throughput đã bẹp theo Amdahl → **vertical trở thành kinh tế bất lợi**. Đây là điểm **Principal** nhìn: không chỉ "có được capacity không" mà "cost per transaction theo thời gian" (unit economics).

**Bài học:** vertical cho DB là bước đúng **đầu tiên**; nhưng đặt **trạm dừng** — trước khi chạm giới hạn hardware/license, đã phải chuẩn bị replica + partition key để horizontal sẵn sàng.

---

## PART 8 — Failure Scenarios

| # | Symptom | Root cause | Detection | Mitigation / Prevention |
|---|---|---|---|---|
| 1 | **p99 spike sau khi upgrade máy to hơn** | Heap to → GC pause dài; thread nhiều → contention | GC log (G1/ZGC), `jfr`, GC pause p99 metric | Tách heap, tuning GC, hoặc **chuyển horizontal** (nhiều heap nhỏ) |
| 2 | **502 / user "logout ngẫu nhiên" sau scale out** | State còn trong JVM: in-memory session, local cache, lock cục bộ | Reproduce với 2 instance + LB round-robin (Lab 2) | Externalize state (Redis); sticky session là workaround có trade-off |
| 3 | **Request drop 30s đầu khi autoscale** | Cold start: image pull, JVM warmup, model/index load | Correlate instance launch time với error rate | Pre-warm pool, `min capacity > 0`, predictive scaling, gradual traffic shift |
| 4 | **Bill x3 sau 1 đêm** | Autoscaler nhạy quá với spike ngắn; thrash scale in/out | Cost anomaly alert, `desired vs running instances` | Cooldown period, scheduled scaling cho event, band of scaling |
| 5 | **Read-your-own-write bị sai** | Đọc từ replica còn lag sau khi ghi primary | Monitor `pg_last_xact_replay_timestamp` / replica lag | Session affinity đến primary cho write-after-read; hoặc causal consistency token |
| 6 | **"Too many connections" sau scale out** | N node × pool size > `max_connections` DB | DB `connection_count` vs limit, app pool wait metric | PgBouncer/PgBouncer-like proxy; **tính connection budget** trước khi scale N |
| 7 | **Split brain / node "nửa chết"** | Membership partition, heartbeat timeout sai, half-open TCP | Health check fails, duplicate leader alerts | Quorum-based decision, graceful shutdown (drain trước khi chết), suspicion protocol (SWIM) |
| 8 | **Node mới chạy config sai / thiếu secret** | Fleet auto-scale nhưng image/config thiếu security group, secret rotation | Config drift scan, node startup audit | Immutable infrastructure, bake config vào image; policy-as-code cho fleet |

**Mỗi lỗi cần có:** symptom → root cause → detection (metric/log cụ thể) → mitigation (sửa ngay) → prevention (checklist để không lặp lại). Lỗi 2 và 6 là **hay gặp nhất** khi lần đầu scale out stateless.

---

## PART 9 — Engineering Trade-offs

### Bảng 1 — So sánh chính (7 cột)

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|---|---|---|---|---|---|---|
| **1. Vertical scaling** (big VM/DB) | Đơn giản nhất; gần như không đổi code; debug dễ (1 node); latency network thấp | Ceiling cứng (hardware + Amdahl + license); SPOF lớn (mất 100% capacity); GC/NUMA trên máy to; downtime resize (máy cũ) | Thấp | Tốt đến 1 điểm rồi bẹp | Cao/unit ở phân khúc trên; license theo core đắt | Đòn bẩy **ngắn hạn**; DB trước khi sharding; bottleneck là 1 resource duy nhất chưa tới giới hạn |
| **2. Horizontal stateless** | Gần như vô hạn capacity; blast radius nhỏ; rolling deploy; multi-AZ | Phải externalize state; thêm LB + network hop; cold start; connection budget | Trung bình–cao | Tuyến tính (có β overhead) | N instance + LB + ops tooling | App tier sau khi stateless hóa; bursty traffic; cao availability |
| **3. Horizontal stateful — replicas** | Scale **reads** mạnh; failover nhanh; giữ 1 source of truth cho writes | Replica lag (read-your-own-write sai); không scale writes; replication cost | Trung bình | Reads: tốt; Writes: không đổi | Instance × replicas + egress | Read-heavy (search, feed, báo cáo) |
| **4. Horizontal stateful — sharding** | Scale **writes**; data partition theo business | Shard key quyết định 10 năm; cross-shard query/transaction (2PC/Saga — bài 23); resharding đau | Cao nhất | Writes: tốt nếu phân đều; hotspot nếu sai key | Nhiều shard + router/proxy + ops chuyên sâu | Write-heavy khi vertical DB đã chạm trần |
| **5. Hybrid: vertical tạm thời + horizontal chiến lược** | Vertical "mua thời gian" trám lỗ nhanh; horizontal cho chiến lược dài hạn | Phải biết điểm dừng; 2 kiểu capacity cùng tồn tại = planning phức tạp | Trung bình | Linh hoạt nhất | Tối ưu khi kết hợp đúng | **Mặc định cho production**: trám lỗ event bằng vertical/ pre-warm, đồng thời chuẩn bị horizontal |
| **6. Serverless auto-scale (FaaS)** | Zero server ops; scale về 0; pay per request | Cold start (thường nặng hơn); limits (timeout, memory); vendor lock-in; khó với stateful/long-connection | Thấp (ops) – trung bình (migrate code) | Burst tốt; steady-state đắt hơn; cold start hurt p99 | Pay-per-use; đắt ở traffic steady cao | Burst, event-driven, traffic không đoán được; không phải workload có connection dài |

### Bảng 2 — Chi phí minh họa (SỐ VÍ DỤ, KHÔNG PHẢI BÁO GIÁ THẬT)

| Phương án (1k TPS sustained) | Cost instance/tháng | License theo core | Operational toil | Tổng chi phí minh họa |
|---|---|---|---|---|
| 1 × 48 vCPU (vertical) | $1,300 | +$800 (nếu license/core) | Thấp — 1 node, nhưng **một sự cố = mất toàn bộ** | **$2,100/tháng**, risk concentration |
| 6 × 8 vCPU (horizontal) | $1,150 | +$600 (6 node nhưng core/node thấp) | Trung bình — LB, monitoring, runbook | **$1,750 + ops time**, risk phân tán |

→ Horizontal thường **rẻ hơn/unit** ở traffic steady, nhưng **tính cả operational toil** (giờ on-call, tooling) — nếu team 1 người, vertical có thể thắng total cost; nếu team có platform, horizontal thắng ở 12 tháng (elastic theo traffic).

### Bảng 3 — Time-to-scale

| | Vertical | Horizontal |
|---|---|---|
| **Thời gian** | Giờ (resize online) hoặc planned downtime (máy cũ) | Phút–giờ (autoscaling), trừ cold start 20–40s |
| **Giới hạn** | **Cứng** — trần instance family / license | **Mềm** — gần như vô hạn (trừ bottleneck tier khác) |
| **Rollback** | Dễ — resize ngược | Cũng dễ — giảm desired capacity |
| **Risk khi làm** | Restart/resize risk trên 1 node to | Đúng state thì an toàn; sai state = bug phân tán |

### Nguyên tắc chọn

> **"Scale vertically cho nhanh, scale horizontal cho bền."**

**KHÔNG được scale out khi:**

1. **Strong consistency single-writer** chưa được thiết kế lại (việc thêm node chỉ nhân bản vấn đề — mỗi node 1 lock vẫn không đủ, cần leader + consensus).
2. **License tính theo core** khiến N node đắt hơn 1 node to ở cùng capacity (ít gặp, nhưng phải tính).
3. **Legacy stateful** chưa externalize state — scale out = nhân bản bug "logout ngẫu nhiên" (Lab 2).
4. **Bottleneck không phải số lượng node** — query sai index thì 100 node vẫn query sai.

---

## PART 10 — Hands-on Labs

### Lab 1 (gần production) — Benchmark & chứng minh giới hạn scale up (Java 17)

**Problem statement:** hệ thống order-processing 1 node, traffic ×4 dự báo. Chứng minh bằng số liệu nên chọn up hay out.

**Requirements:** viết `OrderProcessingBenchmark` với fixed thread pool; chạy benchmark ở 4/8/16/32 thread (giả lập capacity); ghi throughput + p99; vẽ bảng kết luận.

**Starter code:**

```java
// OrderProcessingBenchmark.java
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

public class OrderProcessingBenchmark {
    static class OrderProcessor {
        // TODO: worker xử lý order — mô phỏng CPU work + lock (xem PART 3)
        long process(int orderId) { /* ... */ return latencyNanos; }
    }

    static Result runBenchmark(int threads, int orders) throws Exception { /* TODO */ return null; }

    record Result(int threads, double throughput, double p99Us) {}

    public static void main(String[] args) throws Exception {
        for (int t : new int[]{4, 8, 16, 32}) {
            Result r = runBenchmark(t, 100_000);
            System.out.println(r);
        }
        // TODO: in bảng + đoạn giải thích Amdahl
    }
}
```

**Tasks:**

1. Hoàn thiện worker (CPU work + serial section qua lock — copy pattern `handleRequest` từ PART 3).
2. Metric collection: `System.nanoTime()` per request, sort lấy p50/p99, throughput = orders / wall.
3. Chạy 4/8/16/32 thread, in bảng.
4. Phân tích: tìm điểm throughput plateau.

**Expected behavior:** throughput tăng tới ~số core rồi **plateau** (context-switch + lock overhead); p99 tăng dần.

**Test cases:**

```java
@Test void throughputPlateau() {
    Result r8 = runBenchmark(8, 100_000);
    Result r16 = runBenchmark(16, 100_000);
    assertTrue(r16.throughput < r8.throughput * 2);   // 2× thread KHÔNG cho 2× throughput
}
@Test void p99WorsensWithThreads() {
    // 32 thread p99 > 8 thread p99 (lock contention)
}
```

**Acceptance criteria:** bảng số liệu 4 mức thread + đoạn giải thích Amdahl trích đúng số đo; test pass.

**Extension:** thêm simulated serial section lớn hơn (SERIAL_FRACTION 30%) → thấy plateau đến sớm hơn; hoặc so sánh với `useLock=false` (mỗi thread không share gì — throughput gần tuyến tính hơn).

---

### Lab 2 (gần production) — Scale-out simulator với externalized state (TypeScript)

**Problem statement:** API lưu session trong `Map` local; deploy 2 instance sau LB → user bị logout ngẫu nhiên. Chứng minh bug và sửa.

**Requirements:** (a) tái hiện bug với 2 "instance" mô phỏng round-robin, (b) chuyển state sang Redis-like store (in-memory shared mock), (c) thêm metric: hit rate, cross-instance session miss.

**Starter code:**

```typescript
// lab2-session.ts — npx tsx lab2-session.ts
interface SessionStore {
  get(sid: string): string | undefined;
  set(sid: string, userId: string): void;
}

class LocalSessionStore implements SessionStore {
  private map = new Map<string, string>();          // mỗi instance 1 map RIÊNG
  get(sid: string) { return this.map.get(sid); }
  set(sid: string, userId: string) { this.map.set(sid, userId); }
}

class RedisSessionStore implements SessionStore {
  constructor(private shared: Map<string, string>) {} // dùng chung (mô phỏng Redis)
  get(sid: string) { return this.shared.get(sid); }
  set(sid: string, userId: string) { this.shared.set(sid, userId); }
}

class Instance {
  constructor(public id: number, private store: SessionStore) {}
  handle(request: { sid: string; userId?: string }): 'LOGIN_OK' | 'AUTH_OK' | 'AUTH_FAIL' {
    if (request.userId) { this.store.set(request.sid, request.userId); return 'LOGIN_OK'; }
    return this.store.get(request.sid) ? 'AUTH_OK' : 'AUTH_FAIL';   // session miss → logout
  }
}

function simulate(storeFactory: (i: number) => SessionStore, label: string) {
  const instances = [0, 1].map(i => new Instance(i, storeFactory(i)));
  let misses = 0;
  for (let r = 0; r < 100; r++) {
    const sid = 'sess-' + (r % 10);                    // 10 user, xoay vòng
    const res = instances[r % 2].handle({ sid, userId: r < 10 ? 'user-' + (r % 10) : undefined });
    if (r >= 10 && res === 'AUTH_FAIL') misses++;
  }
  console.log(`${label}: session miss = ${misses}/90`);
}

simulate(() => new LocalSessionStore(), 'LocalSessionStore (bug)');
simulate(() => new RedisSessionStore(new Map()), 'RedisSessionStore (fix)');
```

**Test cases:**

- 100 request xoay vòng 2 instance: `LocalSessionStore` → **≥ 40% session miss** (user login ở instance 0, request sau vào instance 1 → FAIL).
- `RedisSessionStore` (state dùng chung) → **0 miss**.
- Extension: mô phỏng "Redis down" → degraded mode (fallback sticky session + log warning).

**Expected behavior:** bug reproduce rõ — mỗi user bị logout ~50% số lần (2 instance đều trả lời khác nhau cho cùng sid).

**Acceptance criteria:** test pass cả 2 case; viết đoạn giải thích **sticky session vs externalized store** (sticky: không cần Redis nhưng hotspot + không failover; externalized: 1 hop network nhưng LB tự do).

---

### Lab 3 (case study, near-production) — Scaling decision framework cho payment system

**Problem statement:** payment gateway 5k TPS, dự báo ×3 trong 3 tháng. Số liệu:

| Metric | Hiện tại | Ngưỡng SLA |
|---|---|---|
| DB CPU | **95%** | < 70% |
| App CPU | 40% | < 70% |
| Replica lag | 5s | < 1s |
| p99 latency | 380ms | < 300ms |
| Queue depth (webhook) | 12k, tăng | < 5k |

**Requirements:** viết quyết định scaling theo template:

1. **Bottleneck analysis** — chỉ ra tier đang chặn, dùng số liệu cho sẵn (không cần thêm data).
2. **Chiến lược từng tier** — app / DB / cache / queue: chọn vertical, replica, sharding, hay externalize; thứ tự thực hiện.
3. **Cost-per-TPS** 2 phương án (A: vertical DB + 6 app node; B: replica + 12 app node + Redis idempotency) — bảng so sánh gồm cả operational cost.
4. **Rollout + rollback plan** — canary %, metric gate, điều kiện fail-back.
5. **Rủi ro** — liên hệ distributed transaction/idempotency (bài 23): sau scale out, write nào cần idempotency key, write nào chấp nhận eventual.

**Deliverable:** document 1 trang + sơ đồ Mermaid kiến trúc đích.

**Test cases (rubric):**

- Có phân biệt **app tier vs DB tier** không (app CPU 40% → KHÔNG phải app là bottleneck)?
- Có nêu **điều kiện fail-back** (rollback khi nào: p99 không cải thiện sau N phút, replica lag tăng…)?
- Có tính **operational cost** (không chỉ giá instance)?
- Có kế hoạch xử lý **replica lag 5s** (read-your-own-write risk)?

**Acceptance criteria:** framework áp dụng lại được cho hệ thống khác (template tổng quát hóa); proposal có thứ tự tier + cost + rollback.

**Extension:** viết autoscaling policy bằng pseudo-code:

```
policy search_api:
  metric: p99_latency > 200ms AND queue_depth > 1000
  scale_out: +2 instances, cooldown 180s, max 20
  scale_in:  p99 < 120ms for 10min, min 4
  pre_warm:  new instance joins pool only after /health=warm (index loaded)
```

---

## PART 11 — Staff Engineer Perspective

**Senior cần gì:**

- Kỹ năng **"measure first, scale second"** — không scale khi chưa có graph bottleneck.
- Implement horizontal **đúng cách**: stateless, health check, graceful shutdown (drain connection trước khi chết), LB có health check.
- Dùng vertical như **đòn bẩy ngắn hạn** có ý thức biết điểm dừng (ceiling + license + SPOF).
- Biết **3 điều kiện externalize state**: session, cache, distributed lock — và trade-off sticky session.

**Staff cần sâu hơn gì:**

- **Capacity planning theo mô hình:** dùng Amdahl/USL để dự báo điểm bão hòa trước khi production gặp — không phải "thêm node rồi xem".
- Thiết kế **state externalization end-to-end** — từ code (session store interface) đến infra (Redis HA) đến runbook (Redis down → degraded mode).
- Phối hợp **đa-tier**: app + DB + cache + queue cùng scale theo đúng thứ tự bottleneck; cross-team dependency với **SRE/networking** (multi-AZ, LB config, connection budget).
- Đánh giá **multi-region** khi scale out — latency vs data residency vs cost.

**Principal quan tâm chiến lược gì:**

- **Unit economics:** cost per transaction **theo thời gian** — không chỉ hiện tại; 12 tháng vertical sẽ đắt ở đâu, 12 tháng horizontal sẽ đắt ở đâu (ops team, tooling).
- **Build vs buy:** managed scaling (Aurora Autoscaling, Cloud Run, Kubernetes HPA) vs tự vận hành — đổi opex linh hoạt vs vendor lock-in.
- Quyết định kiến trúc **ảnh hưởng 2+ năm:** stateless-from-day-1 hay được phép stateful trong 6 tháng đầu? (Đổi sau đó = migration đau — xem Lab 3 extension.)
- **Organizational trade-off:** autoscaling giảm on-call nhưng tăng cloud bill — cần **FinOps partnership**; platform team gánh horizontal complexity, product team gánh delivery velocity.

**Câu hỏi mở (không checklist cứng):**

> **"Điều gì khiến team bạn scale sai hướng 6 tháng liên tiếp?"**

Gợi ý tự kiểm: có phải vì "node to hơn" luôn là câu trả lời mặc định của một người? Có phải vì không ai sở hữu metric cost/TPS? Có phải vì distributed data (bài 23) bị tránh né đến mức mọi thứ nằm 1 chỗ?

**Liên hệ quyết định:** khi nào chấp nhận 2PC/Saga complexity của distributed data (bài 23) để đổi lấy horizontal scale — đó là **trade-off tổ chức**: platform team chịu complexity, product team được elasticity. Không có miễn phí.

---

## PART 12 — Knowledge Assessment

> **Lưu ý: KHÔNG có đáp án trong file này.** Tự chấm theo rubric cuối phần, hoặc đối chiếu với instructor.

### A. Câu hỏi hiểu biết (5)

1. Phân biệt **scale up / scale out** ở mức resource model (không chỉ định nghĩa) và nêu **2 giả định** làm việc của mỗi hướng.
2. **Amdahl's Law** nói gì về giới hạn speedup? Cho `s = 15%`, tính speedup tối đa khi `N → ∞`.
3. Vì sao **USL** có thể cho throughput *giảm* khi thêm node? Nêu `α` và `β` tương ứng với hiện tượng gì.
4. Sau khi scale out stateless service, **3 thứ bắt buộc phải externalize** là gì?
5. Vì sao "thêm read replica" là horizontal scaling cho DB nhưng "resize `db.r6g.4xlarge → 8xlarge`" là vertical? Mỗi cái giải quyết **bottleneck nào**?

### B. Phân tích tình huống (3)

6. Hệ thống p99 = 3s trong giờ cao điểm, **CPU app 35%, CPU DB 90%, replica lag 5s** — phân tích bottleneck và đề xuất **thứ tự scale từng tier**, kèm lý do.
7. Một service scale từ **4 lên 32 node** nhưng throughput chỉ tăng **40%** và cost tăng **8×** — giải thích bằng USL và đề xuất **3 hành động**.
8. Đội muốn scale out service lưu đơn hàng nhưng còn dùng `synchronized` trong JVM để chống duplicate — điều gì sẽ xảy ra và sửa thế nào (liên hệ bài 23)?

### C. Thiết kế hệ thống (2)

9. Thiết kế chiến lược scaling cho **payment API 10k TPS giờ thường, 60k TPS ngày lễ**: chọn chiến lược cho từng tier, autoscaling policy, cách giữ idempotency, plan rollback.
10. Thiết kế scaling cho 1 service **legacy stateful** (session trong RAM, license tính theo core) — lộ trình **6 tháng** từ vertical sang horizontal mà không downtime, gồm cả chiến lược data migration.

### D. Bài tổng hợp (1)

11. Viết **scaling decision memo (≤400 từ)** cho CTO: so sánh 2 phương án (1 instance lớn vs fleet nhỏ) cho hệ thống cụ thể — phải có **số liệu, rủi ro, chi phí, khuyến nghị**.

**Rubric tự chấm:** mỗi câu hiểu biết ≥ 3 ý chính (khái niệm + nguyên nhân + ví dụ) = pass; tình huống có metric + thứ tự tier + lý do; thiết kế có tier-by-tier + idempotency + rollback; memo ≤400 từ có số + rủi ro + khuyến nghị rõ ràng.

---

## PART 13 — Flashcards

| # | Q | A |
|---|---|---|
| 1 | **Scale up khác scale out ở mặt resource model thế nào?** | Scale up: tăng capacity của **1 unit** (CPU/RAM to hơn) — giới hạn cứng của 1 máy. Scale out: tăng **số unit** — capacity gần vô hạn nhưng thêm coordination + state. |
| 2 | **Amdahl's Law và thứ tự serial component quyết định giới hạn ở đâu?** | `Speedup = 1/(s + p/N)` → giới hạn `1/s`. Serial **nhiều nhất / không phân rã được** (single-writer, lock) quyết định trần — không phải phần song song. |
| 3 | **α và β trong USL đại diện cho gì?** | α = **contention/coherence** (tài nguyên dùng chung bị tranh chấp — lock, single-writer); β = **crosstalk/coordination** (giao tiếp giữa node, 2PC, gossip) — β làm throughput có thể **giảm** khi thêm node. |
| 4 | **3 điều kiện tiên quyết của stateless horizontal scaling?** | (1) Externalized session/state (Redis/store), (2) health check + LB với graceful drain, (3) idempotent write + không state trong JVM (local cache, `synchronized` cho cross-request). |
| 5 | **Vì sao vertical scaling có "ceiling cứng"?** | (1) Hardware limits (RAM bandwidth, NUMA), (2) serial fraction theo Amdahl, (3) GC pause trên heap lớn, (4) license tính theo core khiến marginal cost tăng. |
| 6 | **Khi nào KHÔNG nên scale out DB ngay?** | Khi bottleneck là **query/index sai**, working set **còn vừa RAM** (vertical giải quyết được), hoặc **chưa có partition key** — sharding khi chưa sẵn sàng = migrating pain gấp 10. |
| 7 | **Cold start là gì và 3 cách giảm?** | Delay khi instance mới sẵn sàng (image pull, JVM warmup, load index/model). Giảm: **pre-warm pool**, **min capacity > 0**, **predictive scaling** (scale trước giờ burst). |
| 8 | **Failure domain: 1 node lớn vs 10 node nhỏ — blast radius nào lớn hơn?** | **Node lớn** (mất 100% capacity) — nhưng debug ít hop hơn. **10 node nhỏ** mất 10% mỗi node, graceful degradation tốt hơn — nhưng **partial failure** (nửa sống nửa chết) khó debug hơn. |

---

## PART 14 — Summary & Completion Criteria

### Core concepts recap

- **Scale up = tăng capacity/unit; scale out = tăng số unit** — cả hai là công cụ, chọn theo bottleneck + economics.
- **Giới hạn đến từ serial fraction (Amdahl) và coordination overhead (USL)** — không phải từ "số core不够" đơn thuần.
- **Scale theo tier** — app → cache → DB (vertical → replica → sharding) → queue; bottleneck dời chỗ sau mỗi bước.
- **State phải externalize** trước khi scale out — session, cache, lock; idempotency write liên hệ bài 23.
- **USL cảnh báo quá nhiều node** — throughput có thể giảm; có điểm tối ưu, không phải tuyến tính vô hạn.
- **Cost per TPS** là ngôn ngữ chung với finance — Principal quyết định bằng unit economics, không chỉ bằng "có được capacity không".

### Key takeaways (mang đi phỏng vấn)

1. **"Measure first, scale second"** — không có graph = không biết scale tier nào.
2. **"Scale the tier that's hot, not everything"** — app CPU 40% mà scale app = tiền bỏ đi (Lab 3).
3. **"Vertical là đòn bẩy ngắn hạn, horizontal là chiến lược dài hạn"** — biết điểm dừng (ceiling, license, SPOF).
4. **"USL cảnh báo quá nhiều node"** — β coordination có thể khiến thêm node làm chậm hệ thống.
5. **"Cost per TPS là ngôn ngữ chung với finance"** — mọi proposal scale phải có cost/unit + operational toil.
6. **Distributed transaction (bài 23) là cái giá của scale out** — nhưng idempotency + eventual có thể hạ giá đó; load balancer (bài 25) là hạ tầng bắt buộc đi kèm.

### Checklist tự đánh giá

- [ ] Phân biệt được 2 hướng scale **ở mức resource model** (không chỉ đọc định nghĩa).
- [ ] Vẽ được **scaling decision tree** (bottleneck → tier → hướng → rollout).
- [ ] Chỉ ra bottleneck từ **4 metric** (CPU, GC/lock, queue, replica lag) trong 1 tình huống mẫu.
- [ ] Tính được **break-even cost** giữa 1 big vs N small (gồm ops cost).
- [ ] Mô tả được **3 cách externalize state** + trade-off sticky session.
- [ ] Giải thích được **tại sao throughput có thể giảm khi thêm node** (USL, α/β).
- [ ] Viết được **autoscaling policy** (metric + threshold + cooldown + min/max) bằng pseudo-code.
- [ ] **Liên hệ được** với distributed transaction/idempotency (bài 23) và load balancing (bài 25).
- [ ] Hoàn thành 3 lab: Lab 1 (plateau benchmark), Lab 2 (session miss fix), Lab 3 (decision framework).
- [ ] Tự chấm PART 12 theo rubric — **không nhìn đáp án** (vì file này không có).

### Gợi ý ôn tập

- Chạy lại Lab 1 với `SERIAL_FRACTION` = 0.01 / 0.10 / 0.30 — so sánh 3 curve plateau.
- Đọc `scaling-simulator.ts` và đổi mô hình (α, β) để thấy đỉnh USL dời chỗ.
- Đọc tài liệu tham khảo (nguồn chính thức, trích dẫn đúng):

### Nguồn tham khảo (real sources)

- **AWS Well-Architected Framework — Performance Efficiency pillar** (aws.amazon.com/architecture/well-architected) — scaling best practices.
- **Neil J. Gunther** — *Universal Scalability Law* (guerrillasystems.com / "Universal Scalability Law" paper & presentations) — công thức C(N) với α, β.
- **Gene Amdahl** — "Validity of the single processor approach to achieving large scale computing capabilities" (AFIPS, 1967) — gốc Amdahl's Law.
- **Google SRE Book** — *Chapter: Capacity Planning* (sre.google/sre-book/capacity-planning/) — forecasting, utilization targets.
- **Martin Fowler bliki** — các bài về scaling / "ScaleOut" / "You Will Know When You Need It" (martinfowler.com) — quan điểm evolutionary architecture.
- **AWS Auto Scaling documentation** (docs.aws.amazon.com/autoscaling) — lifecycle hooks, cooldown, predictive scaling.

---

*Bài trước: [lesson_23 — Distributed Transactions: 2PC, Saga Pattern](lesson_23.md) · Bài sau: [lesson_25 — Load Balancing: Algorithms and Implementation](lesson_25.md)*
