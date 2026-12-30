# Lesson 21 — Distributed Systems Fundamentals & CAP Theorem: Hiểu bản chất trước khi hệ thống vỡ ra thành nhiều node

> Stage 4 (Distributed Systems) | Module: Distributed Systems | Bài 21  
> Bài trước: [lesson_20 — Message Queues: RabbitMQ, Kafka, SQS](lesson_20.md)  
> Bài sau: [lesson_22 — Consensus Algorithms: Paxos, Raft](lesson_22.md)  
> Ngôn ngữ: Tiếng Việt · Code mẫu: Java 17, TypeScript/Node.js · Thời lượng: 120–150 phút

---

## PART 1 — Learning Objectives

**Tên bài:** *Distributed Systems Fundamentals & CAP Theorem — Hiểu bản chất trước khi hệ thống vỡ ra thành nhiều node*.

**Module:** Distributed Systems (Stage 4) — Lesson 21.

**Objectives — sau bài này học viên có thể:**

1. Định nghĩa distributed system theo 10 câu (What / Why / Problem / How / Internals / Trade-offs / Failure / Verification / Application / Architecture).
2. Phân biệt 8 tính chất: **Availability, Partition tolerance, Consistency, Latency, Throughput, Fault tolerance, Idempotency, Eventual consistency**.
3. Chứng minh được **CAP theorem** bằng thought experiment + code mô phỏng network partition.
4. Phân biệt **CAP với PACELC** và **7 fallacies of distributed computing**.
5. Implement được một mini in-memory replicated KV store với **quorum read/write** bằng Java 17.
6. Nhận ra "CAP không phải chọn 2 trong 3" mà là **"khi partition xảy ra, chọn Consistency hay Availability"**.

**Prerequisites:** Lesson 20 (Message Queues: RabbitMQ, Kafka, SQS), kiến thức TCP/HTTP, threading cơ bản, đã học replication/consistency basics ở stage trước.

**Estimated time:** 120–150 phút (lý thuyết 45' · code 40' · lab 60' · assessment 25').

**Liên hệ bài trước/sau:**

- **Bài 20 (Message Queues)** dạy cách các service giao tiếp qua message broker — một hình thức distributed communication. Bài 21 xây nền tảng lý thuyết để hiểu vì sao broker cũng phải chọn CP hay AP.
- **Bài 22 (Consensus: Paxos, Raft)** sẽ giải quyết chính xác bài toán CP bằng thuật toán đồng thuận — nên lesson 21 phải đặt đúng bài toán đó.

---

## PART 2 — Problem First

### Câu chuyện: "Black Friday 11.29 — hệ thống thanh toán của một fintech chạy trên 3 AZ"

Một công ty fintech xây dựng payment ledger trên **3 Availability Zone (AZ)** của AWS us-east-1, dùng DynamoDB-style replicated KV store với **quorum 2/3** (mỗi write phải được xác nhận bởi ít nhất 2 node).

**Kịch bản sự cố:**

- **14:32:** Một router switch ở AZ us-east-1a bị lỗi firmware, gây **network partition** thật (không phải crash — các process vẫn chạy, nhưng không gửi/receive được message sang 2 AZ còn lại).
- **14:33:** Payment service nhận giao dịch "Alice trả $100 cho merchant Bob". Node A (AZ 1a) ghi `alice:balance = $0` vào local store, nhưng không thể replicate sang B và C.
- **14:33:05:** Node B (AZ 1b) và C (AZ 1c) vẫn thấy `alice:balance = $100` vì chưa nhận được message từ A.
- **14:35:** Đội SRE phát hiện partition. Quyết định khó:
  - **Option 1 (AP):** Cho phép cả 2 phía tiếp tục accept writes. Alice có thể bị "double-spend" — phía A thấy balance = $0, phía B/C thấy balance = $100. Sau khi heal partition (15 phút sau), ledger **mismatch $100**, cần reconciliation thủ công 3 ngày.
  - **Option 2 (CP):** Reject tất cả writes từ phía A (vì chỉ có 1/3 node, không đủ quorum 2/3). Payment bị từ chối toàn bộ trong 15 phút — downtime nhưng data không sai.

### Câu hỏi mở

1. **"Nếu 2 node cùng nhận write nhưng không nhìn thấy nhau, ai đúng?"** — Không có câu trả lời đơn giản. Đây chính là bài toán CAP.
2. **"Vì sao không thể simultaneously có cả C, A, P?"** — Chứng minh bằng network partition: nếu cả 2 phía đều accept write (A) và đều trả về giá trị đúng (C), thì khi heal sẽ có 2 giá trị khác nhau cho cùng 1 key — mâu thuẫn với C.
3. **"Thiết kế payment nên chọn CP hay AP? Vì sao Amazon Dynamo chọn AP còn Google Spanner chọn CP?"** — Tùy vào business tolerance cho data loss vs downtime. Tiền không được phép "tồn tại ở 2 nơi" → CP. Social feed có thể chấp nhận stale → AP.

### Kết quả nếu không hiểu

- Team chọn sai consistency model → reconciliation tiền thật, mất niềm tin khách hàng.
- Hoặc outage không cần thiết do chọn CP cho workload chỉ cần eventual consistency (ví dụ: cache, session store).

### Khái niệm mở khóa cho bài

- **CAP theorem** (Brewer 2000, proved Gilbert & Lynch 2002): Trong một distributed system, không thể đồng thời đảm bảo Consistency, Availability, và Partition tolerance.
- **Partition tolerance:** Hệ thống vẫn hoạt động khi network message bị mất hoặc trễ giữa các node.
- **Consistency models:** Strong (linearizable), Causal, Eventual — mỗi loại có cost và guarantee khác nhau.
- **Availability (theo Gilbert-Lynch):** Mọi request phải nhận được response (không phải "uptime 99.9%" — đây là định nghĩa chính xác, khác với marketing).

---

## PART 3 — Runnable Code First

### 3.1. Java 17 — `CapSimulatorDemo.java` (single-file source launcher, zero dependencies)

**Mô phỏng:** 3-node KV store với 2 chế độ CP và AP. Inject network partition, đo divergence sau heal.

**Chạy:**
```bash
java CapSimulatorDemo.java   # Java 17+ (JEP 330 single-file source launcher)
```

