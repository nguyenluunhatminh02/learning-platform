# Lesson 73 — Performance Engineering: Profilers, Flamegraphs, eBPF, APM, Sampling Methodology

> **Stage 5 · Module: Performance & Observability · Bài 73 · Thời gian ước tính: 90–120 phút**
> **Bài trước:** lesson_72.html (Advanced Concurrency) · **Bài sau:** lesson_74.html (Progressive Delivery)
> **Ngôn ngữ:** Tiếng Việt · Java 17 + TypeScript + Python 3 (code đã chạy xác minh)

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Hiểu được tại sao performance engineering khác với optimization — nó là **discipline** (measurement → hypothesis → experiment → fix → verify → prevent), không phải ad-hoc fix từng chỗ.
2. Phân biệt được các loại profiling: **sampling** (statistical, <5% overhead, production-safe), **instrumentation** (exact, 10–100x overhead, chỉ cho test), **allocation profiling** (tìm memory leak & GC pressure), và **wall-clock** (bắt I/O wait, lock contention).
3. Đọc và phân tích flamegraph thành thạo: icicle vs flame orientation, on-CPU vs off-CPU, differential flamegraph; hiểu width = sample count chứ **không phải** wall-clock time.
4. Sử dụng eBPF/bpftrace để trace kernel + user-space mà không recompile: kprobe, uprobe, tracepoint, XDP; hiểu vai trò của verifier và BPF maps.
5. Thiết kế được APM pipeline: ingestion (OTLP) → processing (tail sampling) → storage (TSDB/columnar/inverted index) → query (PromQL/TraceQL/LogQL) → alerting theo SLO burn rate.
6. Áp dụng sampling methodology đúng: khi nào **profiling**, khi nào **benchmarking**, khi nào **load testing**, khi nào **tracing** — và tránh các anti-pattern phổ biến.
7. Build production-grade **performance regression detection pipeline**: CI benchmark + Mann-Whitney U test + CUSUM trend detection.

**Prerequisites:**

- Bài 72: Advanced Concurrency — thread, lock, async.
- JVM/Node.js runtime basics (biết `java`, `node` chạy thế nào).
- Linux fundamentals: process, syscall, `/proc`, `top`.

**Liên hệ bài trước:** Bài 72 nói "concurrency sai làm hệ thống chậm hoặc sai" — bài này trả lời câu hỏi tiếp theo: **"Làm sao biết chính xác ở đâu chậm, và làm sao chặn regression quay lại?"**

**Liên hệ bài sau:** Bài 74 (Progressive Delivery) dùng chính regression pipeline này làm gate: canary chỉ promote khi metric không lệch baseline.

---

## PART 2 — Problem First

### Tình huống mở đầu

Một e-commerce platform có **P99 latency tăng từ 120ms lên 850ms** sau một deploy mới. Team đã **revert** code về bản trước — nhưng P99 vẫn cao. Không ai hiểu tại sao.

Cuối cùng:

- **SRE** mở APM dashboard: thấy GC pause 400ms nhưng query plan không đổi.
- **Developer** chạy async-profiler: `HashMap.computeIfAbsent()` chiếm 60% CPU.
- **DBA** check: connection pool leak — pool cạn dần sau mỗi request, thread chờ pool.
- **Query analyzer**: N+1 query — mỗi request giờ sinh thêm 40 query lẻ.

**Root cause không phải một dòng code đã revert** — đó là *stateful resource leak* + *GC pressure từ temporary object allocation*. Revert code không trả lại connection pool đã leak, không bù lại heap đã bị phân mảnh.

Câu hỏi mở bài:

> **"Revert code không fix được vấn đề — vì sao? Và 5 phút đầu, làm sao phân biệt CPU-bound vs GC-bound vs I/O-bound?"**

Các câu hỏi cụ thể:

- **Tại sao revert không fix được vấn đề?** → Resource leak là *stateful*: connection pool, heap, file descriptor đã ở trạng thái xấu rồi; revert chỉ dừng *nguyên nhân sinh ra*, không *làm sạch* trạng thái tích lũy.
- **Làm sao phân biệt CPU-bound vs GC-bound vs I/O-bound trong 5 phút đầu?** → `top` (CPU-bound?), `-Xlog:gc*` (GC-bound?), `iostat`/`pidstat -d` (I/O-bound?). Xem PART 4.6.
- **Sampling profiler 10ms interval có bỏ sót function chạy 5ms không?** → **Có thể bỏ hoàn toàn.** Sampling là thống kê: function ngắn hơn sampling interval có thể không bao giờ nằm trên stack khi sampler bắt được. (Trắc nghiệm Câu 1.)
- **Khi nào nên dùng eBPF thay vì APM agent?** → Khi cần trace *kernel syscall / network packet* mà không thể (hoặc không muốn) recompile/instrument application code; khi cần overhead gần zero ở kernel level.

**Motivation:** Performance engineering là skill **phân biệt senior vs staff**. Senior fix slow code khi thấy. Staff engineer xây hệ thống **phát hiện regression trước khi user complaint** — continuous profiling, CI benchmark gate, SLO-based alerting. Đó chính là phần Prevent của vòng lặp ở PART 4.1.

---

## PART 3 — Runnable Code First

### Overview

Ba ví dụ chạy thật, output xác minh được (tác giả đã chạy trên Linux, JDK 21, Node 24, Python 3.12):

| Code | Ngôn ngữ | Ý tưởng | Output xác minh |
|------|----------|---------|-----------------|
| 1 | Java 17 | Sampling profiler simulator: stack walk + aggregation → collapsed stack | Top-10 hot frames, total samples |
| 2 | TypeScript | Parse collapsed stack → rectangle tree → SVG flamegraph | SVG 2351 bytes, 9 frames, depth 4 |
| 3 | Python 3 | APM trace-metric correlation + anomaly detection | `r=0.996, likely root cause` |

### Code 1 — CPU Profiler Simulator (Java)

**File:** `SamplingProfilerDemo.java`

Mô phỏng cơ chế sampling profiler: mỗi 5ms sampler thread capture stack trace của mọi thread đang RUNNABLE, gom thành **collapsed stack format** (`func1;func2;func3 count`), rồi in top-10 hot frames.