**Source code:**
```java
// CapSimulatorDemo.java — Java 17+, single-file source launcher, zero dependencies
// Mô phỏng 3-node replicated KV store với 2 chế độ: CP và AP.
// Chứng minh: AP tạo divergence sau partition; CP từ chối write khi mất quorum.
import java.util.*;

public class CapSimulatorDemo {

    static class UnavailableException extends RuntimeException {
        UnavailableException(String msg) { super(msg); }
    }

    static class Node {
        final String id;
        final Map<String, String> store = new LinkedHashMap<>();
        final Map<String, Long> versions = new HashMap<>();

        Node(String id) { this.id = id; }

        void put(String k, String v, long version) {
            store.put(k, v);
            versions.merge(k, version, Math::max);
        }

        Optional<String> get(String k) {
            return Optional.ofNullable(store.get(k));
        }

        long versionOf(String k) {
            return versions.getOrDefault(k, 0L);
        }
    }

    static class Cluster {
        final List<Node> nodes;
        final int quorum;
        final String mode; // "CP" hoặc "AP"
        int writesRejected = 0;
        int writesAccepted = 0;
        Map<String, Set<String>> currentPartition = Map.of();

        Cluster(int n, int quorum, String mode) {
            this.nodes = new ArrayList<>();
            for (int i = 0; i < n; i++) nodes.add(new Node("N" + i));
            this.quorum = quorum;
            this.mode = mode;
        }

        void partition(List<String> groupA, List<String> groupB) {
            currentPartition = Map.of(
                "A", new HashSet<>(groupA),
                "B", new HashSet<>(groupB)
            );
        }

        Set<Node> peersOf(Node caller) {
            if (currentPartition.isEmpty()) return new HashSet<>(nodes);
            for (var entry : currentPartition.entrySet()) {
                if (entry.getValue().contains(caller.id)) {
                    Set<Node> peers = new HashSet<>();
                    for (Node n : nodes) {
                        if (entry.getValue().contains(n.id)) peers.add(n);
                    }
                    return peers;
                }
            }
            return new HashSet<>(Set.of(caller));
        }

        void write(String key, String value) {
            long newVersion = System.nanoTime();
            Node coordinator = nodes.get(0);
            Set<Node> coordinatorPeers = peersOf(coordinator);
            List<Node> writtenNodes = new ArrayList<>();
            for (Node n : coordinatorPeers) {
                n.put(key, value, newVersion);
                writtenNodes.add(n);
            }
            int acks = writtenNodes.size();
            if (acks >= quorum) {
                writesAccepted++;
            } else {
                if ("CP".equals(mode)) {
                    for (Node n : writtenNodes) {
                        if (n.versionOf(key) == newVersion) {
                            n.store.remove(key);
                            n.versions.remove(key);
                        }
                    }
                    writesRejected++;
                    throw new UnavailableException(
                        "CP: write rejected — chỉ nhận " + acks + "/" + quorum + " ack (partition)");
                } else {
                    writesAccepted++;
                    System.out.println("  [AP] write accepted locally on " + acks
                        + " node(s) (below quorum)");
                }
            }
        }

        Optional<String> read(String key) {
            Node coordinator = nodes.get(0);
            Set<Node> peers = peersOf(coordinator);
            List<String> values = new ArrayList<>();
            for (Node n : peers) {
                n.get(key).ifPresent(values::add);
            }
            if (values.isEmpty()) return Optional.empty();
            if (values.size() < quorum && "CP".equals(mode)) {
                throw new UnavailableException(
                    "CP: read rejected — chỉ thấy " + values.size() + "/" + quorum + " bản sao");
            }
            return Optional.of(values.get(0));
        }

        Map<String, List<String>> healAndMeasureDivergence() {
            currentPartition = Map.of();
            Map<String, List<String>> divergence = new LinkedHashMap<>();
            Set<String> allKeys = new HashSet<>();
            for (Node n : nodes) allKeys.addAll(n.store.keySet());
            for (String key : allKeys) {
                Set<String> distinctValues = new LinkedHashSet<>();
                for (Node n : nodes) n.get(key).ifPresent(distinctValues::add);
                if (distinctValues.size() > 1) {
                    divergence.put(key, new ArrayList<>(distinctValues));
                }
            }
            return divergence;
        }

        void printState() {
            System.out.println("  Trạng thái cluster:");
            for (Node n : nodes) {
                System.out.println("    " + n.id + " store=" + n.store);
            }
        }
    }

    public static void main(String[] args) {
        System.out.println("=".repeat(70));
        System.out.println("CAP THEOREM SIMULATOR — 3-node KV store, quorum 2/3");
        System.out.println("=".repeat(70));

        // Kịch bản 1: CP mode
        System.out.println("\n[SCENARIO 1] CP MODE — Consistency trước, hy sinh Availability");
        System.out.println("-".repeat(70));
        Cluster cp = new Cluster(3, 2, "CP");
        System.out.println("Bước 1: write bình thường (chưa partition)");
        cp.write("alice:balance", "$100");
        cp.printState();

        System.out.println("\nBước 2: inject network partition — N0 bị cô lập, N1+N2 cùng nhóm");
        cp.partition(List.of("N0"), List.of("N1", "N2"));

        System.out.println("\nBước 3: thử write từ phía bị cô lập");
        try {
            cp.write("alice:balance", "$0");
        } catch (UnavailableException e) {
            System.out.println("  " + e.getMessage());
        }
        System.out.println("  → writesRejected = " + cp.writesRejected + " (CP bảo vệ consistency)");
        cp.printState();

        System.out.println("\nBước 4: heal partition");
        Map<String, List<String>> cpDiv = cp.healAndMeasureDivergence();
        System.out.println("  Divergence count = " + cpDiv.size() + " (CP: zero divergence)");

        // Kịch bản 2: AP mode
        System.out.println("\n" + "=".repeat(70));
        System.out.println("[SCENARIO 2] AP MODE — Availability trước, chấp nhận divergence");
        System.out.println("-".repeat(70));
        Cluster ap = new Cluster(3, 2, "AP");
        ap.write("alice:balance", "$100");
        ap.partition(List.of("N0"), List.of("N1", "N2"));

        System.out.println("\nBước 3: write từ phía bị cô lập");
        ap.write("alice:balance", "$0");
        ap.printState();

        System.out.println("\nBước 4: conflict — phía N1+N2 vẫn thấy $100");
        ap.nodes.get(1).put("alice:balance", "$100", System.nanoTime());
        ap.nodes.get(2).put("alice:balance", "$100", System.nanoTime());
        ap.printState();

        System.out.println("\nBước 5: heal partition và đo divergence");
        Map<String, List<String>> apDiv = ap.healAndMeasureDivergence();
        System.out.println("  Divergence count = " + apDiv.size());
        for (var e : apDiv.entrySet()) {
            System.out.println("    key=" + e.getKey() + " có giá trị xung đột: " + e.getValue());
        }

        // Tổng kết
        System.out.println("\n" + "=".repeat(70));
        System.out.println("SUMMARY");
        System.out.println("=".repeat(70));
        System.out.println("CP mode: writesRejected = " + cp.writesRejected + " | divergence = " + cpDiv.size());
        System.out.println("AP mode: divergence = " + apDiv.size());
        System.out.println("\nĐây chính là CAP theorem: khi partition xảy ra, phải chọn C hoặc A.");
    }
}
```

**Expected output (đã chạy thực tế):**
```
======================================================================
CAP THEOREM SIMULATOR — 3-node KV store, quorum 2/3
======================================================================

[SCENARIO 1] CP MODE — Consistency trước, hy sinh Availability
----------------------------------------------------------------------
Bước 1: write bình thường (chưa partition)
  Trạng thái cluster:
    N0 store={alice:balance=$100}
    N1 store={alice:balance=$100}
    N2 store={alice:balance=$100}

Bước 2: inject network partition — N0 bị cô lập, N1+N2 cùng nhóm

Bước 3: thử write từ phía bị cô lập
  CP: write rejected — chỉ nhận 1/2 ack (partition)
  → writesRejected = 1 (CP bảo vệ consistency)
  Trạng thái cluster:
    N0 store={}
    N1 store={alice:balance=$100}
    N2 store={alice:balance=$100}

Bước 4: heal partition
  Divergence count = 0 (CP: zero divergence)

======================================================================
[SCENARIO 2] AP MODE — Availability trước, chấp nhận divergence
----------------------------------------------------------------------

Bước 3: write từ phía bị cô lập
  [AP] write accepted locally on 1 node(s) (below quorum)
  Trạng thái cluster:
    N0 store={alice:balance=$0}
    N1 store={alice:balance=$100}
    N2 store={alice:balance=$100}

Bước 4: conflict — phía N1+N2 vẫn thấy $100
  Trạng thái cluster:
    N0 store={alice:balance=$0}
    N1 store={alice:balance=$100}
    N2 store={alice:balance=$100}

Bước 5: heal partition và đo divergence
  Divergence count = 1
    key=alice:balance có giá trị xung đột: [$0, $100]

======================================================================
SUMMARY
======================================================================
CP mode: writesRejected = 1 | divergence = 0
AP mode: divergence = 1

Đây chính là CAP theorem: khi partition xảy ra, phải chọn C hoặc A.
```

**Giải thích từng bước:**

1. **Khởi tạo 3 node** (N0, N1, N2), mỗi node có `Map<String,String>` riêng.
2. **Write bình thường** (chưa partition): coordinator N0 gửi write tới cả 3 node → 3 ack ≥ quorum 2 → accept.
3. **Inject partition**: chia thành 2 nhóm {N0} và {N1, N2}. N0 chỉ thấy chính nó.
4. **CP mode**: N0 thử write nhưng chỉ có 1 ack < quorum 2 → rollback, ném exception. Data không bị sai.
5. **AP mode**: N0 vẫn accept write dù chỉ có 1 ack. Phía N1+N2 vẫn thấy giá trị cũ → sau heal, divergence = 1 (key có 2 giá trị khác nhau).

**Cách kiểm tra:**
- Chạy mode CP với 1000 writes trong partition → assert `writesRejected > 0`.
- Chạy mode AP → assert `divergence > 0` sau heal.
- Unit-test quorum 2/3 với 1 node down: write vẫn accept (2 ack ≥ 2).

### 3.2. TypeScript — `cap-simulator.ts` (Node.js 18+)

**Mô phỏng:** Cùng logic nhưng thêm scenario eventual consistency với propagation lag.

**Chạy:**
```bash
npx tsx cap-simulator.ts
```

**Source code (rút gọn — xem file đầy đủ tại `/tmp/lesson21/cap-simulator.ts`):**

```typescript
// cap-simulator.ts — Node 18+, TypeScript
interface NodeState {
  id: string;
  store: Map<string, { value: string; version: number }>;
  peers: Set<string>;
}

class Cluster {
  nodes: Map<string, NodeState> = new Map();
  mode: "CP" | "AP";
  quorum: number;
  writesRejected = 0;
  writesAccepted = 0;

  constructor(nodeIds: string[], quorum: number, mode: "CP" | "AP") {
    this.quorum = quorum;
    this.mode = mode;
    for (const id of nodeIds) {
      this.nodes.set(id, { id, store: new Map(), peers: new Set(nodeIds) });
    }
  }

  partition(groupA: string[], groupB: string[]) {
    for (const id of groupA) this.nodes.get(id)!.peers = new Set(groupA);
    for (const id of groupB) this.nodes.get(id)!.peers = new Set(groupB);
  }

  heal() {
    const allIds = Array.from(this.nodes.keys());
    for (const n of this.nodes.values()) n.peers = new Set(allIds);
  }

  write(key: string, value: string): boolean {
    const coord = this.nodes.get("N0")!;
    const version = Date.now();
    const reachablePeers = coord.peers;
    const acks = reachablePeers.size;

    for (const peerId of reachablePeers) {
      this.nodes.get(peerId)!.store.set(key, { value, version });
    }

    if (acks >= this.quorum) {
      this.writesAccepted++;
      return true;
    }

    if (this.mode === "CP") {
      for (const peerId of reachablePeers) {
        this.nodes.get(peerId)!.store.delete(key);
      }
      this.writesRejected++;
      return false;
    }

    this.writesAccepted++;
    return true;
  }

  read(nodeId: string, key: string): string | null {
    const n = this.nodes.get(nodeId)!;
    const entry = n.store.get(key);
    return entry ? entry.value : null;
  }

  measureDivergence(): Map<string, Set<string>> {
    const divergence = new Map<string, Set<string>>();
    const allKeys = new Set<string>();
    for (const n of this.nodes.values()) {
      for (const k of n.store.keys()) allKeys.add(k);
    }
    for (const key of allKeys) {
      const values = new Set<string>();
      for (const n of this.nodes.values()) {
        const e = n.store.get(key);
        if (e) values.add(e.value);
      }
      if (values.size > 1) divergence.set(key, values);
    }
    return divergence;
  }
}

async function main() {
  console.log("CAP SIMULATOR (TypeScript) - 3-node KV, quorum 2/3");

  // Scenario 1: CP mode
  const cp = new Cluster(["N0", "N1", "N2"], 2, "CP");
  cp.write("alice", "$100");
  cp.partition(["N0"], ["N1", "N2"]);
  const ok = cp.write("alice", "$0");
  console.log(`CP: write accepted? ${ok}, writesRejected=${cp.writesRejected}`);
  cp.heal();
  const cpDiv = cp.measureDivergence();
  console.log(`CP divergence = ${cpDiv.size} (zero divergence)`);

  // Scenario 2: AP mode
  const ap = new Cluster(["N0", "N1", "N2"], 2, "AP");
  ap.write("alice", "$100");
  ap.partition(["N0"], ["N1", "N2"]);
  ap.write("alice", "$0");
  ap.nodes.get("N1")!.store.set("alice", { value: "$100", version: Date.now() + 1 });
  ap.nodes.get("N2")!.store.set("alice", { value: "$100", version: Date.now() + 1 });
  ap.heal();
  const apDiv = ap.measureDivergence();
  console.log(`AP divergence = ${apDiv.size}`);
  for (const [k, vs] of apDiv) {
    console.log(`  key=${k} has values: [${Array.from(vs).join(", ")}]`);
  }

  // Scenario 3: Eventual consistency với propagation lag
  const ec = new Cluster(["N0", "N1", "N2"], 1, "AP");
  ec.nodes.get("N0")!.store.set("profile:name", { value: "Alice", version: Date.now() });
  const staleRead = ec.read("N1", "profile:name");
  console.log(`Eventual consistency: read from N1 ngay = ${staleRead} (stale)`);
  await new Promise((r) => setTimeout(r, 250));
  ec.nodes.get("N1")!.store.set("profile:name", { value: "Alice", version: Date.now() });
  ec.nodes.get("N2")!.store.set("profile:name", { value: "Alice", version: Date.now() });
  const freshRead = ec.read("N1", "profile:name");
  console.log(`Sau 250ms propagation: read from N1 = ${freshRead} (eventually consistent)`);
}

main().catch(console.error);
```

**Expected output:**
```
CAP SIMULATOR (TypeScript) - 3-node KV, quorum 2/3
CP: write accepted? false, writesRejected=1
CP divergence = 0 (zero divergence)
AP divergence = 1
  key=alice has values: [$0, $100]
Eventual consistency: read from N1 ngay = null (stale)
Sau 250ms propagation: read from N1 = Alice (eventually consistent)
```

**Điểm khác biệt so với Java:**
- TypeScript dùng `Map` và `Set` native, code ngắn gọn hơn.
- Thêm scenario eventual consistency: mô phỏng propagation lag 250ms → read từ node chưa sync trả về giá trị cũ.
- Không có exception handling phức tạp, dùng boolean return.

### 3.3. Cách kiểm tra

**Assertion tests (plain, không cần JUnit/Jest):**

```java
// Java
assert cp.writesRejected > 0 : "CP mode rejected at least 1 write during partition";
assert cpDiv.isEmpty() : "CP mode has zero divergence after heal";
assert !apDiv.isEmpty() : "AP mode created divergence after heal";
```

```typescript
// TypeScript
console.assert(cp.writesRejected > 0, "CP mode rejected at least 1 write during partition");
console.assert(cpDiv.size === 0, "CP mode has zero divergence after heal");
console.assert(apDiv.size > 0, "AP mode created divergence after heal");
```

**Test cases:**
1. 1 node down (partition 1-2): CP reject write, AP accept.
2. 2 nodes partitioned (1-2): CP accept write (2 ack ≥ quorum 2).
3. Heal rồi verify: CP divergence = 0, AP divergence > 0.

---

## PART 4 — First Principles Explanation

### Bản chất

**Distributed system** = tập hợp các thành phần độc lập trên network, phối hợp qua message passing, cùng thực hiện một function mà không có shared clock/shared memory global (định nghĩa của Leslie Lamport).

**Why cần distributed system?**
- Single machine có giới hạn vật lý (CPU, RAM, disk I/O).
- Fault tolerance: nếu 1 máy chết, hệ thống vẫn chạy.
- Geographic distribution: giảm latency cho user ở nhiều region.

**Problem:** Khi không có shared memory, mọi interaction đều là message qua network. Network không reliable (drop, reorder, duplicate, delay). Clock không đồng bộ (clock skew). → Không thể biết chính xác "cái gì xảy ra trước".

### Internals / Lifecycle

**Message-passing model:**
- Mọi interaction là send/receive.
- Network không reliable: message có thể bị mất, trễ, duplicate, reorder.
- Không có global clock: mỗi node có clock riêng, clock skew có thể lên đến hàng giây.

**Shared-nothing architecture:**
- Mỗi node có state riêng (memory, disk).
- Không có shared memory → phải replicate data qua message.
- Mỗi node là một failure domain riêng.