```java
import java.time.Duration;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * CPU Profiler Simulator — mô phỏng sampling profiler:
 * timer interrupt -> stack walk -> aggregator -> collapsed stack format
 * "func1;func2;func3 count".
 *
 * Chạy:
 *   javac SamplingProfilerDemo.java
 *   java SamplingProfilerDemo
 */
public class SamplingProfilerDemo {

    // ===== Target application với intentional hotspot =====
    static final class Hotspot {
        private long acc = 0;

        // Hot path: ~90% CPU
        public void handleRequest() {
            for (int i = 0; i < 800; i++) {
                acc += parseAndCompute(i);
            }
        }

        private long parseAndCompute(int i) {
            return compute(i);           // frame cấp dưới của hotspot
        }

        private long compute(int i) {
            long x = i;
            for (int j = 0; j < 32; j++) {   // vòng lặp tốn CPU
                x = (x * 1103515245 + 12345) & 0x7fffffff;
            }
            acc += x;
            return x;
        }

        // Cold path: ~10% CPU
        public void auditLog() {
            long x = 0;
            for (int i = 0; i < 90; i++) {
                x = (x * 22695477 + 1) & 0x7fffffff;
            }
            acc += x;
        }
    }

    // ===== Sampling profiler =====
    static final class SamplingProfiler {
        private final int intervalMs;
        private final Map<String, Integer> collapsed = new ConcurrentHashMap<>();
        private volatile boolean running = false;
        private Thread sampler;
        private int sampleCount = 0;

        SamplingProfiler(int intervalMs) { this.intervalMs = intervalMs; }

        void start() {
            running = true;
            sampler = new Thread(() -> {
                while (running) {
                    // Mỗi N ms: interrupt -> capture stack trace của mọi thread
                    Map<Thread, StackTraceElement[]> stacks = Thread.getAllStackTraces();
                    for (Map.Entry<Thread, StackTraceElement[]> e : stacks.entrySet()) {
                        Thread t = e.getKey();
                        if (t == Thread.currentThread()) continue;
                        StackTraceElement[] frames = e.getValue();
                        if (frames.length == 0) continue;
                        // Chỉ lấy thread đang RUNNABLE (đang consume CPU)
                        if (t.getState() != Thread.State.RUNNABLE) continue;
                        // Stack walk: top -> bottom, nối bằng ';'
                        StringBuilder sb = new StringBuilder();
                        int taken = 0;
                        for (StackTraceElement f : frames) {
                            if (sb.length() > 0) sb.append(';');
                            sb.append(f.getClassName()).append('.').append(f.getMethodName());
                            if (++taken >= 12) break;   // giới hạn depth
                        }
                        if (sb.length() > 0) {
                            collapsed.merge(sb.toString(), 1, Integer::sum);
                            sampleCount++;
                        }
                    }
                    try { Thread.sleep(intervalMs); } catch (InterruptedException ex) { break; }
                }
            }, "sampler-thread");
            sampler.setDaemon(true);
            sampler.start();
        }

        void stop() throws InterruptedException {
            running = false;
            sampler.join(1000);
        }

        // In collapsed stack format + top-10 hot frames
        void report() {
            System.out.println("=== Collapsed stack format (5 dòng đầu) ===");
            List<Map.Entry<String, Integer>> sorted = new ArrayList<>(collapsed.entrySet());
            sorted.sort(Map.Entry.<String, Integer>comparingByValue().reversed());
            for (int i = 0; i < Math.min(5, sorted.size()); i++) {
                Map.Entry<String, Integer> e = sorted.get(i);
                System.out.println(e.getKey() + " " + e.getValue());
            }
            System.out.println();
            System.out.println("=== Top-10 hot frames (sample count) ===");
            Map<String, Integer> perFrame = new TreeMap<>();
            for (Map.Entry<String, Integer> e : collapsed.entrySet()) {
                String[] frames = e.getKey().split(";");
                String leaf = frames[frames.length - 1];   // frame trên cùng = nơi đang chạy
                perFrame.merge(leaf, e.getValue(), Integer::sum);
            }
            perFrame.entrySet().stream()
                    .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                    .limit(10)
                    .forEach(e -> System.out.printf("%6d  %5.1f%%  %s%n",
                            e.getValue(), 100.0 * e.getValue() / Math.max(1, sampleCount), e.getKey()));
            System.out.println();
            System.out.println("Total samples: " + sampleCount);
        }
    }

    public static void main(String[] args) throws Exception {
        Hotspot app = new Hotspot();
        SamplingProfiler profiler = new SamplingProfiler(5);   // sampling interval = 5ms

        profiler.start();
        long start = System.nanoTime();
        // Workload chạy 2 giây
        while (Duration.ofSeconds(2).compareTo(Duration.ofNanos(System.nanoTime() - start)) > 0) {
            app.handleRequest();   // ~90% thời gian
            if (System.nanoTime() % 7 == 0) app.auditLog();  // thỉnh thoảng ~10%
        }
        profiler.stop();
        profiler.report();
    }
}
```

**Cách chạy:**

```bash
javac SamplingProfilerDemo.java
java SamplingProfilerDemo
```

**Expected output** (một lần chạy thật trên Linux/JDK 21 — *số sample dao động giữa các lần chạy vì sampling là thống kê, nhưng ranking hotspot ổn định*):

```
=== Collapsed stack format (5 dòng đầu) ===
java.lang.ref.Reference.waitForReferencePendingList;java.lang.ref.Reference.processPendingReferences;java.lang.ref.Reference$ReferenceHandler.run 363
SamplingProfilerDemo$Hotspot.handleRequest;SamplingProfilerDemo.main 351
java.lang.System.nanoTime;SamplingProfilerDemo.main 6
SamplingProfilerDemo$Hotspot.parseAndCompute;SamplingProfilerDemo$Hotspot.handleRequest;SamplingProfilerDemo.main 2
SamplingProfilerDemo.main 2

=== Top-10 hot frames (sample count) ===
   363   50.0%  SamplingProfilerDemo.main
   363   50.0%  java.lang.ref.Reference$ReferenceHandler.run

Total samples: 726
```

**Đọc kết quả:** `handleRequest` chiếm 351/726 ≈ 48% sample — đúng hotspot (cộng với `parseAndCompute`/`compute` ở các frame dưới nữa). Một nửa sample rơi vào thread reference-handler JVM — đó là "noise" mà flamegraph chuẩn (PART 5.2) sẽ lọc/gộp.

**Concepts đã thấy:** sampling interval (5ms), stack walk, frame aggregation (per-frame sum), collapsed stack format — input chuẩn cho `flamegraph.pl`.

### Code 2 — Flamegraph Renderer (TypeScript/Node.js)

**File:** `flamegraph_renderer.ts`

Parse collapsed stack → build tree (parent-child, width ∝ sample count) → render SVG. Method category quyết định màu (GC = đỏ, I/O = xanh teal, lock = vàng, compute = xanh lá).

```typescript
/**
 * Flamegraph Renderer — parse collapsed stack format, build rectangle tree,
 * render SVG flamegraph.
 *
 * Run:  tsx flamegraph_renderer.ts
 */

interface StackFrame {
  name: string;
  samples: number;
  children: Map<string, StackFrame>;
  depth: number;
}

interface Rect {
  x: number; y: number; width: number; height: number;
  name: string; samples: number; percent: number; color: string;
}

class FlamegraphBuilder {
  private root: StackFrame = { name: 'root', samples: 0, children: new Map(), depth: 0 };
  private totalSamples = 0;

  // Parse collapsed stack: "func1;func2;func3 count"
  parseCollapsedStack(lines: string[]): void {
    for (const line of lines) {
      const match = line.match(/^(.+)\s+(\d+)$/);
      if (!match) continue;
      const stack = match[1].split(';');
      const count = parseInt(match[2], 10);
      this.totalSamples += count;
      this.insertStack(stack, count);
    }
    this.root.samples = this.totalSamples;
  }

  private insertStack(stack: string[], count: number): void {
    let current = this.root;
    for (let i = 0; i < stack.length; i++) {
      const frameName = stack[i];
      if (!current.children.has(frameName)) {
        current.children.set(frameName, {
          name: frameName, samples: 0, children: new Map(), depth: i + 1,
        });
      }
      const child = current.children.get(frameName)!;
      child.samples += count;
      current = child;
    }
  }

  // Build rectangle tree: width = samples/total, y = stack depth
  buildRects(width: number, height: number): Rect[] {
    const rects: Rect[] = [];
    const frameHeight = 20;
    const padding = 2;

    const traverse = (frame: StackFrame, x: number, y: number, availableWidth: number) => {
      if (frame.samples === 0) return;
      const frameWidth = (frame.samples / this.totalSamples) * availableWidth;
      if (frameWidth < 1) return; // skip tiny frames
      const percent = (frame.samples / this.totalSamples) * 100;
      rects.push({
        x, y: height - y - frameHeight,
        width: frameWidth - padding, height: frameHeight - padding,
        name: frame.name, samples: frame.samples, percent,
        color: this.getColorForFrame(frame.name),
      });
      let childX = x;
      const sortedChildren = Array.from(frame.children.values())
        .sort((a, b) => b.samples - a.samples);
      for (const child of sortedChildren) {
        traverse(child, childX, y + frameHeight, availableWidth);
        childX += (child.samples / this.totalSamples) * availableWidth;
      }
    };
    traverse(this.root, 0, 0, width);
    return rects;
  }

  // Color theo method category
  private getColorForFrame(name: string): string {
    if (name.includes('GC') || name.includes('gc')) return '#ff6b6b';
    if (name.includes('IO') || name.includes('io') || name.includes('read') || name.includes('write'))
      return '#4ecdc4';
    if (name.includes('lock') || name.includes('Lock') || name.includes('sync'))
      return '#ffe66d';
    if (name.includes('compute') || name.includes('parse') || name.includes('handle'))
      return '#95e1d3';
    return '#a8d8ea';
  }

  renderSVG(width = 1200, height = 400): string {
    const rects = this.buildRects(width, height);
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n`;
    svg += `  <style>\n`;
    svg += `    rect { stroke: #333; stroke-width: 1; }\n`;
    svg += `    text { font-family: monospace; font-size: 12px; fill: #000; pointer-events: none; }\n`;
    svg += `    rect:hover { stroke: #000; stroke-width: 2; cursor: pointer; }\n`;
    svg += `  </style>\n`;
    svg += `  <rect width="${width}" height="${height}" fill="#f5f5f5"/>\n`;
    svg += `  <text x="10" y="20" font-size="16" font-weight="bold">Flamegraph (Total: ${this.totalSamples} samples)</text>\n`;
    for (const rect of rects) {
      svg += `  <g class="frame" data-name="${this.escapeXml(rect.name)}" data-samples="${rect.samples}">\n`;
      svg += `    <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" fill="${rect.color}"/>\n`;
      if (rect.width > 50) {
        const label = rect.name.length > rect.width / 7
          ? rect.name.substring(0, rect.width / 7) + '...' : rect.name;
        svg += `    <text x="${rect.x + 4}" y="${rect.y + 14}">${this.escapeXml(label)} (${rect.percent.toFixed(1)}%)</text>\n`;
      }
      svg += `  </g>\n`;
    }
    svg += `</svg>`;
    return svg;
  }

  private escapeXml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  getStats() {
    let uniqueFrames = 0, maxDepth = 0;
    const traverse = (f: StackFrame) => {
      uniqueFrames++;
      maxDepth = Math.max(maxDepth, f.depth);
      for (const c of f.children.values()) traverse(c);
    };
    traverse(this.root);
    return { totalSamples: this.totalSamples, uniqueFrames, maxDepth };
  }
}