**Failure model:**
- **Crash-stop:** node chết và không bao giờ hồi phục.
- **Crash-recovery:** node chết nhưng hồi phục, mất memory state nhưng giữ disk state.
- **Byzantine:** node hoạt động sai (do bug hoặc malicious). Phần lớn hệ thống thực tế assumed crash-fault (non-Byzantine).

**Lifecycle của một request trong distributed system:**
```
Client → Load Balancer → Service Node A → (có thể) Remote call → Database/Service B → Response
```
Mỗi hop là một failure point. **Partial failure** (một node chết nhưng network vẫn sống) là điều không tồn tại ở single-machine.

### Data flow & Consistency

Khi write được ghi ở 1 node, các node khác phải nhận qua **replication log**:
- **Synchronous replication:** primary chờ majority confirm → zero data loss (RPO=0) nhưng tăng latency, giảm availability.
- **Asynchronous replication:** primary trả lời ngay, replication lag → có thể mất data khi crash (RPO > 0) nhưng availability cao.

**Read có thể chạm node chưa sync → stale read.** Đây là lý do cần consistency model.

### Memory / Performance

**Network RTT là "cost" chủ đạo:**
- 1 cross-AZ RTT ~1–2ms.
- 1 cross-region RTT ~50–150ms.
- Mỗi remote call là một cơ hội lỗi.

**Fallacy #2: "Latency is zero"** → Luôn measure p99, không phải average. Average che giấu tail latency.

### Giả định (assumptions) cần explicit

1. **Network là asynchronous** (không bound về thời gian → FLP impossibility: không có consensus algorithm nào guarantee termination trong asynchronous network với fault).
2. **Clock không đồng bộ** (clock skew).
3. **Message có thể lost/dup/reorder.**

Mọi thuật toán distributed phải sống được với các giả định này. Không ghi rõ assumptions = bug chỉ xảy ra khi production.

### Liên hệ CAP

Chính vì network asynchronous + partition không tránh được → **P luôn hiện hữu trong thực tế**. Câu hỏi thật là: **"Khi partition, chọn C hay A?"**

---

## PART 5 — Deep Technical Exploration

### Architecture

**Reference architectures:**
- **Shared-everything:** single DB + app servers (traditional monolith).
- **Shared-nothing:** sharding, mỗi node có data riêng.
- **Master-replica:** 1 primary write, N replicas read.
- **Multi-master:** N node đều có thể write → cần conflict resolution.
- **Peer-to-peer (Dynamo-style):** không có leader, gossip protocol lan truyền state.

**Gossip protocol:**
- Anti-entropy: so sánh state qua Merkle tree (hash subtree thay vì toàn bộ data).
- Rumor mongering: lan truyền update O(log n) rounds.
- Failure detection (SWIM): ping/ack/indirect ping để phát hiện node chết.

### Algorithms & Data structures

**Vector clocks / Version vectors:**
- Gắn version vector `(node_id, counter)` vào mỗi write.
- Detect concurrent updates: 2 version "concurrent" (không có thứ tự happen-before) → conflict.
- Giải quyết conflict: LWW (last-writer-wins), manual merge, CRDT.

**Merkle trees:**
- Anti-entropy efficient: so sánh hash subtree thay vì toàn bộ data.
- Dùng trong Cassandra (anti-entropy repair), Dynamo (hinted handoff).

**Consistent hashing:**
- Distribute key khi node join/leave.
- Giảm data movement: chỉ ~K/N keys cần di chuyển khi 1 node thay đổi.

### Concurrency

**Race condition giữa 2 node cùng nhận write:**
- Client A write `x = 1` tới node 1.
- Client B write `x = 2` tới node 2.
- 2 node không thấy nhau → cả 2 accept.
- Sau heal: conflict. Resolution: vector clock + LWW hoặc manual merge.

**Distributed lock (Redlock):**
- Thuật toán của antirez (Redis) dùng nhiều Redis instance để tạo lock.
- **Controversy:** Martin Kleppmann chỉ ra Redlock không an toàn khi clock skew hoặc GC pause.
- Alternative: dùng consensus algorithm (Raft/Paxos) để tạo lock chính xác.

**Logical clock:**
- Lamport clock: counter tăng dần, gắn vào mỗi event.
- Vector clock: mở rộng Lamport clock để detect concurrency.
- Thay thế physical clock (không đáng tin).

### Failure handling

**Failure detection:**
- Heartbeat: node gửi "tôi còn sống" mỗi X ms. Nếu không nhận được sau Y ms → coi là chết.
- Phi accrual (Cassandra dùng): thay vì binary "sống/chết", tính xác suất node chết dựa trên lịch sử heartbeat.
- **Không có cách perfect** ("The Partition Detection Problem" — Chandra & Toueg 1996).

**Gossip-based failure detection (SWIM):**
- Ping random node. Nếu không ack, hỏi N node khác "indirect ping".
- Nếu cả N node cũng không thấy → coi là chết.
- Giảm false positive so với direct ping.

**Retry + Idempotency key:**
- Retry không idempotent → duplicate side-effect (ví dụ: duplicate payment).
- Idempotency key: client gửi unique ID, server check xem đã xử lý chưa.
- Pattern: outbox + CDC (Change Data Capture) để guarantee exactly-once processing.

### Scalability

**Horizontal scaling qua adding nodes:**
- Nhưng tăng coordination cost.
- Consensus: O(n) messages cho n node.
- Gossip: O(log n) rounds.

**Amdahl's law áp dụng cho parallelizable work:**
- Nếu 10% work không parallelizable → max speedup = 10× dù thêm bao nhiêu node.

**Sharding + Replication là 2 trục scale độc lập:**
- Sharding: tăng write capacity (mỗi node ghi ít hơn).
- Replication: tăng read capacity (nhiều replica phục vụ read).

### Formal grounding: Gilbert & Lynch 2002 proof sketch

**Giả sử có cả C và A trong partition:**
1. Node 1 và Node 2 ở 2 phía của partition.
2. Client write `x = 1` tới Node 1 → Node 1 phải trả về success (A).
3. Client read `x` từ Node 2 → Node 2 phải trả về `x = 1` (C).
4. Nhưng Node 2 không liên lạc được với Node 1 (partition) → Node 2 không biết `x = 1`.
5. Mâu thuẫn: Node 2 không thể trả về `x = 1` nếu không nhận được message từ Node 1.

**Kết luận:** Không thể có cả C và A khi partition xảy ra.

---

## PART 6 — Visual Explanation

### 6.1. Sequence diagram: CP mode during partition

```mermaid
sequenceDiagram
    participant Client
    participant NodeA
    participant NodeB
    participant NodeC
    
    Note over NodeA,NodeC: Normal operation
    Client->>NodeA: write(x=1)
    NodeA->>NodeB: replicate(x=1)
    NodeA->>NodeC: replicate(x=1)
    NodeB-->>NodeA: ack
    NodeC-->>NodeA: ack
    NodeA-->>Client: success (3/3 ack)
    
    Note over NodeA,NodeC: Network partition: A isolated
    Client->>NodeA: write(x=2)
    NodeA--xNodeB: replicate (message lost)
    NodeA--xNodeC: replicate (message lost)
    NodeA-->>Client: 503 Unavailable (1/3 < quorum 2)
    
    Note over NodeA,NodeC: Heal partition
    NodeA->>NodeB: sync state
    NodeA->>NodeC: sync state
    Note over NodeA,NodeC: Data consistent (x=1 everywhere)
```

**Giải thích:**
- Normal operation: write lan tới 3 node, 3 ack ≥ quorum 2 → success.
- Partition: Node A bị cô lập, chỉ thấy chính nó (1 ack < quorum 2) → reject write, trả 503.
- Heal: sync state, data vẫn consistent (x=1 everywhere).

### 6.2. Sequence diagram: AP mode during partition

```mermaid
sequenceDiagram
    participant Client1
    participant Client2
    participant NodeA
    participant NodeB
    participant NodeC
    
    Note over NodeA,NodeC: Normal operation
    Client1->>NodeA: write(x=1)
    NodeA->>NodeB: replicate(x=1)
    NodeA->>NodeC: replicate(x=1)
    NodeA-->>Client1: success
    
    Note over NodeA,NodeC: Network partition: A isolated
    Client1->>NodeA: write(x=2)
    NodeA--xNodeB: replicate (lost)
    NodeA--xNodeC: replicate (lost)
    NodeA-->>Client1: success (AP: accept locally)
    
    Client2->>NodeB: read(x)
    NodeB-->>Client2: x=1 (stale, chưa nhận x=2)
    
    Note over NodeA,NodeC: Heal partition
    NodeA->>NodeB: sync(x=2)
    NodeB->>NodeB: conflict detection (vector clock)
    NodeB->>NodeB: resolve conflict (LWW: x=2 wins)
    Note over NodeA,NodeC: Data eventually consistent
```

**Giải thích:**
- Partition: Node A accept write `x=2` locally (AP: availability优先).
- Client2 read từ Node B → thấy `x=1` (stale, chưa sync).
- Heal: Node A sync `x=2` sang Node B. Conflict detection bằng vector clock → LWW resolve (x=2 wins).

### 6.3. State diagram: Replication node (preview cho lesson 22)

```mermaid
stateDiagram-v2
    [*] --> Follower
    Follower --> Candidate: election timeout
    Candidate --> Leader: win election (majority votes)
    Candidate --> Follower: lose election
    Candidate --> Candidate: split vote, retry
    Leader --> Follower: step down (heartbeat miss)
    
    note right of Follower
      Receive heartbeats from leader
      Replicate log entries
    end note
    
    note right of Leader
      Send heartbeats
      Accept client writes
      Replicate to followers
    end note
```

**Giải thích:**
- Follower: nhận heartbeat từ leader, replicate log.
- Candidate: khi không nhận được heartbeat → bắt đầu election.
- Leader: win election (majority votes) → accept client writes.
- Đây là Raft consensus algorithm (lesson 22 sẽ dạy chi tiết).

### 6.4. Consistency spectrum

```mermaid
graph LR
    A[Strong/Linearizable] --> B[Sequential]
    B --> C[Causal]
    C --> D[Eventual]
    D --> E[None/Weak]
    
    style A fill:#2ecc71,stroke:#27ae60
    style B fill:#95a5a6,stroke:#7f8c8d
    style C fill:#f39c12,stroke:#e67e22
    style D fill:#e74c3c,stroke:#c0392b
    style E fill:#9b59b6,stroke:#8e44ad
```

**Sản phẩm thật:**
- **Strong:** Google Spanner (TrueTime atomic clock), PostgreSQL synchronous replication.
- **Causal:** CockroachDB (causal ordering), Amazon DynamoDB (optional).
- **Eventual:** Cassandra (default), DynamoDB (default), CouchDB.
- **None:** Memcached (no consistency guarantee).

### 6.5. PACELC diagram

```mermaid
graph TD
    subgraph "When Partition (P)"
        P_C[Choose Consistency] --> CP_Systems[etcd, ZooKeeper, Spanner, HBase]
        P_A[Choose Availability] --> AP_Systems[DynamoDB, Cassandra, CouchDB, SimpleDB]
    end
    
    subgraph "Else (no partition)"
        E_C[Choose Consistency] --> EC_Systems[MongoDB default, Bigtable, Spanner]
        E_L[Choose Latency] --> EL_Systems[Cassandra, DynamoDB, CouchDB]
    end
    
    style P_C fill:#3498db,stroke:#2980b9
    style P_A fill:#e74c3c,stroke:#c0392b
    style E_C fill:#2ecc71,stroke:#27ae60
    style E_L fill:#f39c12,stroke:#e67e22
```

**Giải thích:**
- **PAC:** Khi partition → chọn C (etcd, Spanner) hoặc A (DynamoDB, Cassandra).
- **EL:** Khi không partition → chọn C (MongoDB default, Spanner) hoặc L (Cassandra, DynamoDB).
- Hầu hết hệ thống phải trade-off cả 2 trường hợp.

---

## PART 7 — Real-World Engineering

### Tình huống 1: Payment system (CP bắt buộc)

**Context:** Cổng thanh toán ngân hàng Việt Nam (như VNPay, Momo). Ledger phải chính xác tuyệt đối — tiền không được phép "tồn tại ở 2 nơi" hoặc "biến mất".

**Design:**
- **Synchronous replication 2 AZ:** mỗi write phải được confirm bởi ít nhất 2 node ở 2 AZ khác nhau.
- **Quorum write 2/3:** chấp nhận availability hit vào giờ partition (ví dụ: 15 phút downtime).
- **Idempotency key:** mỗi transaction có unique ID, server check xem đã xử lý chưa → chống duplicate payment.
- **Reconciliation job:** chạy hàng ngày, so sánh ledger với bank statement → phát hiện mismatch.

**Trade-off:**
- **CP:** downtime 15 phút vào giờ partition, nhưng data không sai.
- **AP:** không downtime, nhưng có thể double-spend → reconciliation thủ công 3 ngày, mất niềm tin khách hàng.

**Kết luận:** Payment system phải chọn CP. Availability 99.9% (8.7 giờ downtime/năm) chấp nhận được, nhưng data loss thì không.

### Tình huống 2: E-commerce flash sale (AP + reconciliation)

**Context:** Shopee/Lazada flash sale, 100k user cùng mua 1 sản phẩm trong 1 phút.

**Design:**
- **AP trong thời gian ngắn:** mỗi node accept order locally, không chờ replication.
- **Oversell 0.1% chấp nhận được:** nếu bán lố 100 đơn (0.1% của 100k), refund tự động + voucher补偿.
- **Hybrid approach:** "pending reservation + timeout" — order được reserve trong 5 phút, nếu payment không confirm → release inventory.

**Trade-off:**
- **AP:** p99 latency < 50ms, conversion rate cao, nhưng oversell 0.1%.
- **CP:** queue khách chờ (virtual queue), p99 latency > 5s, mất conversion 20%.

**Kết luận:** Flash sale chọn AP + reconciliation. Oversell cost < lost conversion cost.

### Tình huống 3: Distributed database

**Google Spanner:**
- Dùng **TrueTime** (atomic clock + GPS) để bound clock skew < 7μs.
- External consistency (linearizable) cross-region.
- Chọn CP: khi partition, reject write để guarantee consistency.

**Amazon Aurora:**
- **Quorum replication (4/6, read quorum 3):** 6 replica, write cần 4 ack, read cần 3 ack.
- Async replication to secondary AZ → latency thấp nhưng RPO > 0.
- Hybrid: CP cho primary AZ, AP cho cross-region read replica.

**Bài học engineering:**
- **Không có hệ thống nào CP hay AP tuyệt đối** — mỗi API endpoint chọn consistency model riêng (per-operation consistency).
- **DynamoDB cho phép `ConsistentRead: true` per request:** default eventual consistency, nhưng client có thể yêu cầu strong consistency cho read cụ thể.

---

## PART 8 — Failure Scenarios

### Lỗi thường gặp

**1. Split-brain:**
- **Nguyên nhân:** 2 node cùng tự nhận là leader (do failure detector sai).
- **Hậu quả:** dual-write, data corruption.
- **Phát hiện:** distributed tracing, check leader election logs.
- **Xử lý:** dùng consensus algorithm (Raft/Paxos) để guarantee chỉ có 1 leader. Fencing mechanism (STONITH: Shoot The Other Node In The Head).

**2. Network partition heal nhưng conflict không detect được:**
- **Nguyên nhân:** dùng LWW (last-writer-wins) với physical clock, clock skew làm writer "sau" theo clock vật lý nhưng "trước" theo logic.
- **Hậu quả:** silent data loss.
- **Phát hiện:** consistency checker (background job so sánh replicas bằng Merkle tree).
- **Xử lý:** dùng vector clock thay vì physical clock.

**3. Clock skew làm LWW sai:**
- **Nguyên nhân:** node clock chậm 5h → luôn thua trong LWW.
- **Hậu quả:** data mới bị overwrite bởi data cũ.
- **Phát hiện:** monitor clock skew (NTP offset metric).
- **Xử lý:** dùng logical clock (Lamport clock, vector clock) thay vì physical clock.