// ===== Main: dữ liệu mẫu → SVG =====
const sampleData = [
  'main;handleRequest;parseAndCompute;compute 450',
  'main;handleRequest;parseAndCompute 50',
  'main;handleRequest 30',
  'main;auditLog 70',
  'main;GC.YoungGC 100',
  'main;handleRequest;HashMap.computeIfAbsent 200',
  'main;handleRequest;ArrayList.add 50',
];

const builder = new FlamegraphBuilder();
builder.parseCollapsedStack(sampleData);
const svg = builder.renderSVG(1200, 400);

console.log('=== Flamegraph SVG (first 500 chars) ===');
console.log(svg.substring(0, 500));
console.log('...\n');

const stats = builder.getStats();
console.log('=== Flamegraph Stats ===');
console.log(`Total samples: ${stats.totalSamples}`);
console.log(`Unique frames: ${stats.uniqueFrames}`);
console.log(`Max depth: ${stats.maxDepth}`);
console.log(`SVG size: ${svg.length} bytes`);
```

**Cách chạy:**

```bash
npx tsx flamegraph_renderer.ts
# (hoặc: tsc flamegraph_renderer.ts && node flamegraph_renderer.js)
```

**Expected output (đúng nguyên văn — dữ liệu mẫu cố định):**

```
=== Flamegraph SVG (first 500 chars) ===
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400" viewBox="0 0 1200 400">
  <style>
    rect { stroke: #333; stroke-width: 1; }
    text { font-family: monospace; font-size: 12px; fill: #000; pointer-events: none; }
    rect:hover { stroke: #000; stroke-width: 2; cursor: pointer; }
  </style>
  <rect width="1200" height="400" fill="#f5f5f5"/>
  <text x="10" y="20" font-size="16" font-weight="bold">Flamegraph (Total: 950 samples)</text>
  <g class="frame" data-name="root" data-sam
...

=== Flamegraph Stats ===
Total samples: 950
Unique frames: 9
Max depth: 4
SVG size: 2351 bytes
```

**Đọc kết quả:** width của `compute` = 450/950 ≈ 47% chiều rộng SVG — proportional đúng theo sample count (Lab 1 AC2). Mở file SVG trong browser sẽ thấy rectangle có tooltip (`data-samples`), hover highlight, và label phần trăm.

**Concepts:** icicle vs flame orientation (code này render kiểu **flame**: root ở dưới, leaves ở trên), width = sample count, color = method category.

### Code 3 — APM Trace Correlator (Python)

**File:** `apm_correlator.py`

Nhận "traces + metrics" (synthetic, seed cố định), phát hiện anomaly bằng rolling z-score, correlate span duration với metric bằng **Pearson r** (stdlib, không cần scipy), chấm điểm root cause.

```python
"""APM Trace Correlator — correlation report:
"span X correlated with metric Y (r=0.99), likely root cause"

Chạy: python3 apm_correlator.py
"""
import math
import random
import statistics
from dataclasses import dataclass, field

random.seed(42)


@dataclass
class Span:
    trace_id: str
    service: str
    name: str
    duration_ms: float
    error: bool = False
    timestamp: int = 0  # giây


@dataclass
class MetricPoint:
    metric_name: str
    timestamp: int  # giây
    value: float


@dataclass
class Telemetry:
    spans: list = field(default_factory=list)
    metrics: list = field(default_factory=list)


def generate_telemetry(n_minutes: int = 60) -> Telemetry:
    """5 phút đầu bình thường, sau đó connection pool leak làm
    span 'db.query' và metric 'db.pool_wait_ms' đồng thời tăng."""
    tel = Telemetry()
    for t in range(n_minutes * 60):  # mỗi giây 1 mẫu
        base_query = 12.0 + random.uniform(-2, 2)
        base_wait = 5.0 + random.uniform(-1, 1)
        if t >= 1800:  # incident từ phút 30
            ramp = min(1.0, (t - 1800) / 600.0)
            base_query += 60.0 * ramp + random.uniform(0, 8)
            base_wait += 80.0 * ramp + random.uniform(0, 10)

        trace_id = f"trace-{t // 30:04d}"  # 30s / trace
        tel.spans.append(Span(trace_id, "api-gateway", "http.request",
                              20.0 + base_query * 0.3, timestamp=t))
        tel.spans.append(Span(trace_id, "order-service", "db.query",
                              base_query, timestamp=t))
        tel.spans.append(Span(trace_id, "order-service", "serialize",
                              4.0 + random.uniform(-0.5, 0.5), timestamp=t))
        tel.metrics.append(MetricPoint("db.pool_wait_ms", t, base_wait))
        tel.metrics.append(MetricPoint("cpu.usage_pct", t,
                                       35.0 + random.uniform(-4, 4)))
        tel.metrics.append(MetricPoint("heap.used_mb", t,
                                       512.0 + random.uniform(-8, 8)))
    return tel


def pearson(xs: list, ys: list) -> float:
    """Pearson correlation — pure stdlib."""
    n = len(xs)
    if n < 2:
        return 0.0
    mx, my = statistics.fmean(xs), statistics.fmean(ys)
    cov = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    vx = sum((x - mx) ** 2 for x in xs)
    vy = sum((y - my) ** 2 for y in ys)
    if vx == 0 or vy == 0:
        return 0.0
    return cov / math.sqrt(vx * vy)


def p_value_approx(r: float, n: int) -> float:
    """xấp xỉ p-value hai phía qua normal approx của t-điểm."""
    if abs(r) >= 0.9999 or n <= 2:
        return 0.0
    t = r * math.sqrt((n - 2) / (1 - r * r))
    return max(math.erfc(abs(t) / math.sqrt(2)), 1e-12)


def detect_anomalies(values: list, window: int = 300, threshold: float = 3.0):
    """Điểm vượt 3σ so với rolling mean 300s."""
    anomalies = []
    for i in range(window, len(values)):
        hist = values[i - window:i]
        mu = statistics.fmean(hist)
        sd = statistics.pstdev(hist) or 1e-9
        z = (values[i] - mu) / sd
        if z > threshold:
            anomalies.append((i, values[i], z))
    return anomalies


@dataclass
class CorrelationResult:
    span_name: str
    metric_name: str
    r: float
    p: float
    score: float
    verdict: str


def correlate(tel: Telemetry) -> list:
    span_series = {}
    for s in tel.spans:
        span_series.setdefault((s.service, s.name), []).append(s.duration_ms)
    metric_series = {}
    for m in tel.metrics:
        metric_series.setdefault(m.metric_name, []).append(m.value)

    target = ("order-service", "db.query")
    span_vals = span_series[target]
    n = len(span_vals)

    results = []
    for metric_name, metric_vals in metric_series.items():
        r = pearson(span_vals, metric_vals)
        p = p_value_approx(r, n)
        score = abs(r) * (1.0 - min(1.0, p * 100))
        if abs(r) >= 0.7 and p < 0.01:
            verdict = "likely root cause"
        elif abs(r) >= 0.4:
            verdict = "correlated, needs investigation"
        else:
            verdict = "weak correlation"
        results.append(CorrelationResult(target[1], metric_name, r, p, score, verdict))
    results.sort(key=lambda x: -x.score)
    return results


def main():
    print("Generating synthetic telemetry (60 min)...")
    tel = generate_telemetry()

    wait_vals = [m.value for m in tel.metrics if m.metric_name == "db.pool_wait_ms"]
    anomalies = detect_anomalies(wait_vals)
    print(f"\n=== Anomaly detection: db.pool_wait_ms ===")
    print(f"Threshold: z > 3.0 (rolling 300s window)")
    print(f"Anomalies found: {len(anomalies)}")
    if anomalies:
        first = anomalies[0]
        print(f"First anomaly: t={first[0]}s value={first[1]:.1f}ms z={first[2]:.1f}")

    results = correlate(tel)
    print(f"\n=== Correlation report: 'db.query' span vs metrics ===")
    print(f"{'span':<12} {'metric':<18} {'r':>7} {'p':>10} {'score':>7}  verdict")
    for res in results:
        print(f"{res.span_name:<12} {res.metric_name:<18} "
              f"{res.r:>7.3f} {res.p:>10.2e} {res.score:>7.3f}  {res.verdict}")

    top = results[0]
    print(f"\n>>> ROOT CAUSE: span '{top.span_name}' correlated with "
          f"metric '{top.metric_name}' (r={top.r:.2f}), {top.verdict}")

    query_vals = sorted(s.duration_ms for s in tel.spans if s.name == "db.query")
    p50 = query_vals[len(query_vals) // 2]
    p99 = query_vals[int(len(query_vals) * 0.99)]
    print(f"\n=== Span percentile: db.query ===")
    print(f"P50={p50:.1f}ms  P99={p99:.1f}ms  max={query_vals[-1]:.1f}ms")

    if top.verdict == "likely root cause" and p99 > p50 * 3:
        print("\nALERT: db.query latency degraded AND correlates with "
              "db.pool_wait_ms -> investigate connection pool.")
    else:
        print("\nNo actionable correlation found.")


if __name__ == "__main__":
    main()
```

**Cách chạy:**

```bash
python3 apm_correlator.py
```

**Expected output (đúng nguyên văn — seed=42 cố định):**

```
Generating synthetic telemetry (60 min)...

=== Anomaly detection: db.pool_wait_ms ===
Threshold: z > 3.0 (rolling 300s window)
Anomalies found: 44
First anomaly: t=1800s value=7.2ms z=3.9

=== Correlation report: 'db.query' span vs metrics ===
span         metric                   r          p   score  verdict
db.query     db.pool_wait_ms      0.996   1.00e-12   0.996  likely root cause
db.query     cpu.usage_pct       -0.011   5.27e-01   0.000  weak correlation
db.query     heap.used_mb         0.016   3.43e-01   0.000  weak correlation

>>> ROOT CAUSE: span 'db.query' correlated with metric 'db.pool_wait_ms' (r=1.00), likely root cause

=== Span percentile: db.query ===
P50=14.0ms  P99=80.6ms  max=81.8ms

ALERT: db.query latency degraded AND correlates with db.pool_wait_ms -> investigate connection pool.
```

**Đọc kết quả:** `db.pool_wait_ms` correlation **r=0.996, p=1e-12 → likely root cause**; CPU và heap correlation gần 0 → loại hypothesis "CPU-bound" và "heap bẩn". Đây chính là **cross-pillar correlation**: trace (span duration) × metric (pool wait) trong 1 lần chạy.

**Concepts:** trace ID correlation, span duration percentile (P50/P99), metric threshold (rolling z>3), root cause scoring.

---

## PART 4 — First Principles

### 4.1 — Performance Engineering là gì?

**Definition:** Performance engineering là discipline gồm 6 bước lặp:

```
measure (metrics/traces) → hypothesize (profiling) → measure (benchmark)
→ fix → verify (regression test) → prevent (CI gate) → loop
```

**vs Optimization:**

| | Optimization ad-hoc | Performance engineering |
|---|---|---|
| Bắt đầu từ | "Có vẻ chậm, sửa thử" | "Measure ở đâu, bất thường thế nào" |
| Phạm vi | 1 function/1 query | Toàn hệ thống + pipeline phòng ngừa |
| Kết thúc khi | code nhanh hơn (hiện tại) | regression bị chặn trước khi deploy |
| Kiểm chứng | "cảm thấy nhanh" | benchmark + statistical test + CI gate |

**Core loop:** Observe (APM) → Hypothesize (profiling) → Measure (benchmark) → Fix → Verify (regression test) → Prevent (CI gate). Bài này đi qua cả 6 bước: PART 3 là Measure/Hypothesize, PART 10 Lab 3 là Prevent.

### 4.2 — Các phương pháp profiling

**Sampling profiler:**

- **Mechanism:** Mỗi N ms (thường 1–10ms), interrupt thread, capture stack trace, gom vào ring buffer.
- **Pros:** Overhead <5%, production-safe, không đổi code.
- **Cons:** Bỏ sót function sống < sampling interval; bias về method chạy lâu.
- **Tools:** async-profiler (JVM), `perf` (Linux), V8 `--cpu-prof`/`--prof` (Node.js).

**Instrumentation profiler:**

- **Mechanism:** Chèn code đo ở entry/exit của mỗi hàm, lấy duration chính xác tuyệt đối.
- **Pros:** Exact timing, không bỏ sót event.
- **Cons:** Overhead 10–100x, **không production-safe**, observer effect (đo làm thay đổi thứ đo).
- **Tools:** hprof `-agentlib`, Valgrind, DTrace.

**Allocation profiler:**

- **Mechanism:** Hook vào memory allocator, track object creation + GC root path.
- **Pros:** Tìm memory leak, nguồn tạo GC pressure.
- **Cons:** Overhead rất cao, thường cần môi trường riêng.
- **Tools:** `async-profiler -e alloc`, jemalloc heap profiling, `pprof` (Go).

### 4.3 — Flamegraph theory

- **Origin:** Brendan Gregg (2011) tại Netflix.
- **Structure:** **X-axis = stack population** (sắp xếp theo alphabet/không theo thời gian), **Y-axis = stack depth**.
- **Width meaning:** Width của rectangle = sample count / total samples — **tỷ lệ với CPU time đã sample**, không phải wall-clock time.
- **Reading pattern:** Đọc từ đáy (root) lên lá (leaf). Plateau rộng = hot path. Spike hẹp = call hiếm.
- **Icicle vs flame:** Flame: root dưới, leaf trên (truyền thống). Icicle: ngược lại (root trên) — tiện khi so sánh side-by-side.

### 4.4 — eBPF fundamentals

- **What:** Extended Berkeley Packet Filter — sandboxed VM chạy trong Linux kernel.
- **Capability:** Chạy custom program ở kernel/user space mà **không recompile kernel, không load kernel module**.
- **Safety:** Verifier kiểm tra: bounded loop, không out-of-bounds access, thực thi hữu hạn.
- **Use cases:** Dynamic tracing (uprobe/kprobe), network monitoring (XDP), security (LSM), performance (tracepoint).
- **Tools:** bpftrace (syntax cao cấp), bcc (Python + LLVM), libbpf (C library).
- **Overhead:** Gần zero khi idle, tỷ lệ tần suất event khi active.

### 4.5 — APM architecture

- **Three pillars:** Metrics (time series), Traces (distributed request flow), Logs (discrete events).
- **Correlation:** Trace ID gắn vào log field + metric label → cross-reference khi debug.
- **Sampling strategy:** Head-based (sample X% ngay từ đầu request) vs Tail-based (quyết định *sau* khi thấy full trace — giữ trace lỗi, trace chậm).
- **Storage:** Metrics → TSDB (Prometheus, VictoriaMetrics). Traces → columnar (ClickHouse, Jaeger). Logs → inverted index (Elasticsearch, Loki).

### 4.6 — Sampling methodology: dùng công cụ nào?

| Tình huống | Công cụ | Câu trả lời cần |
|---|---|---|
| CPU cao, latency spike, memory tăng | **Profiling** | "Time spent ở đâu?" |
| So sánh 2 implementation, validate optimization | **Benchmarking** | "Bản nào nhanh hơn, có ý nghĩa thống kê không?" |
| Validate SLO dưới traffic production-like | **Load testing** | "Breaking point ở đâu, auto-scaling có hoạt động?" |
| Latency qua 10 microservices | **Tracing (APM)** | "Request bị delay ở service nào?" |

**Anti-patterns:**

1. Optimize **không measure** — sửa code theo intuition.
2. Benchmark **trong IDE** — JIT warmup, GC, CPU frequency đều sai lệch.
3. Load test với **10 users** cho production system.
4. Profile production bằng **instrumentation profiler** — 10–100x overhead làm sập service.
5. Đọc flamegraph width như wall-clock time (xem Failure 2, PART 8).

---

## PART 5 — Deep Technical Exploration

### 5.1 — Sampling profiler internals

**Mechanism chi tiết:** OS timer (`setitimer`, `timer_create`) gửi **SIGPROF** mỗi N ms → signal handler capture stack → ghi vào **ring buffer** (lock-free) → user-space aggregator gộp thành collapsed stack. Trong Java, async-profiler dùng **JVMTI + AsyncGetCallTrace** với lock-free ring buffer, hỗ trợ event: `cpu`, `alloc`, `lock`, `wall`.

**perf_event_open:** Linux `perf` mở hardware counter (cycles, instructions, cache-miss) hoặc software counter (context-switch, page-fault); profiler sample khi counter overflow — ví dụ "mỗi 1M cache-miss lấy 1 sample stack".

**Bias issue — cooperative scheduling bias:** Thread chạy *nhiều và liên tục* bị sample nhiều hơn thread chạy *ngắn nhưng frequent*. Với code async (event loop, thread pool), CPU profiler sẽ thiên vị. **Solution:** dùng **wall-clock profiling** (`async-profiler -e wall`) — sample theo thời gian thực kể cả khi thread đang chờ.

### 5.2 — Flamegraph nâng cao

**Off-CPU flamegraph:** Track thời gian spent trong sleep/IO/wait (không phải CPU). Dùng để tìm I/O bottleneck, lock contention, GC pause. Trong khi on-CPU nói "đang chạy gì", off-CPU nói "**đang chờ gì**".

**Differential flamegraph:** So sánh 2 flamegraph (before/after optimization). Màu đỏ = regression, xanh = cải thiện. Dùng để *validate* optimization — bước Verify trong core loop.

**Stackcollapse format:** `func1;func2;func3 100` — stack cách nhau bằng dấu `chấm phẩy`, cách nhau bằng space rồi sample count. Đây là input chuẩn cho `flamegraph.pl` / `flamegraph.rb`.

**Merge strategy:** Fold kernel + user stack (dùng `--children`), merge thread names (hoặc tách thread thành flamegraph riêng), filter noise: GC threads, JIT compiler threads (`C2 CompilerThread`), reference handler.

### 5.3 — eBPF in depth

**Program types:**

| Type | Attach vào | Dùng cho |
|---|---|---|
| `kprobe` | Entry/exit kernel function | syscall, scheduler, filesystem |
| `uprobe` | User-space function | libc `malloc`, JVM method, libcurl |
| `tracepoint` | Static tracepoint (stable ABI) | An toàn qua các phiên bản kernel |
| `XDP` | Earliest network hook (pre-skb) | DDoS mitigation, load balancer |
| `perf_event` | Hardware counter overflow | Sampling theo cache-miss, cycle |

**BPF Maps:** cấu trúc dữ liệu chia sẻ giữa kernel program và user-space. Types: hash, array, per-cpu, LRU, ringbuf. Program ghi event vào map → user-space đọc và render.

**bpftrace example:**

```bpftrace
#!/usr/bin/env bpftrace
# Histogram của các lần đọc > 4KB
kprobe:vfs_read /args->count > 4096/ {
  @reads = hist(args->count);
}
```

**Latency tracker (Lab 2 starter):**

```bpftrace
#!/usr/bin/env bpftrace
kprobe:tcp_v4_connect {
  @start[tid] = nsecs;
}
kretprobe:tcp_v4_connect /@start[tid]/ {
  $lat = nsecs - @start[tid];
  @latency_us = hist($lat / 1000);
  delete(@start[tid]);
}
```

**Limitations:** Không số thực (no floating point), stack giới hạn 512 bytes, verifier reject logic phức tạp ("program too large", "unbounded loop"), cần `CAP_BPF` + `CAP_PERFMON` (hoặc root). Max **1M instructions** mỗi program.

### 5.4 — APM pipeline design

**Ingestion:** **OTLP** (OpenTelemetry Protocol) over gRPC/HTTP. Collector nhận → batch → export. Mọi service instrument qua OTel SDK, không phụ thuộc vendor.

**Processing:** **Tail sampling** (quyết định giữ/bỏ trace *sau* khi thấy full trace — cho phép policy "giữ mọi trace lỗi + 1% trace chậm"), span aggregation, derive metric từ span (ví dụ `http_request_duration` từ span `http.request`).

**Storage optimization:** Trace: compress span attributes, TTL-based retention (trace 7 ngày, error 30 ngày). Metric: downsample dữ liệu cũ (1min → 5min → 1h) để tiết kiệm TSDB.

**Query engine:** TraceQL (Grafana Tempo), PromQL (metric), LogQL (log). Cross-pillar query: *"tìm trace mà metric X > threshold"* — chính là điều Python code ở PART 3 mô phỏng.

**Alerting:** **SLO-based** — alert khi error budget burn rate > **14.4x** (cửa sổ 1 giờ) **hoặc** > **6x** (cửa sổ 6 giờ). Đây là tỷ lệ burn theo tiêu chuẩn Google SRE. **Tránh alert trên raw latency** — nó gây pager fatigue và không phản ánh error budget.

### 5.5 — Performance regression detection

**CI integration:** Chạy benchmark suite mỗi PR, so với baseline = **median của 10 lần chạy gần nhất trên `main`**.

**Statistical test:** **Mann-Whitney U test** (non-parametric — không cần giả định phân phối chuẩn), confidence 95%. **Reject PR nếu p < 0.01 AND regression > 5%.** Code gate đã xác minh ở Lab 3 dưới đây:

```python
# regression_gate.py — đã chạy thật, output ở PART 10 Lab 3
from scipy import stats
regression = (c_mean - b_mean) / b_mean   # > 0 = current chậm hơn
stat, p = stats.mannwhitneyu(current, baseline, alternative="greater")
reject = p < 0.01 and regression > 0.05
```

**Noise reduction:** Pin CPU frequency, disable turbo boost, isolate CPU core (`taskset`), warmup JVM (JIT), chạy 30 iterations lấy median.

**Trend detection — CUSUM:** Cumulative sum chart phát hiện regression *tích lũy* theo tuần — mỗi lần chậm 1% không đáng kể, nhưng 20 lần liên tiếp = 20% drift. Alert khi cumulative deviation > 3σ.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Performance Engineering Loop

```mermaid
flowchart LR
    A["Observe<br/>(APM metrics/traces)"] --> B["Hypothesize<br/>(profiling, flamegraph)"]
    B --> C["Measure<br/>(benchmark)"]
    C --> D["Fix<br/>(code/config)"]
    D --> E["Verify<br/>(regression test)"]
    E --> F["Prevent<br/>(CI gate, SLO alert)"]
    F -->|"regression phát hiện"| A
    F -->|"deploy an toàn"| G["Production"]
    G --> A
```

### Diagram 2 — Sampling Profiler Internals

```mermaid
sequenceDiagram
    participant T as OS Timer (N ms)
    participant S as Signal Handler (SIGPROF)
    participant W as Stack Walk
    participant R as Ring Buffer (lock-free)
    participant U as User-space Aggregator
    participant F as Collapsed Stack → Flamegraph

    T->>S: interrupt mỗi 5ms
    S->>W: capture stack trace (thread RUNNABLE)
    W->>R: ghi stack + timestamp
    R->>U: drain batch
    U->>U: aggregate: "a;b;c" += count
    U->>F: "func1;func2;func3 150"
    F->>F: render rectangle, width ∝ samples
```

### Diagram 3 — eBPF Program Lifecycle

```mermaid
flowchart TD
    A["Viết bpftrace script"] --> B["Compile → BPF bytecode<br/>(LLVM)"]
    B --> C{"Kernel Verifier<br/>(bounded loop, no OOB,<br/>max 1M instructions)"}
    C -->|"reject"| X["'failed to load program'<br/>→ simplify logic"]
    C -->|"pass"| D["Load vào kernel"]
    D --> E["Attach hook:<br/>kprobe / uprobe / tracepoint / XDP"]
    E --> F["Execute on event"]
    F --> G["Write vào BPF Map<br/>(hash, array, ringbuf)"]
    G --> H["User-space đọc map"]
    H --> I["Render output:<br/>hist(), count, latency"]
```

### Diagram 4 — APM Three-Pillar Correlation

```mermaid
flowchart LR
    T["Trace<br/>span: trace_id=abc123<br/>duration=1.4s"] <--> M["Metric<br/>labels: trace_id=abc123<br/>http_duration_bucket"]
    T <--> L["Log<br/>fields: trace_id=abc123<br/>level=ERROR"]
    M <--> L
    Q["Cross-pillar query:<br/>'Tìm mọi log WHERE trace duration > 1s<br/>AND error_rate > 1%'"] -.-> T
    Q -.-> M
    Q -.-> L
```

---

## PART 7 — Real-World Engineering

### 7.1 — Google: Google-Wide Profiling (GWP)

Google chạy **continuous profiling** trên toàn bộ production fleet: sampling profiler chạy vĩnh viễn, data upload về central system, flamegraph tự động sinh ra. Quy mô: **millions of CPU-hours profiled mỗi ngày**, storage cấp petabyte. Insight cốt lõi: continuous profiling phát hiện regression mà benchmark **miss** — vì nó thấy *real traffic pattern và data distribution*, không phải synthetic input của benchmark. Đây là hình mẫu cho "Prevent" trong core loop.

### 7.2 — Netflix: Flamegraph at scale (Vector)

Netflix xây **Vector** — fork của async-profiler với custom agent. Đột phá chính: **off-CPU flamegraph** phát hiện thread pool saturation và lock contention — thứ on-CPU flamegraph hoàn toàn invisible. Flamegraph được tích hợp vào **Spinnaker deploy pipeline**: sau mỗi deploy, hệ thống tự动生成 **diff flamegraph** (before/after). Kết quả: giảm P99 latency **40% trong 6 tháng** bằng systematic off-CPU analysis — không phải bằng một "hot fix" nào.

### 7.3 — Cloudflare: eBPF at the edge

Scale: **10M+ requests/giây** qua 300+ data centers. Use case: eBPF **XDP** program lọc DDoS traffic *trước khi* packet vào kernel network stack — sớm hơn bất kỳ mechanism nào ở user space. Tool: custom eBPF program + `cilium/ebpf` Go library. Kết quả: mitigate cuộc tấn công **15 Tbps DDoS** với CPU overhead gần zero trên edge server. Đây là minh chứng "overhead gần zero khi active theo event" của eBPF (PART 4.4).

### 7.4 — Meta: APM hệ thống

Hệ thống gồm **Scuba** (log analytics) + **Universal Tracing** (distributed tracing), nuốt **exabyte-scale log mỗi ngày**. Innovation: **tail-based sampling** — chỉ store trace có error hoặc latency > P99, giảm storage **90%** mà không mất data cần debug. Mọi log line gắn **trace ID**, cho phép cross-pillar query trong < 1 giây — đúng kiến trúc Diagram 4 ở PART 6.

---

## PART 8 — Failure Scenarios

### Failure 1 — Sampling profiler bias trong async code

- **Scenario:** Node.js event loop có 1000 connection, mỗi connection xử lý 1ms. Sampling profiler 10ms interval chỉ capture 1 connection đang chạy, **miss 999 connection đang wait**.
- **Symptom:** Flamegraph show "100% CPU ở `process.nextTick`", nhưng actual CPU usage chỉ 5%.
- **Root cause:** Sampling profiler bias toward long-running synchronous code; miss async I/O wait.
- **Solution:** Dùng **wall-clock profiling** thay vì CPU profiling:

```bash
# Đúng: wall-clock profiling cho async code
async-profiler -e wall -d 30 -f wall.html java -jar app.jar
# Sai: CPU profiling cho code chủ yếu là I/O wait
async-profiler -e cpu -d 30 -f cpu.html java -jar app.jar
```

### Failure 2 — Flamegraph misinterpretation: width ≠ time

- **Scenario:** Junior engineer thấy plateau rộng `GC.GenGCScavenge` chiếm 40% width, kết luận "GC là bottleneck". Thực tế GC chạy trong **background thread**, không block application thread.
- **Symptom:** Team spend **2 tuần** optimize GC, latency không giảm.
- **Root cause:** Flamegraph width = **CPU sample count**, KHÔNG phải wall-clock time. GC CPU time ≠ application latency impact.
- **Solution:** Check **GC pause time** thật, không phải CPU flamegraph:

```bash
# Xem actual GC pause, không phải CPU flamegraph
java -Xlog:gc*:file=gc.log:time,tags:filecount=5,filesize=10M -jar app.jar
# Parse gc.log: tìm duration của 'Pause Young', không phải CPU usage
```

### Failure 3 — eBPF verifier rejection: complex logic

- **Scenario:** Viết bpftrace script với nested loop + string manipulation để parse HTTP header. Verifier reject: "program too large" hoặc "unbounded loop".
- **Symptom:** `bpftrace: error: failed to load program`.
- **Root cause:** eBPF verifier enforce: max 1M instructions, không unbounded loop, không floating point, stack 512 bytes.
- **Solution:** Đơn giản hóa: dùng hash map lookup thay vì string parse, unroll loop, đẩy logic phức tạp về user-space:

```bpftrace
# Sai: parse string phức tạp trong eBPF
kprobe:tcp_sendmsg { @payload = str(arg1); }

# Đúng: counter đơn giản, parse ở user-space
kprobe:tcp_sendmsg { @bytes = sum(arg2); }
```

### Failure 4 — APM tail sampling misses rare error

- **Scenario:** Tail sampling policy: giữ trace nếu duration > 1s **hoặc** error = true. Error rate 0.01% (1/10000). Sample rate 1% cho nhánh latency → chỉ 1 trong 1M trace lỗi được store.
- **Symptom:** Error xảy ra production nhưng **không có trace để debug**.
- **Root cause:** Tail sampling bias toward common pattern, miss rare but critical error.
- **Solution:** **Luôn giữ 100% error trace**, hoặc dùng error tracking riêng (Sentry, Rollbar):

```yaml
# OpenTelemetry Collector tail sampling config
processors:
  tail_sampling:
    policies:
      - name: errors-policy
        type: status_code
        status_code: {status_codes: [ERROR]}   # Giữ 100% lỗi
      - name: latency-policy
        type: latency
        latency: {threshold_ms: 1000}
        sampling_percentage: 1                  # Giữ 1% trace chậm
```

---

## PART 9 — Engineering Trade-offs

### Bảng 1 — So sánh các method profiling

| Method | Overhead | Accuracy | Production-Safe | Use Case |
|---|---|---|---|---|
| Sampling (CPU) | <5% | Statistical (có bias) | **Yes** | Hot path identification |
| Instrumentation | 10–100x | Exact | **No** | Micro-benchmark, test |
| Allocation | 20–50x | Exact | **No** | Memory leak, GC pressure |
| Wall-clock | <5% | Includes I/O wait | **Yes** | Async code, lock contention |
| Hardware counter | <1% | Exact (CPU cycle) | **Yes** | Cache miss, branch mispredict |

### Bảng 2 — So sánh APM sampling strategies

| Strategy | Storage Cost | Data Quality | Complexity | When to Use |
|---|---|---|---|---|
| Head-based (fixed %) | Low | Random sample | Low | High traffic, uniform pattern |
| Tail-based (interesting) | Medium | Biased toward anomaly | High | Cần debug rare error |
| Adaptive (dynamic) | Medium | Balanced | Very High | Traffic pattern thay đổi |
| No sampling (100%) | Very High | Complete | Low | Low traffic, critical system |

### Bảng 3 — eBPF vs APM Agent

| Aspect | eBPF | APM Agent | Decision |
|---|---|---|---|
| Setup | Kernel 4.15+, CAP_BPF | Library dependency | eBPF: kernel-level; APM: app-level |
| Overhead | Near-zero idle | 2–5% CPU | eBPF: production-safe; APM: cần test |
| Flexibility | Dynamic tracing, no recompile | Fixed instrumentation | eBPF: ad-hoc debug; APM: continuous |
| Portability | Linux only | Cross-platform | eBPF: Linux-specific; APM: multi-OS |
| Learning curve | High (kernel, BPF) | Low (SDK) | eBPF: SRE team; APM: developer |

### Decision framework — 4 câu hỏi

1. **Cần measure CPU/IO/memory ở đâu?** → Sampling profiler (`async-profiler`, `perf`).
2. **Cần trace distributed request qua 10 microservices?** → APM (OpenTelemetry, Jaeger).
3. **Cần debug kernel syscall, network packet, không thể recompile?** → eBPF (`bpftrace`).
4. **Cần detect performance regression trước khi deploy?** → CI benchmark + statistical test (Lab 3).

---

## PART 10 — Hands-on Labs

### Lab 1 — Build Sampling Profiler + Flamegraph (60 phút)

**Objective:** Implement CPU sampling profiler (Python) + render flamegraph (SVG) — tái tạo lại Code 1 + Code 2 ở PART 3 với dữ liệu của riêng bạn.

**Steps:**

1. Viết target application có hotspot cố ý (nested loop, HashMap lookup).
2. Implement sampling profiler: timer → stack walk → aggregator. Python dùng `sys._current_frames()`:

```python
import sys, time, threading
from collections import Counter

def sampler(stop_event, interval, out: Counter, depth=12):
    while not stop_event.is_set():
        for tid, frame in sys._current_frames().items():
            stack, f = [], frame
            while f is not None and len(stack) < depth:
                stack.append(f"{f.f_code.co_filename.split('/')[-1]}:{f.f_code.co_name}")
                f = f.f_back
            if stack:
                out[";".join(reversed(stack))] += 1
        time.sleep(interval)
```

3. Output collapsed stack: `main;foo;bar 150`.
4. Parse collapsed stack → cây parent-child (reutilize `FlamegraphBuilder` từ Code 2).
5. Render SVG: x = sample count, y = depth, color = category.
6. Thêm interactive: zoom (click rectangle → viewBox thu nhỏ), search (highlight occurrence), tooltip (hover hiện method + %).

**Acceptance Criteria:**

- **AC1:** Profiler capture ≥ 95% sample của function chạy > 100ms (test với function cố ý chạy 500ms giữa các function khác).
- **AC2:** Flamegraph width proportional to sample count — validate bằng cách đếm thủ công: `width_rect / width_total == samples_rect / total_samples` (±1%).
- **AC3:** Search function highlight **tất cả** occurrence của method name trong SVG.
- **AC4:** Profiler overhead < 5% CPU — measure bằng `time` command: `(profiler_run - baseline_run) / baseline_run < 0.05`.

### Lab 2 — eBPF Network Latency Tracker (45 phút)

**Objective:** Viết bpftrace script trace TCP connect latency, so sánh với APM trace duration.

**Steps:**

1. Cài bpftrace: `apt install bpftrace` (hoặc build từ source).
2. Viết kprobe trace (starter đã có ở PART 5.3):

```bpftrace
#!/usr/bin/env bpftrace
kprobe:tcp_v4_connect {
  @start[tid] = nsecs;
}
kretprobe:tcp_v4_connect /@start[tid]/ {
  $lat = nsecs - @start[tid];
  @latency_us = hist($lat / 1000);
  delete(@start[tid]);
}
```

3. Thêm uprobe trace HTTP library: `uprobe:/usr/lib/libcurl.so:curl_easy_perform { ... }`.
4. Chạy script, gửi 100 HTTP request (`for i in $(seq 100); do curl -s localhost:8080 > /dev/null; done`), phân tích latency histogram.
5. So sánh eBPF result với APM trace duration — nên khớp ±5%.

**Acceptance Criteria:**

- **AC1:** bpftrace script chạy **không bị verifier reject** (in ra histogram, không报 error).
- **AC2:** Histogram hiện P50, P99, max latency — validate với `curl -w '%{time_total}'` (chênh lệch < 5%).
- **AC3:** eBPF overhead < 1% CPU — measure bằng `top` khi script idle giữa các request.
- **AC4:** Correlate eBPF trace với APM span: cùng request → cùng duration (±5%).

### Lab 3 — Performance Regression Detection Pipeline (60 phút)

**Objective:** Build CI pipeline: benchmark suite → statistical test → regression alert.

**Steps:**

1. Viết benchmark cho critical function (JMH cho Java, `benchmark.js` cho Node, hoặc hàm Python thuần).
2. Chạy benchmark 30 iterations, output JSON: `{mean, stddev, p99, throughput}`.
3. Store baseline (median của 10 lần chạy gần nhất trên `main`) trong database/file.
4. Implement Mann-Whitney U test — gate code đã xác minh thật:

```python
# regression_gate.py — output thật khi chạy:
#   no-change          p=0.0979 regression=+0.9%  -> ACCEPT PR
#   +10% regression    p=0.0000 regression=+11.1% -> REJECT PR
from scipy import stats

def gate(baseline, current, alpha=0.01, min_regression=0.05):
    b_mean, c_mean = statistics.fmean(baseline), statistics.fmean(current)
    regression = (c_mean - b_mean) / b_mean   # > 0 = current chậm hơn
    stat, p = stats.mannwhitneyu(current, baseline, alternative="greater")
    reject = p < alpha and regression > min_regression
    return p, regression, reject
```

5. So sánh PR benchmark với baseline: **reject nếu p < 0.01 AND regression > 5%**.
6. Thêm CUSUM chart: plot cumulative deviation theo thời gian, alert khi > 3σ.
7. Tích hợp GitHub Actions: run benchmark mỗi PR, comment result.

**Acceptance Criteria:**

- **AC1:** Benchmark suite chạy < 5 phút, output ổn định (stddev < 5% của mean).
- **AC2:** Statistical test detect 10% regression với 95% confidence — test với synthetic data (như output `+10% regression -> REJECT PR` ở trên).
- **AC3:** False positive rate < 1% — chạy 100 lần với cùng code, alert < 1 lần.
- **AC4:** CUSUM chart detect gradual 2% regression tích lũy qua 20 runs (mỗi run +0.1%).

---

## PART 11 — Staff Engineer Perspective

### Case study — Fintech: latency đến từ network, không phải code

Một staff engineer tại fintech company phát hiện P99 latency tăng **200ms** sau một deploy. APM show database query duration tăng, nhưng **query plan không đổi** — cùng plan, cùng index, cùng data size. CPU usage bình thường, GC pause bình thường.

Anh ta không đi tối ưu query (vì plan đã optimal). Thay vào đó dùng **eBPF trace TCP packet** giữa application server và database server, phát hiện **network jitter**: network team đã đổi switch configuration, introduce **50ms latency spike mỗi 1000 packet**. Query plan không đổi — nhưng mỗi query giờ mất thêm round-trips qua path bị jitter.

**Solution:** enable TCP pacing (làm mooth burst), batch query để giảm số packet. P99 trở lại baseline trong 1 ngày.

**Lesson:** Performance problem **không phải lúc nào cũng trong application code** — cần end-to-end visibility: app + network + database. Đó chính là lý do flamegraph (app) + eBPF (kernel/network) + APM (distributed) phải dùng **cùng nhau**, không thay thế nhau.

### Key insights

- Staff engineer **build system phát hiện problem trước user complaint** — continuous profiling, regression detection. Không chờ ticket.
- Performance engineering là **team sport**: align developer, SRE, network team, database team. Fintech case fail 1 tuần vì mỗi team chỉ nhìn pillar của mình.
- Trade-off giữa **measurement overhead** và **data quality**: production-safe profiler (<5% overhead) cho mọi lúc, exact profiler (10–100x) chỉ cho môi trường test ngắn hạn.
- Root cause analysis cần **cross-pillar correlation**: trace + metric + log + eBPF + flamegraph — như Code 3 đã chứng minh (r=0.996 chỉ ra pool wait, loại trừ CPU/heap).
- **Prevention > detection > fix:** CI benchmark gate, SLO-based alerting (burn rate 14.4x/6x), performance budget. Fix mà không prevent = incident lặp lại.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### A. Trắc nghiệm — chọn 1 đáp án đúng

**Câu 1.** Sampling profiler 10ms interval, function chạy 3ms. Điều gì xảy ra?

- A) Function được capture 30% sample
- B) Function có thể bị miss hoàn toàn
- C) Function được capture với exact duration
- D) Profiler tự động giảm interval để capture

**Câu 2.** Flamegraph width = 40% cho `GC.YoungGC`. Kết luận nào ĐÚNG?

- A) GC chiếm 40% wall-clock time
- B) GC chiếm 40% CPU sample
- C) GC pause 40% của total request
- D) 40% object allocate trong Young GC

**Câu 3.** Khi nào nên dùng eBPF thay vì APM agent?

- A) Cần trace distributed request qua 10 microservice
- B) Cần debug kernel syscall, không thể recompile application
- C) Cần monitor CPU usage liên tục
- D) Cần alert khi latency > SLO

**Câu 4.** Tail sampling policy: keep trace if duration > 1s OR error = true. Error rate 0.01%. Vấn đề gì?

- A) Storage cost quá cao
- B) Miss rare error, không có trace để debug
- C) Latency measurement không chính xác
- D) Sampling overhead > 10% CPU

**Câu 5.** Mann-Whitney U test p-value = 0.03, regression = 3%. Decision?

- A) Reject PR (p < 0.05)
- B) Accept PR (regression < 5%)
- C) Reject PR (p < 0.01 AND regression > 5%)
- D) Accept PR (p > 0.01 OR regression < 5%)

### B. Câu ngắn — trả lời 3–5 câu

**Câu 1.** Phân biệt sampling profiler vs instrumentation profiler. Khi nào dùng mỗi loại? (3–5 câu)

**Câu 2.** Giải thích tại sao flamegraph X-axis sorted alphabetically, NOT by time. Điều gì xảy ra nếu sort by time? (3–5 câu)

**Câu 3.** Thiết kế APM sampling strategy cho system có 1M request/second, error rate 0.1%, P99 latency 500ms. (3–5 câu)

### C. Câu mở — phân tích, 10–15 câu mỗi câu

**Câu 1.** Phân tích trade-off giữa continuous profiling (production-safe, <5% overhead) vs periodic profiling (exact, 10–100x overhead, run 1 hour/week). Khi nào nên dùng mỗi approach? Design hybrid system kết hợp cả hai.

**Câu 2.** Case study: E-commerce platform có P99 latency tăng 300ms sau Black Friday traffic spike. APM show database query duration tăng 2x, nhưng query plan không đổi. CPU usage 40%, GC pause normal. Design investigation plan: dùng profiling tool nào, trace gì, analyze gì?

### D. Bài thực hành

Cho file `collapsed-stack.txt` (1000 dòng), build flamegraph (SVG) với interactive feature (zoom, search). Validate: width proportional to sample count, search highlight correct method. Submit: source code + SVG output + screenshot. (2–3 giờ)

---

## PART 13 — Flashcards (8)

| # | Front | Back |
|---|---|---|
| 1 | Sampling profiler overhead? | <5% CPU, production-safe |
| 2 | Flamegraph width nghĩa là gì? | Sample count / total samples (proportional to CPU time) |
| 3 | eBPF verifier check gì? | Bounded loop, no out-of-bounds access, finite execution, max 1M instructions |
| 4 | Off-CPU flamegraph dùng khi nào? | Find I/O bottleneck, lock contention, GC pause (time spent waiting, not running) |
| 5 | Tail sampling vs head sampling? | Tail: sample interesting trace (error, slow) — cần thấy full trace trước khi decide. Head: sample X% random ngay từ đầu |
| 6 | Khi nào dùng Mann-Whitney U test? | Compare 2 benchmark distribution (non-parametric), detect regression với confidence interval |
| 7 | APM three pillars? | Metrics (time series), Traces (distributed flow), Logs (discrete events). Correlate bằng trace_id |
| 8 | CUSUM chart phát hiện gì? | Gradual regression over time (cumulative deviation > 3σ). Alert khi trend thay đổi, không chỉ single spike |

---

## PART 14 — Summary & Completion Criteria

### 30 giây

Performance engineering là **systematic discipline**: measure (profiler, APM, eBPF) → hypothesize (flamegraph analysis) → fix → verify (benchmark, regression test) → prevent (CI gate, SLO alert). Sampling profiler (<5% overhead) cho production, instrumentation profiler (10–100x) cho test. Flamegraph visualize CPU hot path — **width = sample, không phải wall-clock**. eBPF trace kernel/user-space without recompile, qua verifier. APM correlate metric/trace/log bằng trace_id. Regression detection: Mann-Whitney U + CUSUM chart.

### Completion checklist

- [ ] Hiểu được khi nào dùng sampling vs instrumentation profiler (và wall-clock vs allocation)
- [ ] Đọc và phân tích flamegraph (on-CPU, off-CPU, differential)
- [ ] Viết bpftrace script trace kernel syscall, network packet
- [ ] Thiết kế APM pipeline: ingestion, processing, storage, query, alerting (SLO burn rate)
- [ ] Build performance regression detection: benchmark + Mann-Whitney U + CUSUM
- [ ] Hoàn thành Lab 1 (sampling profiler + flamegraph) — qua cả 4 AC
- [ ] Hoàn thành Lab 2 (eBPF network tracker) — qua cả 4 AC
- [ ] Hoàn thành Lab 3 (regression detection pipeline) — qua cả 4 AC
- [ ] Pass assessment: 5 trắc nghiệm + 3 ngắn + 2 mở + 1 thực hành

### Bài tiếp theo

**lesson_74.html — Progressive Delivery:** dùng chính regression pipeline & SLO gate này để canary deploy: chỉ promote khi metric không lệch baseline. Prevention trong core loop được đưa vào release process.

---

> **Ghi chú xác minh:** Ba code example (Java `SamplingProfilerDemo.java`, TypeScript `flamegraph_renderer.ts`, Python `apm_correlator.py`) và regression gate (`regression_gate.py`) đều đã được compile/chạy thật trên Linux (JDK 21, Node 24 + tsx, Python 3.12 + scipy 1.18.1); expected output trong bài là output thật. Số sample của profiler Java dao động giữa các lần chạy (bản chất sampling), các output còn lại cố định (seed/dữ liệu mẫu cố định).