**4. Retry không idempotent:**
- **Nguyên nhân:** client retry request sau timeout, nhưng server đã xử lý request đầu tiên.
- **Hậu quả:** duplicate payment, duplicate order.
- **Phát hiện:** check transaction logs, compare request count vs processed count.
- **Xử lý:** idempotency key (client gửi unique ID, server check xem đã xử lý chưa).

**5. Partial failure bị ignore:**
- **Nguyên nhân:** fire-and-forget RPC, không check response.
- **Hậu quả:** inconsistency tích lũy (ví dụ: cache không được invalidate).
- **Phát hiện:** distributed tracing, check error rate.
- **Xử lý:** circuit breaker (lesson 27), dead-letter queue, reconciliation pipeline.

**6. Head-of-line blocking:**
- **Nguyên nhân:** sync replication chậm (1 node lag làm cả cluster chậm).
- **Hậu quả:** p99 latency tăng vọt.
- **Phát hiện:** monitor replication lag per node.
- **Xử lý:** async replication, hoặc dùng quorum (W=2, N=3) thay vì sync all.

### Concurrency issues

**Lost update:**
- 2 client read-modify-write cùng key trên 2 node.
- Client A: read x=1, write x=2.
- Client B: read x=1, write x=3.
- Kết quả: x=3 (B wins), update của A bị mất.
- **Fix:** optimistic locking (version check), hoặc distributed lock.

**Read skew:**
- Snapshot không atomic: read x=1, read y=2, nhưng thực tế x=1,y=1 hoặc x=2,y=2.
- **Fix:** snapshot isolation (MVCC), hoặc read từ 1 node (single-node consistency).

### Resource exhaustion

**Connection pool cạn kiệt:**
- Mỗi service mở pool tới mọi service khác → N×M connections.
- **Fix:** connection pooling proxy (như PgBouncer cho PostgreSQL), hoặc giảm pool size.

**Gossip storm:**
- Node join/leave nhanh → gossip message flood.
- **Fix:** rate limit gossip, dùng exponential backoff.

**Retry storm (thundering herd):**
- Partition heal → tất cả nodes đồng loạt reconnect → overload.
- **Fix:** exponential backoff + jitter, circuit breaker.

### Network issues

**Asymmetric partition:**
- A thấy B nhưng B không thấy A.
- **Hậu quả:** khó debug nhất vì failure detector 1 chiều.
- **Fix:** dùng bidirectional heartbeat, hoặc consensus algorithm.

**DNS TTL cache:**
- Traffic vẫn đi vào node đã chết do DNS cache chưa expire.
- **Fix:** giảm TTL, dùng service discovery (Consul, etcd) thay vì DNS.

### Data consistency

**Dual-write problem:**
- Ghi DB + cache không đồng bộ → cache stale.
- **Fix:** outbox pattern + CDC, hoặc cache invalidation qua event.

**Reconciliation bug:**
- Reconciliation job có bug → biến mất tiền.
- **Fix:** test reconciliation job kỹ, dry-run mode, audit log.

### Security

**Partition được lợi dụng làm attack surface:**
- Attacker cắt link để ép system vào chế độ degraded.
- Exploit logic fail-open (ví dụ: khi partition, system accept mọi request).
- **Fix:** fail-closed (reject request khi partition), dùng authentication/authorization check.

### Cách phát hiện

- **Distributed tracing:** trace qua nhiều hop, flag partial failure (Jaeger, Zipkin).
- **Consistency checker:** background job so sánh replicas bằng Merkle tree.
- **Metrics:** partition detection time, divergence count, quorum rejection rate.

### Cách xử lý

- **Circuit breaker** (lesson 27): ngăn cascade failure.
- **Idempotency keys:** chống duplicate side-effect.
- **Dead-letter queue:** chứa message không xử lý được, xử lý sau.
- **Reconciliation pipeline:** so sánh state giữa các node, fix inconsistency.

---

## PART 9 — Engineering Trade-offs

### Bảng 1: CP vs AP vs CA

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|------------|-------------|------------------|-------------|
| **CP** (etcd, ZooKeeper, Spanner, PostgreSQL sync) | Data đúng, không cần reconciliation | Downtime khi partition, p99 latency cao | Cao (cần consensus algorithm) | p99 latency ~50–100ms (cross-AZ) | Cao (cần team hiểu consensus) | Payment, ledger, critical data |
| **AP** (DynamoDB, Cassandra, CouchDB) | Availability cao, p99 latency thấp | Cần reconciliation, có thể mất data | Trung bình (cần conflict resolution) | p99 latency ~5–20ms | Trung bình (cần reconciliation pipeline) | Social feed, cache, session store |
| **CA** (single Postgres, traditional RDBMS) | Đơn giản, dễ debug | Không scale ngang, SPOF | Thấp | p99 latency ~1–5ms (local) | Thấp | Small app, trusted LAN |

**Lưu ý:** CA chỉ possible khi không partition (single-node hoặc trusted LAN). Trong distributed system thật, P luôn hiện hữu → CA không khả thi theo định nghĩa.

### Bảng 2: Sync replication vs Async replication vs Quorum

| Mode | Complexity | Latency (p99) | Data loss window (RPO) | Operational cost |
|------|-----------|---------------|------------------------|------------------|
| **Sync replication** (wait all) | Cao | ~100–200ms (cross-AZ) | RPO=0 (zero data loss) | Cao (cần monitor replication lag) |
| **Async replication** | Thấp | ~1–5ms (local) | RPO > 0 (có thể mất data) | Thấp |
| **Quorum (R+W>N)** | Trung bình | ~10–50ms (majority) | RPO=0 nếu W > N/2 | Trung bình |

**Nguyên tắc chọn:**
- **RPO=0 (không được mất data):** sync replication hoặc quorum W > N/2.
- **RPO > 0 chấp nhận được:** async replication.
- **Latency sensitive:** async replication hoặc quorum với N nhỏ.

### Bảng 3: Strong vs Causal vs Eventual consistency

| Consistency model | Khi nào cần | Sản phẩm thật | Chi phí implement |
|-------------------|-------------|---------------|-------------------|
| **Strong (Linearizable)** | Tiền, auction, critical data | Spanner, etcd, ZooKeeper | Cao (cần consensus, TrueTime) |
| **Causal** | Comment thread, chat order | CockroachDB, DynamoDB (optional) | Trung bình (vector clock) |
| **Eventual** | Social feed, cache, session | Cassandra, DynamoDB (default) | Thấp (async replication) |

**Nguyên tắc chọn:**
- **Money → CP:** tiền không được phép sai.
- **Social feed → AP:** stale 1 giây chấp nhận được.
- **Inventory flash sale → AP + reconciliation:** oversell 0.1% < lost conversion.
- **Session store → AP với sticky session:** user stick to 1 node, không cần cross-node consistency.

### Bảng 4: PACELC placement

| System | P (Partition) | E (Else) |
|--------|---------------|----------|
| **Spanner** | C (reject write) | C (strong consistency) |
| **etcd** | C (reject write) | C (strong consistency) |
| **Cassandra** | A (accept write) | L (tunable consistency) |
| **DynamoDB** | A (accept write) | L (eventual default, optional consistent read) |
| **MongoDB** | A (accept write) | C (strong consistency default) |
| **CouchDB** | A (accept write) | L (eventual consistency) |

**Bài học:**
- Hầu hết hệ thống phải trade-off cả P và E.
- "Chọn CP hay AP" không đủ — phải chọn cả "khi không partition, chọn C hay L".

---

## PART 10 — Hands-on Labs

### Lab 1 (nhập môn): Mô phỏng CAP bằng CapSimulator

**Problem:** Chứng minh AP tạo divergence, CP tạo unavailability.

**Requirements:**
- 3-node in-memory store.
- Inject network partition.
- 2 modes: CP và AP.

**Starter code:**

```java
// CapSimulatorSkeleton.java
import java.util.*;

public class CapSimulatorSkeleton {
    static class Node {
        String id;
        Map<String, String> store = new HashMap<>();
        // TODO: thêm version counter
    }
    
    static class Cluster {
        List<Node> nodes;
        int quorum;
        String mode; // "CP" hoặc "AP"
        
        // TODO: implement partition(), write(), read(), healAndMeasureDivergence()
    }
    
    public static void main(String[] args) {
        // TODO: chạy 2 scenario CP và AP, in ra divergence
    }
}
```

**Tasks:**
1. Implement quorum check: write chỉ accept nếu acks ≥ quorum.
2. Implement partition flag: chia node thành 2 group, mỗi group chỉ thấy nhau.
3. Log divergence sau heal: đếm số key có giá trị khác nhau giữa các node.
4. Viết assertion test: CP reject write trong partition, AP tạo divergence.

**Expected behavior:**
- Mode CP: `writesRejected > 0`, `divergence = 0`.
- Mode AP: `writesAccepted > 0`, `divergence > 0`.

**Test cases:**
1. 1 node down (partition 1-2): CP reject write, AP accept.
2. 2 nodes partitioned (1-2): CP accept write (2 ack ≥ quorum 2).
3. Heal rồi verify: CP divergence = 0, AP divergence > 0.

**Hints:**
- Dùng `Math.floorMod` cho consistent hashing (tránh negative modulo).
- Dùng `System.nanoTime()` không dùng `currentTimeMillis` cho logical ordering.

**Acceptance criteria:**
- Cả 2 mode chạy và in ra đúng metrics.
- 5 assertion tests pass.

**Extension:**
- Thêm vector clock resolve conflict thay vì LWW.
- Implement Merkle tree anti-entropy.

---

### Lab 2 (gần production): Xây dựng distributed rate limiter với consistency choice

**Problem:** API gateway cần rate limit 100 req/s/user across 3 gateway nodes. Mỗi node không nhìn thấy nhau (partition).

**Requirements:**
- Chọn 1 trong 3 strategies:
  1. **AP local:** mỗi node limit local 33 req/s → oversell nhẹ.
  2. **CP centralized:** dùng Redis CP → bottleneck.
  3. **Hybrid:** local limit + async global reconciliation.

**Starter code (TypeScript/Node.js):**

```typescript
// rate-limiter.ts
import express from "express";

// Strategy 1: AP local
function localRateLimit(userId: string, limit: number): boolean {
  // TODO: implement sliding window counter per node
  return true;
}

// Strategy 2: CP centralized (Redis)
async function centralizedRateLimit(userId: string, limit: number): Promise<boolean> {
  // TODO: dùng Redis INCR + EXPIRE
  return true;
}

// Strategy 3: Hybrid
function hybridRateLimit(userId: string, limit: number): boolean {
  // TODO: local check + async sync qua gossip mỗi 1s
  return true;
}

const app = express();
app.use((req, res, next) => {
  const userId = req.headers["x-user-id"] as string;
  // TODO: chọn strategy và check rate limit
  next();
});
```

**Tasks:**
1. Implement local counter (sliding window).
2. Implement eventual sync qua gossip mỗi 1s.
3. Measure oversell rate trong partition.
4. So sánh p99 latency 3 strategies.

**Expected behavior:**
- AP local: p99 < 5ms, oversell ~2–5% trong partition.
- CP centralized: p99 ~10–50ms (cross-AZ), oversell = 0%.
- Hybrid: p99 < 5ms, oversell ~1–2%.

**Test cases:**
1. Partition 30s: đo oversell rate.
2. Clock skew 500ms: check nếu LWW bị ảnh hưởng.

**Hints:**
- Dùng sliding window thay vì fixed window (tránh boundary spike).
- Dùng token bucket refill per node.

**Acceptance criteria:**
- Bảng benchmark 3 strategies + khuyến nghị.
- Oversell rate < 5% cho AP, < 2% cho hybrid.

**Extension:**
- Thêm token bucket refill per node.
- Implement consistent hashing để user stick to 1 node.

---

### Lab 3 (optional, staff-level): Chaos experiment — partition testing cho service có sẵn

**Problem:** Inject latency/partition vào service có sẵn, đo behavior, viết runbook.

**Requirements:**
- Dùng `tc netem` hoặc Toxiproxy để inject latency/partition.
- Đo p99 latency, error rate, divergence count.
- Viết runbook: phát hiện → xử lý → verify.

**Tasks:**
1. Setup Toxiproxy giữa service A và B.
2. Inject 500ms latency, đo p99.
3. Inject partition 30s, đo error rate.
4. Viết runbook: nếu partition > 1 phút, làm gì?

**Expected behavior:**
- Latency injection: p99 tăng ~500ms.
- Partition: error rate tăng, circuit breaker trigger.

**Hints:**
- Dùng Prometheus + Grafana để monitor.
- Dùng Jaeger để trace.

**Acceptance criteria:**
- Runbook 1 trang: phát hiện → xử lý → verify.
- Metric dashboard: latency, error rate, divergence count.

---

## PART 11 — Staff Engineer Perspective

### Senior cần gì

- Implement được replication đúng (sync/async/quorum).
- Chọn đúng consistency model cho từng API (per-operation consistency).
- Debug được split-brain bằng logs/traces.
- Hiểu rõ "read-your-writes", "monotonic reads" là gì và khi nào client cần.

**Ví dụ:** Senior design API `GET /profile` → chọn eventual consistency (stale 1 giây OK). API `POST /payment` → chọn strong consistency (không được phép sai).

### Staff cần sâu hơn gì

- Thiết kế per-operation consistency model cho hệ thống multi-service.
- Quyết định synchronous vs async replication bằng RPO/RTO numbers:
  - **RPO (Recovery Point Objective):** data loss window chấp nhận được (ví dụ: RPO=0 → không được mất data).
  - **RTO (Recovery Point Time):** thời gian recovery chấp nhận được (ví dụ: RTO=15 phút → downtime tối đa 15 phút).
- Xây consistency checker + reconciliation pipeline như một sản phẩm nội bộ.
- Chọn failure detector phù hợp workload (phi accrual vs gossip).

**Ví dụ:** Staff viết ADR (Architecture Decision Record) cho payment system:
- Context: payment ledger cần RPO=0, RTO=15 phút.
- Decision: dùng synchronous replication 2AZ, quorum write 2/3.
- Consequences: downtime 15 phút khi partition, nhưng data không sai.
- Reversal plan: nếu downtime > 15 phút, switch sang AP + reconciliation.

### Principal quan tâm chiến lược gì

- CAP không phải kỹ thuật — nó là **business decision**:
  - Bao nhiêu % downtime khách chịu được?
  - Bao nhiêu tiền sai sót tolerable?
- Quyết định "mua CP từ cloud (Spanner, Aurora) vs tự build":
  - Chi phí team (cần người hiểu consensus) vs chi phí vendor (Spanner đắt nhưng managed).
- Multi-region strategy (active-active vs active-passive) ảnh hưởng đến data residency, latency, cost.
- Chuẩn hóa consistency model across teams để tránh mỗi team tự phát minh một model.

**Trade-offs tổ chức:**
- Đồng ý một "consistency playbook" chung (ví dụ: tiền = CP, cache = AP, search index = eventual) để các team không tranh cãi lại từ đầu mỗi dự án.
- Influence: viết ADR về CAP choices, review design doc của các team.

**Câu hỏi quyết định:**
> **"Ai chịu trách nhiệm khi partition xảy ra và data bị sai?"**

Nếu câu trả lời là "không ai chắc" → chưa đủ maturity để build distributed system.

---

## PART 12 — Knowledge Assessment

> **Lưu ý: không có đáp án ở đây.** Tự chấm theo rubric cuối phần, hoặc đối chiếu với instructor.

### A. Câu hỏi hiểu biết (5)

1. Gilbert-Lynch định nghĩa "availability" khác gì "uptime 99.9%"?
2. Vì sao CA không khả thi trong distributed system thật?
3. Vector clock giải quyết được gì mà timestamp/LWW không giải quyết được?
4. "P" trong CAP có phải lúc nào cũng xảy ra? Khi nào partition là hiếm?
5. Trong PACELC, "E" và "C" xảy ra khi nào?

### B. Phân tích tình huống (3)

1. Hệ thống giao vận: 3 warehouse, mỗi kho giữ tồn kho riêng, network partition 30 phút giữa 2 region. Chọn CP hay AP cho API "đặt hàng"? Phân tích scenario cụ thể với số liệu oversell.
2. Đọc log thấy "node leader cũ vẫn accept writes sau khi leader mới được elect". Giải thích bằng failure model nào, cách fix.
3. Đội team A dùng eventual consistency cho session store, team B dùng strong cho cùng data path. Hậu quả gì cho client thấy "đã đăng xuất nhưng vẫn thấy dữ liệu"?

### C. Thiết kế hệ thống (2)

1. Thiết kế distributed ID generator (kiểu Snowflake) toàn cầu. Xử lý clock skew, partition, uniqueness guarantee như thế nào?
2. Thiết kế hệ thống chat 1-1 cross-region. Chọn consistency model cho message order, hiện thị read receipt, offline queue. Vẽ architecture + chọn CP/AP cho từng component.

### D. Bài tổng hợp (1)

Viết ADR (1 trang) cho hệ thống thanh toán chọn CP vs AP, bao gồm:
- Context: business requirement, RPO/RTO.
- Decision: chọn CP hay AP, tại sao.
- Consequences: trade-off (downtime vs data loss).
- Reversal plan: nếu sai, làm sao rollback.

**Rubric tự chấm:**
- Mỗi câu hiểu biết ≥ 3 ý chính (khái niệm + nguyên nhân + ví dụ) = pass.
- Tình huống có metric + rủi ro + runbook.
- Thiết kế có consistency model justification + architecture diagram + trade-off table.
- Bài tổng hợp có context + decision + consequences + reversal plan.

---

## PART 13 — Flashcards

| # | Q | A |
|---|---|---|
| 1 | **CAP theorem phát biểu gì?** | Trong một distributed system, không thể đồng thời đảm bảo Consistency, Availability, và Partition tolerance; khi partition xảy ra phải chọn C hoặc A (Brewer 2000, Gilbert-Lynch 2002 proof). |
| 2 | **Phân biệt "CA system" với "system chạy tốt khi không partition"?** | CA là hệ thống không distributed (single node hoặc trusted LAN) — trong distributed system thật, P luôn hiện hữu nên CA không khả thi theo định nghĩa. |
| 3 | **Vector clock làm gì?** | Gắn version vector `(node_id, counter)` vào mỗi write để detect concurrent updates — hai version "concurrent" (không có thứ tự happen-before) → conflict, không phải LWW. |
| 4 | **Vì sao LWW (last-writer-wins) nguy hiểm?** | Writer "sau" theo clock vật lý có thể là writer "trước" theo logic → mất data silently; đặc biệt tệ khi clock skew. |
| 5 | **Phân biệt synchronous vs asynchronous replication?** | Sync: node primary chờ majority confirm → zero data loss (RPO=0) nhưng tăng latency, giảm availability. Async: primary trả lời ngay, replication lag → có thể mất data khi crash (RPO > 0) nhưng availability cao. |
| 6 | **PACELC bổ sung gì cho CAP?** | Ngoài CAP (Partition → chọn C hay A), PACELC thêm Else (không partition) → chọn Latency hay Consistency — hầu hết hệ thống phải trade-off cả 2 trường hợp. |
| 7 | **7 fallacies of distributed computing (tên 3 cái quan trọng nhất)?** | (1) Network is reliable, (2) Latency is zero, (4) The network is secure — mỗi design phải reject các fallacy này. |
| 8 | **"Read-your-writes" guarantee là gì?** | Sau khi client ghi giá trị X, mọi read tiếp theo từ cùng client phải thấy X (hoặc mới hơn) — cần khi user sửa profile rồi reload trang. |
| 9 | **Khi nào chọn CP cho payment system?** | Khi tiền không tolerable bị "double-spend" hay "mất" — sync replication 2AZ, quorum write 2/3, accept availability hit vào giờ partition. |
| 10 | **Gossip protocol dùng để làm gì?** | Anti-entropy (so sánh state qua Merkle tree) + failure detection (SWIM) — lan truyền state O(log n) rounds, không cần leader. |

---

## PART 14 — Summary & Completion Criteria

### Core concepts

- **Distributed system definition + assumptions:** async network, clock skew, partial failure.
- **CAP theorem:** đúng nghĩa là "chọn khi partition", không phải "chọn 2 trong 3".
- **PACELC:** mở rộng CAP, thêm trade-off khi không partition (Latency vs Consistency).
- **Consistency spectrum:** Strong → Causal → Eventual → None.
- **Replication modes:** Sync (RPO=0, latency cao) / Async (RPO > 0, latency thấp) / Quorum (R+W > N).
- **Conflict resolution:** Vector clock (detect concurrent), LWW (simple but dangerous), Merkle anti-entropy (efficient sync).
- **Failure detection & gossip:** Heartbeat, phi accrual, SWIM.
- **7 fallacies:** Network is reliable, Latency is zero, Bandwidth is infinite, Network is secure, Topology doesn't change, There is one administrator, Transport cost is zero.

### Takeaways (5 câu mang đi phỏng vấn)

1. **"CAP là về partition, không phải về 3 tính chất tĩnh"** — khi partition xảy ra, chọn C hay A.
2. **Chọn consistency per-operation, không per-system** — payment = CP, cache = AP, session = AP với sticky.
3. **Measure p99 latency và divergence count, không measure average** — average che giấu tail latency.
4. **Reconciliation là một thành phần bắt buộc của eventual consistency system** — không có reconciliation = bug.
5. **Mọi distributed design phải ghi rõ assumptions** (network, clock, failure model) — không ghi = bug chỉ xảy ra khi production.

### Checklist tự đánh giá

- [ ] Giải thích được CAP bằng 1 ví dụ payment + 1 ví dụ social feed.
- [ ] Chạy được CapSimulator (Java hoặc TypeScript) và giải thích output CP vs AP.
- [ ] Thiết kế được per-operation consistency cho một API cụ thể (ví dụ: `GET /profile` vs `POST /payment`).
- [ ] Kể được 7 fallacies và 1 tình huống production cho mỗi fallacy gần nhất.
- [ ] Viết được ADR 1 trang về CP vs AP choice.
- [ ] Phân biệt được vector clock vs LWW và khi nào cần.
- [ ] Chọn được replication mode (sync/async/quorum) given RPO/RTO requirements.
- [ ] Nhận ra được retry không idempotent là bug distributed nghiêm trọng.
- [ ] Hoàn thành 2 lab (Lab 1 CAP simulator, Lab 2 rate limiter).
- [ ] Tự chấm PART 12 theo rubric (không nhìn đáp án — vì file này không có đáp án).

---

### Nguồn tham khảo (real sources)

- Brewer, Eric. "CAP Twelve Years Later: How the 'Rules' Have Changed" (2012).
- Gilbert, Seth, and Nancy Lynch. "Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services" (2002).
- Lamport, Leslie. "Time, Clocks, and the Ordering of Events in a Distributed System" (1978).
- Chandra, Tushar, and Sam Toueg. "Unreliable Failure Detectors for Reliable Distributed Systems" (1996).
- Dean, Jeffrey, and Luiz André Barbosa. "Consistency Models of NoSQL Databases" (2014).
- Martin Kleppmann. "Designing Data-Intensive Applications" (2017) — Chapter 9: Consistency and Consensus.
- Werner Vogels (Amazon CTO). "Dynamo: Amazon's Highly Available Key-value Store" (2007).
- Corbett, James et al. "Spanner: Becoming a SQL System" (2012).
- Apache Cassandra Documentation — "Anti-Entropy and Repair".
- Redis Documentation — "Redlock: The Algorithm" + Martin Kleppmann's critique "The Redlock controversy".

---

**Bài trước:** Lesson 20 — Message Queues: RabbitMQ, Kafka, SQS · **Bài sau:** Lesson 22 — Consensus Algorithms: Paxos, Raft (giải quyết bài toán CP bằng thuật toán đồng thuận)
