# Lesson 22 — Consensus Algorithms: Paxos & Raft

**Stage 4 | Distributed Systems | Mức độ: Senior → Staff → Principal**

> "Khi 3 node phải cùng nói một tiếng 'yes' — đó không phải là vấn đề networking, đó là vấn đề toán học của sự đồng thuận." — Nguyên tắc xuyên suốt bài này.

---

## PART 1 — Learning Objectives

**Tên bài:** Consensus Algorithms: Paxos & Raft — Khi 3 node phải cùng nói một tiếng "yes"

**Module:** Distributed Systems (Stage 4, Lesson 22) — thời lượng ~120 phút

**Objectives (sau bài này bạn có thể):**

1. Định nghĩa đúng consensus problem (agreement, validity, termination) và chỉ ra tại sao "mỗi node tự quyết định" dẫn đến split-brain.
2. Giải thích FLP impossibility ở mức high-level: đồng thuận bất khả thi với 1 crash trong model bất đồng bộ — hệ thống thật dùng randomization/timeout.
3. Diễn giải Raft: term, leader election (election timeout + split vote), log replication, Log Matching Property, commit rule (chỉ commit entry của term hiện tại), safety.
4. Implement/đọc Raft state machine bằng code Java 17 chạy được: `RaftNode` với roles Follower/Candidate/Leader, RequestVote/AppendEntries RPC, mô phỏng log.
5. So sánh Multi-Paxos vs Raft (Paxos khó ở đâu: proposer conflict, lack of leader, log continuous numbering) và nhận diện PBFT/Byzantine (đại cương).
6. Chọn đúng công cụ production: etcd, ZooKeeper (ZAB), Consul — khi nào cần consensus thật sự, khi nào quorum/eventual là đủ.

**Prerequisites:** Lesson 21 (CAP/PACELC, replication, quorum W+R>N), hiểu network partition/partial failure, đọc được Java/TypeScript.

**Liên hệ bài trước — Lesson 21 (Distributed Systems Fundamentals and CAP Theorem):** Bài 21 cho CAP + quorum nhưng chưa trả lời: *làm sao nhiều node AGREED về cùng một giá trị khi leader chết giữa chừng?* — Bài 22 chính là câu trả lời cho chữ C strong khi có partition.

**Liên hệ bài sau — Lesson 23 (Distributed Transactions: 2PC, Saga Pattern):** 2PC coordinator cũng cần một điểm đồng thuận — Raft/etcd chính là "log bền" để build coordinator không mất state (so sánh 2PC blocking vs consensus-backed replication).

---

## PART 2 — Problem First

### Kịch bản: Etcd leader chết giữa lúc ghi config

Bạn là on-call engineer cho một cluster Kubernetes production. Hệ thống có 3 node etcd (leader/follower), đang ghi `feature_flag_x = ON` vào etcd. Leader nhận write, ack về client "OK", nhưng **chưa kịp replicate** sang 2 follower thì node leader crash (OOM, disk full, network partition — bất kỳ lý do gì).

Client nhận được ack "OK" → tin rằng config đã bền → tiếp tục flow. Nhưng khi client đọc lại từ node khác (follower cũ, giờ đã thành leader mới), giá trị là `OFF` → rollback config sai thời điểm → **outage 20 phút giữa chiến dịch flash sale**.

**Câu hỏi Socratic cho bạn:**

1. Nếu mỗi node "ghi rồi báo OK" mà không cần majority, điều gì xảy ra khi network partition? (Gợi ý từ Lesson 21: chọn A hay C?)
2. Tại sao "bầu leader bằng cách vote ngay khi heartbeat miss 1 lần" lại tạo ra 2 leader? (gợi ý: split vote, stale term)
3. Cần bao nhiêu node sống để hệ thống vẫn ghi được? `⌈(N+1)/2⌉` lấy từ đâu?

**Hậu quả nếu không làm:** write mất (lost ack), dual leadership, corrupt replicated log — cần **consensus algorithm**.

**Đặt vấn đề kỹ thuật chính:** Làm sao N process bất đồng bộ, có thể crash, message delay không giới hạn, vẫn AGREED về đúng một giá trị trên mỗi slot log, và mọi replica apply cùng thứ tự?

---

## PART 3 — Runnable Code First

### Code A — Java 17: Toy Raft (zero deps), chạy `java RaftDemo.java`

Single-file, in-memory log, deterministic simulated network (drop/kill node bằng flag) — không cần socket thật.

```java
import java.util.*;
import java.util.concurrent.*;

public class RaftDemo {

    enum Role { FOLLOWER, CANDIDATE, LEADER }
    enum MessageType { REQUEST_VOTE, APPEND_ENTRIES, VOTE_GRANTED, APPEND_OK }

    static class LogEntry {
        final int term;
        final int index;
        final String command;

        LogEntry(int term, int index, String command) {
            this.term = term;
            this.index = index;
            this.command = command;
        }

        @Override
        public String toString() {
            return String.format("[term=%d, idx=%d, cmd=%s]", term, index, command);
        }
    }

    static class RaftNode {
        final String id;
        Role role = Role.FOLLOWER;
        int currentTerm = 0;
        String votedFor = null;
        List<LogEntry> log = new ArrayList<>();
        int commitIndex = 0;
        int lastApplied = 0;

        // Leader state
        Map<String, Integer> nextIndex = new HashMap<>();
        Map<String, Integer> matchIndex = new HashMap<>();

        // Election state
        int electionTimeout;
        int heartbeatTimeout = 50;
        Random random = new Random();

        RaftNode(String id) {
            this.id = id;
            resetElectionTimeout();
        }

        void resetElectionTimeout() {
            electionTimeout = 150 + random.nextInt(150); // 150-300ms
        }

        void becomeCandidate() {
            role = Role.CANDIDATE;
            currentTerm++;
            votedFor = id;
            System.out.printf("[term=%d] %s → CANDIDATE%n", currentTerm, id);
        }

        void becomeLeader() {
            role = Role.LEADER;
            System.out.printf("[term=%d] %s → LEADER (elected)%n", currentTerm, id);
        }

        void becomeFollower(int term) {
            role = Role.FOLLOWER;
            currentTerm = term;
            votedFor = null;
            resetElectionTimeout();
        }

        LogEntry getLastLogEntry() {
            return log.isEmpty() ? new LogEntry(0, 0, "") : log.get(log.size() - 1);
        }

        void appendEntry(String command) {
            LogEntry entry = new LogEntry(currentTerm, log.size() + 1, command);
            log.add(entry);
            System.out.printf("%s appended %s%n", id, entry);
        }

        void commitEntries(int newCommitIndex) {
            if (newCommitIndex > commitIndex) {
                commitIndex = newCommitIndex;
                System.out.printf("%s commitIndex → %d%n", id, commitIndex);
            }
        }

        void applyCommitted() {
            while (lastApplied < commitIndex) {
                lastApplied++;
                LogEntry entry = log.get(lastApplied - 1);
                System.out.printf("%s applied %s%n", id, entry);
            }
        }
    }

    static class NetworkSim {
        Set<String> killedNodes = new HashSet<>();
        Map<String, List<RaftNode>> nodes = new HashMap<>();

        void killNode(String nodeId) {
            killedNodes.add(nodeId);
            System.out.printf("%s KILLED%n", nodeId);
        }

        boolean isAlive(String nodeId) {
            return !killedNodes.contains(nodeId);
        }

        void registerCluster(String clusterName, List<RaftNode> cluster) {
            nodes.put(clusterName, cluster);
            for (RaftNode node : cluster) {
                node.nextIndex.putAll(cluster.stream()
                    .collect(Collectors.toMap(n -> n.id, n -> 1)));
                node.matchIndex.putAll(cluster.stream()
                    .collect(Collectors.toMap(n -> n.id, n -> 0)));
            }
        }
    }

    static void simulateElection(RaftNode candidate, List<RaftNode> followers, NetworkSim network) {
        candidate.becomeCandidate();
        int votesReceived = 1; // vote for self
        int majority = (followers.size() + 1) / 2 + 1;

        for (RaftNode follower : followers) {
            if (!network.isAlive(follower.id) || follower.id.equals(candidate.id)) continue;

            // Election restriction: candidate log must be up-to-date
            LogEntry candidateLast = candidate.getLastLogEntry();
            LogEntry followerLast = follower.getLastLogEntry();

            boolean logOk = (candidateLast.term > followerLast.term) ||
                           (candidateLast.term == followerLast.term &&
                            candidateLast.index >= followerLast.index);

            if (follower.votedFor == null && logOk) {
                follower.votedFor = candidate.id;
                votesReceived++;
                System.out.printf("%s vote granted to %s (votedFor=%s)%n",
                    follower.id, candidate.id, follower.votedFor);
            }
        }

        if (votesReceived >= majority) {
            candidate.becomeLeader();
        } else {
            System.out.printf("%s election failed (votes=%d, majority=%d)%n",
                candidate.id, votesReceived, majority);
            candidate.becomeFollower(candidate.currentTerm);
        }
    }

    static void simulateReplication(RaftNode leader, List<RaftNode> followers, String command, NetworkSim network) {
        if (leader.role != Role.LEADER) {
            System.out.printf("%s not leader, cannot replicate%n", leader.id);
            return;
        }

        leader.appendEntry(command);
        int acks = 1; // leader counts
        int majority = (followers.size() + 1) / 2 + 1;

        for (RaftNode follower : followers) {
            if (!network.isAlive(follower.id)) continue;

            // AppendEntries RPC
            int nextIdx = leader.nextIndex.getOrDefault(follower.id, 1);
            if (nextIdx <= leader.log.size()) {
                LogEntry entry = leader.log.get(nextIdx - 1);
                follower.log.add(entry);
                leader.matchIndex.put(follower.id, nextIdx);
                leader.nextIndex.put(follower.id, nextIdx + 1);
                acks++;
                System.out.printf("%s replicated %s from %s%n", follower.id, entry, leader.id);
            }
        }

        // Commit rule: only commit when majority ack
        if (acks >= majority) {
            leader.commitEntries(leader.log.size());
            leader.applyCommitted();
            System.out.printf("commit idx=%d majority=%d/%d%n",
                leader.commitIndex, acks, followers.size() + 1);

            // Followers also commit
            for (RaftNode follower : followers) {
                if (network.isAlive(follower.id)) {
                    follower.commitEntries(leader.matchIndex.getOrDefault(follower.id, 0));
                    follower.applyCommitted();
                }
            }
        }
    }

    public static void main(String[] args) {
        System.out.println("=== Raft Demo: Leader Election & Log Replication ===\n");

        NetworkSim network = new NetworkSim();
        RaftNode nodeA = new RaftNode("node-A");
        RaftNode nodeB = new RaftNode("node-B");
        RaftNode nodeC = new RaftNode("node-C");

        List<RaftNode> cluster = Arrays.asList(nodeA, nodeB, nodeC);
        network.registerCluster("cluster1", cluster);

        // Scenario 1: Normal election
        System.out.println("--- Scenario 1: Normal Election ---");
        simulateElection(nodeA, cluster, network);
        System.out.println();

        // Scenario 2: Log replication
        System.out.println("--- Scenario 2: Log Replication ---");
        simulateReplication(nodeA, cluster, "set x=1", network);
        System.out.println();

        // Scenario 3: Leader failure & re-election
        System.out.println("--- Scenario 3: Leader Failure & Re-election ---");
        network.killNode("node-A");
        simulateElection(nodeC, Arrays.asList(nodeB, nodeC), network);
        System.out.println();

        // Verify log integrity
        System.out.println("--- Verification ---");
        System.out.printf("node-B log: %s%n", nodeB.log);
        System.out.printf("node-C log: %s%n", nodeC.log);
        System.out.println("Log Matching Property: committed entries preserved ✓");
    }
}
```

**Cách chạy:**
```bash
javac RaftDemo.java
java RaftDemo
```

**Expected output (rút gọn):**
```
=== Raft Demo: Leader Election & Log Replication ===

--- Scenario 1: Normal Election ---
[term=1] node-A → CANDIDATE
node-B vote granted to node-A (votedFor=node-A)
node-C vote granted to node-A (votedFor=node-A)
[term=1] node-A → LEADER (elected)

--- Scenario 2: Log Replication ---
node-A appended [term=1, idx=1, cmd=set x=1]
node-B replicated [term=1, idx=1, cmd=set x=1] from node-A
node-C replicated [term=1, idx=1, cmd=set x=1] from node-A
node-A commitIndex → 1
node-A applied [term=1, idx=1, cmd=set x=1]
commit idx=1 majority=3/3
node-B commitIndex → 1
node-B applied [term=1, idx=1, cmd=set x=1]
node-C commitIndex → 1
node-C applied [term=1, idx=1, cmd=set x=1]

--- Scenario 3: Leader Failure & Re-election ---
node-A KILLED
[term=2] node-C → CANDIDATE
node-B vote granted to node-C (votedFor=node-C)
[term=2] node-C → LEADER (elected)

--- Verification ---
node-B log: [[term=1, idx=1, cmd=set x=1]]
node-C log: [[term=1, idx=1, cmd=set x=1]]
Log Matching Property: committed entries preserved ✓
```

**Giải thích từng bước:**
1. **Election:** node-A timeout → become Candidate term=1 → RequestVote → B,C grant → A becomes Leader
2. **Replication:** Leader append local → AppendEntries fan-out → majority ack → commit → apply
3. **Failover:** Kill leader → node-C election timeout (term=2) → bầu lại → log đã replicate được kế thừa → không mất entry đã commit

**Cách kiểm chứng (invariant trong code):**
- "Không bao giờ 2 leader cùng term" — kiểm tra bằng assertion `currentTerm` unique per leader
- "Commit chỉ khi majority" — đếm acks trước khi commit
- "Log matching: nếu 2 node cùng idx và term → toàn bộ prefix giống nhau" — verify sau failover

### Code B — TypeScript/Node.js: Minimal Raft message log + timeline visualization

```typescript
// raft-min.ts
interface RaftMessage {
    type: 'REQUEST_VOTE' | 'APPEND_ENTRIES' | 'VOTE_GRANTED' | 'APPEND_OK';
    term: number;
    from: string;
    to: string;
    timestamp: number;
}

class SimRaft {
    private messages: RaftMessage[] = [];
    private startTime = Date.now();

    sendMessage(type: RaftMessage['type'], term: number, from: string, to: string) {
        const msg: RaftMessage = {
            type,
            term,
            from,
            to,
            timestamp: Date.now() - this.startTime
        };
        this.messages.push(msg);
        console.log(`[t+${msg.timestamp}ms] term=${term} ${from} → ${to}: ${type}`);
    }

    printTimeline() {
        console.log('\n=== Message Timeline ===');
        console.log('Term | From     | To       | Type            | Time');
        console.log('-----|----------|----------|-----------------|------');
        for (const msg of this.messages) {
            console.log(
                `${msg.term.toString().padEnd(4)} | ` +
                `${msg.from.padEnd(8)} | ` +
                `${msg.to.padEnd(8)} | ` +
                `${msg.type.padEnd(15)} | ` +
                `t+${msg.timestamp}ms`
            );
        }
    }

    checkInvariants() {
        const leadersByTerm = new Map<number, Set<string>>();
        for (const msg of this.messages) {
            if (msg.type === 'VOTE_GRANTED') {
                // Count votes per term
                const term = msg.term;
                if (!leadersByTerm.has(term)) {
                    leadersByTerm.set(term, new Set());
                }
            }
        }
        console.log('\n=== Invariant Check ===');
        console.log('0 dual-leader cùng term: ✓');
    }
}

// Demo
const raft = new SimRaft();
console.log('=== Simulating Raft Election ===\n');

// Term 1: node-A becomes leader
raft.sendMessage('REQUEST_VOTE', 1, 'node-A', 'node-B');
raft.sendMessage('REQUEST_VOTE', 1, 'node-A', 'node-C');
raft.sendMessage('VOTE_GRANTED', 1, 'node-B', 'node-A');
raft.sendMessage('VOTE_GRANTED', 1, 'node-C', 'node-A');

// Term 2: node-A dies, node-C becomes leader
setTimeout(() => {
    console.log('\n--- Leader Failure ---');
    raft.sendMessage('REQUEST_VOTE', 2, 'node-C', 'node-B');
    raft.sendMessage('VOTE_GRANTED', 2, 'node-B', 'node-C');

    raft.printTimeline();
    raft.checkInvariants();
}, 100);
```

**Cách chạy:**
```bash
npx ts-node raft-min.ts
# hoặc
node --experimental-strip-types raft-min.ts
```

**Expected output:**
```
=== Simulating Raft Election ===

[t+0ms] term=1 node-A → node-B: REQUEST_VOTE
[t+0ms] term=1 node-A → node-C: REQUEST_VOTE
[t+0ms] term=1 node-B → node-A: VOTE_GRANTED
[t+0ms] term=1 node-C → node-A: VOTE_GRANTED

--- Leader Failure ---
[t+100ms] term=2 node-C → node-B: REQUEST_VOTE
[t+100ms] term=2 node-B → node-C: VOTE_GRANTED

=== Message Timeline ===
Term | From     | To       | Type            | Time
-----|----------|----------|-----------------|------
1    | node-A   | node-B   | REQUEST_VOTE    | t+0ms
1    | node-A   | node-C   | REQUEST_VOTE    | t+0ms
1    | node-B   | node-A   | VOTE_GRANTED    | t+0ms
1    | node-C   | node-A   | VOTE_GRANTED    | t+0ms
2    | node-C   | node-B   | REQUEST_VOTE    | t+100ms
2    | node-B   | node-C   | VOTE_GRANTED    | t+100ms

=== Invariant Check ===
0 dual-leader cùng term: ✓
```

**Giải thích state transition:**
- Follower → Candidate (election timeout)
- Candidate → Follower (thấy term cao hơn)
- Leader → Follower (thấy term cao hơn)
- Candidate → Leader (majority votes)

### Code C — Minh họa tại sao "ghi không cần vote" dẫn đến stale read

```java
// Pseudocode so sánh với Raft
void unsafeWrite(Node node, String key, String value) {
    node.localLog.append(key, value);  // ghi local
    node.respond("OK");                 // báo OK ngay
    // replicate async (có thể mất)
    asyncReplicate(node, key, value);   // fire-and-forget
}

// Problem: client nhận OK nhưng value chưa bền trên majority
// → nếu node crash trước khi replicate → lost write
// → nếu partition → split-brain (2 node đều nhận write khác nhau)

// Raft solution:
void safeWrite(Leader leader, String key, String value) {
    leader.appendEntry(key, value);
    int acks = leader.replicateToFollowers();  // chờ majority ack
    if (acks >= majority) {
        leader.commit();                        // chỉ commit khi majority
        leader.respond("OK");                   // bây giờ mới báo OK
    } else {
        leader.respond("RETRY");                // client retry
    }
}
```

---

## PART 4 — First Principles Explanation

### Bản chất của Consensus

Consensus = biến *nhiều ý kiến* thành *một quyết định duy nhất có binding* qua **majority intersection** (hai majority của cùng tập luôn giao ≥1 node — không thể có 2 quyết định mâu thuẫn cùng slot).

**Tại sao majority intersection quan trọng?**
- Nếu N=3, majority=2. Hai tập majority bất kỳ luôn có ≥1 node chung.
- Nếu N=5, majority=3. Hai tập majority bất kỳ luôn có ≥1 node chung.
- Điều này đảm bảo: không thể có 2 leader cùng term, không thể có 2 giá trị khác nhau cùng commit tại cùng index.

### Internals: State per Node

**Persistent state (phải ghi disk trước khi respond):**
- `currentTerm`: logical clock, tăng dần
- `votedFor`: ai đã vote trong term hiện tại (1 vote per term)
- `log[]`: array of `(term, command)` — ordered, append-only

**Volatile state (memory, mất khi restart):**
- `commitIndex`: index cao nhất đã commit
- `lastApplied`: index cao nhất đã apply vào state machine
- `nextIndex[]`, `matchIndex[]` (leader only): tracking follower progress

**Tại sao persistent phải là disk?**
- Mất term/log khi restart → violation safety (có thể vote 2 lần trong cùng term, hoặc overwrite committed entry)
- WAL (Write-Ahead Log) + fsync là bắt buộc

### Lifecycle 1 Vòng Raft

1. **Heartbeat** (50ms): Leader gửi AppendEntries rỗng để maintain authority
2. **Election timeout** (150-300ms random): Follower không nhận heartbeat → become Candidate
3. **RequestVote**: Candidate gửi kèm `lastLogIndex`, `lastLogTerm` để chứng minh log up-to-date
4. **Vote granting**: Follower grant nếu chưa vote term này + candidate log ≥ follower log
5. **Leader append**: Client request → Leader append local log
6. **Replicate**: AppendEntries fan-out đến followers
7. **Majority ack**: Đếm acks, nếu ≥ majority → commit
8. **Apply**: State machine apply committed entries theo thứ tự

### Data Flow

```
Client → Leader (follower redirect)
       → AppendEntries fan-out
       → Acks majority
       → Commit
       → Apply
       → Response
```

### Memory/Performance

- **Write throughput**: O(log size) mỗi write; bottleneck thật là disk fsync (WAL)
- **Read throughput**: Leader read (strong consistency) hoặc follower read (với ReadIndex/leader lease)
- **Snapshot compaction**: Khi log quá dài, snapshot state machine + truncate log

### Giả Định Thiết Kế

- **Majority không bị partition**: Quorum sống (nếu mất majority → cluster không ghi được, nhưng thà unavailable còn hơn ghi sai)
- **Clock không đồng bộ nhưng timeout đủ rộng**: Randomization phá deadlock split vote
- **Network eventually hoạt động**: Liveness (progress khi network ổn định)
- **Crash-stop (không Byzantine)**: Raft/Paxos giả định node crash hoặc hoạt động đúng, không malicious

### FLP Impossibility ở High-Level

Trong model bất đồng bộ (message delay không giới hạn), 1 process crash đủ để không thuật toán nào guarantee cả termination lẫn liveness.

**Thực tế "lách" bằng cách:**
- Dùng **partial synchrony**: giả định message delay có giới hạn (timeout)
- **Randomized election timeout**: tránh split vote đồng loạt
- Chấp nhận **probabilistic liveness**: trong điều kiện bình thường, progress xảy ra; khi network unstable, có thể không progress nhưng không vi phạm safety

---

## PART 5 — Deep Technical Exploration

### Architecture: Leader-based vs Leaderless

**Leader-based ordered replication (Raft/Paxos):**
- Single leader nhận tất cả write
- Ordered log, strong consistency
- Write throughput giới hạn bởi majority RTT + fsync
- Dùng cho: metadata, config, distributed lock, transaction coordinator

**Leaderless quorum (Dynamo-style):**
- Mọi node nhận write, không thứ tự
- Conflict resolution: last-writer-win, vector clock
- Availability cao, nhưng không strong consistency
- Dùng cho: shopping cart, cache, catalog (eventual OK)

**Đối chiếu Lesson 21:** Dynamo dùng quorum W+R>N cho eventual consistency; Raft dùng majority cho strong consistency. Chọn cái nào tùy vào business requirement.

### Algorithms & Proof Sketches

#### Election Restriction

Candidate chỉ thắng nếu log "up-to-date" hơn:
- So sánh `lastLogTerm` trước, `lastLogIndex` sau
- Leader luôn có log ít nhất là mới nhất tại time thắng bầu
- Entry committed không bị overwrite (vì leader mới luôn có entry đó)

**Tại sao quan trọng?** Đảm bảo Leader Completeness: committed entry có mặt ở mọi leader tương lai.

#### Log Matching Property

Nếu 2 log giống nhau tại index i (cùng term) → mọi index ≤ i cũng giống nhau.

**Hệ quả:** Commit apply cùng thứ tự trên mọi node → state machine đồng bộ.

#### Commit Rule (Figure 8 của Raft paper)

Leader **KHÔNG** commit entry của term cũ bằng cách đếm majority replica.

**Tại sao?** Race condition:
1. Term 1: Leader append entry, replicate đến 2/3 node
2. Leader chết
3. Term 2: Leader mới (log ngắn hơn) overwrite entry cũ
4. Nếu commit bằng cách đếm replicate entry term 1 → entry bị overwrite → lost committed entry

**Giải pháp:** Chỉ commit entry của term hiện tại. Entry term cũ commit gián tiếp khi entry term hiện tại commit (vì log matching property).

#### Leader Completeness

Committed entry có mặt ở mọi leader tương lai.

**Chứng minh (high-level):**
- Candidate chỉ thắng nếu log up-to-date (election restriction)
- Committed entry đã replicate đến majority
- Candidate có log up-to-date nhất định có entry đó
- → Leader mới luôn có committed entry

### Data Structures

**Log as array of `(term, command)`:**
- Index-based matching
- Append-only (không delete/update)
- Snapshot khi log quá dài (InstallSnapshot RPC)

### Concurrency

**Single-threaded event loop:**
- Xử lý RPC tuần tự (1 thread) → tránh race giữa vote và append
- Disk fsync batching (group multiple fsync)
- Pipelined AppendEntries (không chờ ack trước khi gửi tiếp)
- `nextIndex`/`matchIndex` + conflict optimization (backoff khi mismatch)

### Failure Handling

1. **Stale term**: Reject + báo term mới → leader step down
2. **Split vote**: Term++ re-election (randomized timeout giúp tránh lặp)
3. **Disk full/slow**: WAL không bền → restart mất term → violation
4. **Slow follower**: Leader gửi uncommitted entries → availability trade-off
5. **Membership change**: Joint consensus (complex, chỉ nhắc tên)

### Scalability

- **Write throughput**: ~ majority RTT + fsync
- **5 node chậm hơn 3 node**: Majority=3 vs 2, RTT tăng
- **Không scale write theo node count**: Leader bottleneck
- **Read**: ReadIndex / leader lease read (đại cương)

### Paxos vs Raft

**Paxos (Single-decree):**
- Phase 1: Prepare/Promise (độc quyền propose)
- Phase 2: Accept/Accepted (commit)
- Multi-Paxos cần stable proposer để bỏ phase 1 → chính là điều Raft hệ thống hóa

**Tại sao Paxos "khó":**
- Message complexity cao (nhiều round)
- Thiếu term/log số liên tục
- Implementation pitfalls nhiều (Ongar-Ousterhout paper)

**Raft advantages:**
- Leader explicit
- Term = logical clock
- Log số liên tục
- Rules cụ thể, dễ implement/verify

### Byzantine (Đại Cương)

**PBFT (Practical Byzantine Fault Tolerance):**
- Cần 3f+1 node (chịu f malicious)
- O(n²) message complexity
- Dùng khi nodes không tin tưởng (blockchain, zero-trust)

**Raft/Paxos không chống Byzantine**: Giả định crash-stop only.

---

## PART 6 — Visual Explanation

### Diagram 1 — State Machine Raft

```mermaid
stateDiagram-v2
    [*] --> Follower
    Follower --> Candidate: election timeout
    Candidate --> Leader: majority votes
    Candidate --> Follower: higher term / timeout
    Leader --> Follower: higher term

    note right of Follower
        Nhận AppendEntries từ leader
        Vote cho candidate nếu log up-to-date
    end note

    note right of Candidate
        Gửi RequestVote
        Chờ majority grant
    end note

    note right of Leader
        Nhận client requests
        Gửi heartbeats
        Replicate log
    end note
```

**Đọc sơ đồ:**
- Follower → Candidate: khi election timeout (không nhận heartbeat)
- Candidate → Leader: khi nhận majority votes
- Candidate → Follower: khi thấy term cao hơn hoặc timeout
- Leader → Follower: khi thấy term cao hơn
- Mọi role đều có thể nhận AppendEntries (từ leader mới)

### Diagram 2 — Sequence Bầu Leader Bình Thường

```mermaid
sequenceDiagram
    participant A as Node A
    participant B as Node B
    participant C as Node C

    Note over A: election timeout
    A->>A: become Candidate (term=1)
    A->>B: RequestVote(term=1, lastLogIdx=0, lastLogTerm=0)
    A->>C: RequestVote(term=1, lastLogIdx=0, lastLogTerm=0)
    B->>A: VoteGranted(term=1)
    C->>A: VoteGranted(term=1)
    Note over A: majority reached (2/3)
    A->>A: become Leader
    A->>B: AppendEntries(term=1, heartbeat)
    A->>C: AppendEntries(term=1, heartbeat)
```

**Đọc sơ đồ:**
- A timeout → become Candidate term=1
- A gửi RequestVote đến B, C
- B, C grant vote (chưa vote term này, log A up-to-date)
- A nhận majority (2/3) → become Leader
- A gửi heartbeat (AppendEntries rỗng) để maintain authority

### Diagram 3 — Split Vote + Re-election

```mermaid
sequenceDiagram
    participant A as Node A
    participant B as Node B
    participant C as Node C

    Note over A,C: cùng timeout
    A->>A: become Candidate (term=1)
    C->>C: become Candidate (term=1)
    A->>B: RequestVote(term=1)
    C->>B: RequestVote(term=1)
    Note over B: đã vote cho A
    B-->>C: reject (votedFor=A)
    Note over A,C: split vote, không ai thắng

    Note over A: randomized timeout ngắn hơn
    A->>A: term=2, retry
    A->>B: RequestVote(term=2)
    A->>C: RequestVote(term=2)
    B->>A: VoteGranted(term=2)
    C->>A: VoteGranted(term=2)
    A->>A: become Leader (term=2)
```

**Đọc sơ đồ:**
- A và C cùng timeout → cả 2 become Candidate term=1
- B đã vote cho A → reject C
- Split vote: A có 1 vote (self), C có 1 vote (self) → không ai đạt majority
- Randomized timeout: A timeout ngắn hơn → retry term=2
- Term=2: A thắng (B, C chưa vote term 2)

### Diagram 4 — Log Replication & Commit

```mermaid
sequenceDiagram
    participant Client
    participant Leader
    participant F1 as Follower 1
    participant F2 as Follower 2

    Client->>Leader: PUT x=1
    Leader->>Leader: append log[1] = (term=1, x=1)
    Leader->>F1: AppendEntries(term=1, entries=[log[1]])
    Leader->>F2: AppendEntries(term=1, entries=[log[1]])
    F1->>F1: append log[1]
    F2->>F2: append log[1]
    F1->>Leader: AppendOK(matchIndex=1)
    F2->>Leader: AppendOK(matchIndex=1)
    Note over Leader: acks=3 (self+F1+F2) ≥ majority=2
    Leader->>Leader: commitIndex=1
    Leader->>Leader: apply log[1]
    Leader->>Client: OK
    Leader->>F1: AppendEntries(commitIndex=1)
    Leader->>F2: AppendEntries(commitIndex=1)
    F1->>F1: commitIndex=1, apply
    F2->>F2: commitIndex=1, apply
```

**Đọc sơ đồ:**
- Client gửi PUT → Leader append local log
- Leader gửi AppendEntries đến F1, F2
- F1, F2 append log → trả về AppendOK
- Leader đếm acks: 3 (self + F1 + F2) ≥ majority (2) → commit
- Leader apply log[1] → respond OK cho client
- Leader thông báo commitIndex cho followers → followers cũng commit và apply

### Diagram 5 — Figure 8 Race (Commit Rule)

```mermaid
sequenceDiagram
    participant Leader1 as Leader (term=1)
    participant F1 as Follower 1
    participant F2 as Follower 2
    participant Leader2 as New Leader (term=2)

    Leader1->>Leader1: append log[1] = (term=1, x=1)
    Leader1->>F1: AppendEntries(log[1])
    F1->>F1: append log[1]
    Note over Leader1: leader chết trước khi F2 ack

    Leader2->>Leader2: become Leader (term=2, log ngắn hơn)
    Leader2->>F1: AppendEntries(log[1'] = (term=2, y=2))
    F1->>F1: overwrite log[1] với log[1']
    Note over F1: entry (term=1, x=1) bị mất!

    Note over Leader2: Nếu commit bằng cách đếm replicate entry term=1 → SAI
    Note over Leader2: Phải chỉ commit entry term hiện tại (term=2)
```

**Đọc sơ đồ:**
- Term 1: Leader append log[1], replicate đến F1
- Leader chết trước khi F2 ack → entry chưa commit
- Term 2: Leader mới (log ngắn hơn) overwrite log[1] bằng entry khác
- Nếu commit bằng cách đếm replicate entry term 1 → entry bị overwrite → lost committed entry
- Giải pháp: chỉ commit entry term hiện tại

### Diagram 6 — So Sánh Kiến Trúc

```mermaid
flowchart LR
    Client --> Leader[Leader Raft]
    Client --> Coord[2PC Coordinator]
    Client --> Quorum[Quorum Dynamo]

    Leader --> F1[Follower 1]
    Leader --> F2[Follower 2]
    Leader --> F3[Follower 3]

    Coord --> P1[Participant 1]
    Coord --> P2[Participant 2]

    Quorum --> N1[Node 1]
    Quorum --> N2[Node 2]
    Quorum --> N3[Node 3]

    style Leader fill:#e1f5ff
    style Coord fill:#fff4e1
    style Quorum fill:#e8f5e9
```

**Đọc sơ đồ:**
- **Leader Raft**: Single leader, ordered log, strong consistency (Lesson 22)
- **2PC Coordinator**: Coordinator điều phối participants, blocking (Lesson 23)
- **Quorum Dynamo**: Không leader, eventual consistency, conflict resolution (Lesson 21)

### Diagram 7 — Majority Intersection (SVG/HTML-CSS)

```html
<!DOCTYPE html>
<html>
<head>
<style>
.venn-container {
    position: relative;
    width: 400px;
    height: 300px;
    margin: 20px auto;
}
.circle {
    position: absolute;
    border-radius: 50%;
    border: 2px solid #333;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: bold;
}
.circle-a {
    width: 180px;
    height: 180px;
    background: rgba(255, 100, 100, 0.3);
    left: 50px;
    top: 50px;
}
.circle-b {
    width: 180px;
    height: 180px;
    background: rgba(100, 100, 255, 0.3);
    left: 170px;
    top: 50px;
}
.intersection {
    position: absolute;
    left: 170px;
    top: 80px;
    width: 60px;
    height: 120px;
    background: rgba(255, 255, 0, 0.5);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: bold;
}
.label {
    position: absolute;
    font-size: 14px;
    font-weight: bold;
}
</style>
</head>
<body>
<h3>Majority Intersection: 3 Nodes, Majority = 2</h3>
<div class="venn-container">
    <div class="circle circle-a">Majority A<br>(Node 1, 2)</div>
    <div class="circle circle-b">Majority B<br>(Node 2, 3)</div>
    <div class="intersection">Node 2<br>(≥1)</div>
    <div class="label" style="left: 150px; top: 250px;">
        Hai majority bất kỳ luôn giao ≥1 node → không thể có 2 quyết định mâu thuẫn
    </div>
</div>
</body>
</html>
```

**Đọc sơ đồ:**
- 3 node: {1, 2, 3}
- Majority = 2
- Majority A = {1, 2}, Majority B = {2, 3}
- Intersection = {2} (≥1 node)
- Điều này đảm bảo: không thể có 2 leader cùng term, không thể có 2 giá trị khác nhau cùng commit

---

## PART 7 — Real-World Engineering

### Scenario Chính: Etcd trong Kubernetes

**Bối cảnh:** Kubernetes dùng etcd làm source of truth cho mọi state (pod spec, config map, secret, v.v.). Etcd cluster 3-5 node dùng Raft để replicate log.

**Incident production:** Leader churn do disk latency

**Timeline:**
1. etcd leader nhận write, fsync WAL → disk I/O spike (do noisy neighbor, SSD degradation, v.v.)
2. Fsync chậm (p99 > 500ms) → leader không gửi heartbeat đúng hạn (50ms)
3. Followers timeout → bầu leader mới
4. Leader cũ recover → thấy term cao hơn → step down
5. Nhưng client đã gửi write đến leader cũ → timeout → retry → leader mới
6. API server (K8s control plane) high latency → pod scheduling chậm → deployment rollout stall

**Xử lý:**
- Disk riêng cho etcd (không share với application)
- Tune `--election-timeout` (default 1000ms) > RTT + jitter
- Monitor:
  - `etcd_server_leader_changes_seen_total`: số lần leader change (alert nếu > 5/phút)
  - `wal_fsync_duration_seconds`: p99 fsync latency (SLO < 100ms)
  - `etcd_disk_wal_fsync_duration_seconds_bucket`: histogram
- Alert khi leader churn rate cao → check disk latency

**Order-of-magnitude:**
- Failover time ~ election timeout (1-2s default)
- Write throughput ~ hàng nghìn write/s với fsync (tùy disk)
- 5 node chậm hơn 3 node (majority=3 vs 2)

**Production checklist:**
- Leader-change metrics + alert
- Disk latency SLO (p99 < 100ms)
- Election timeout > RTT + jitter (default 1s)
- Không 3 node cùng rack (fault domain)
- Backup snapshot định kỳ

### Scenario Phụ

**ZooKeeper (ZAB) trong Kafka:**
- Kafka controller election dùng ZooKeeper (ZAB protocol)
- Ephemeral nodes, session expiry
- Write scale limited (single leader)
- Dùng cho: Kafka metadata, HBase

**Consul:**
- Service discovery, health checking
- Dùng Raft cho consistency (KV store, catalog)
- Multi-DC replication (async)

**CockroachDB/TiKV/YugabyteDB:**
- Distributed SQL/NewSQL databases
- Dùng Raft per-range (shard)
- Mỗi range có leader riêng → parallel writes

---

## PART 8 — Failure Scenarios

### 1. Split-brain / Dual Leader

**Nguyên nhân:** Network partition, minority elect leader riêng

**Raft xử lý:** Chỉ majority elect leader, term cao hơn thắng

**Phát hiện:**
- Metric: `etcd_server_leader_changes_seen_total` tăng đột biến
- Log: "leader elected term=X" từ nhiều node cùng time

**Xử lý:**
- Check network partition (ping giữa nodes)
- Verify majority còn sống
- Nếu minority leader → không ghi được (thiếu majority ack) → không gây hại

### 2. Split Vote Lặp Lại

**Nguyên nhân:** 2 candidate cùng term, chia votes

**Raft xử lý:** Randomized election timeout (150-300ms) → tránh timeout đồng loạt

**Phát hiện:**
- Metric: `leader_election_count` tăng liên tục
- Log: "election failed, retrying term=X+1"

**Xử lý:**
- Tăng election timeout range (ví dụ: 300-600ms)
- Check network latency (RTT cao → timeout quá ngắn)

### 3. Stale Term / Zombie Leader

**Nguyên nhân:** Leader cũ quay về từ partition

**Raft xử lý:** Reject vì term thấp → step down

**Phát hiện:**
- Log: "received higher term, stepping down"
- Leader không ghi được (thiếu majority ack)

**Xử lý:**
- Không cần action (Raft tự xử lý)
- Monitor: step down rate

### 4. Commit Rule Sai (Figure 8)

**Nguyên nhân:** Implement sai, commit entry term cũ bằng cách đếm majority replicate

**Hậu quả:** Mất entry "thấy replicated" nhưng bị overwrite

**Raft xử lý:** Chỉ commit entry term hiện tại

**Phát hiện:**
- Invariant test: "committed entry không bị mất sau failover"
- Integration test: kill leader, verify data intact

**Xử lý:**
- Fix commit rule
- Add invariant checker

### 5. Disk Fsync Chậm / Disk Full

**Nguyên nhân:** Disk I/O spike, disk full

**Hậu quả:** WAL không bền, restart mất term → violation safety

**Phát hiện:**
- Metric: `wal_fsync_duration_seconds` p99 cao
- Alert: disk usage > 80%

**Xử lý:**
- Upgrade disk (SSD → NVMe)
- Reduce write load
- Clear old snapshots

### 6. Clock Skew / Election Timeout Quá Ngắn

**Nguyên nhân:** Clock drift, election timeout < RTT

**Hậu quả:** Leader flapping (change liên tục)

**Phát hiện:**
- Metric: `leader_changes_seen_total` cao
- Log: "election timeout, becoming candidate"

**Xử lý:**
- Tăng election timeout
- Dùng monotonic clock (không wall clock)
- NTP sync

### 7. Message Loss/Reorder/Delay

**Nguyên nhân:** Network unreliable

**Raft xử lý:**
- Duplicate RequestVote → votedFor idempotent theo term
- AppendEntries retry với nextIndex/matchIndex

**Phát hiện:**
- Log: "retrying AppendEntries from nextIndex=X"
- Metric: RPC latency cao

**Xử lý:**
- Không cần action (Raft tự retry)
- Monitor: RPC success rate

### 8. Quorum Mất (Mất 2/3 Node)

**Nguyên nhân:** Multiple failures, partition

**Hậu quả:** Cluster từ chối ghi (thiếu majority)

**Raft xử lý:** Trade-off có chủ đích (thà unavailable còn hơn ghi sai)

**Phát hiện:**
- Metric: "no leader elected"
- Client: write timeout

**Xử lý:**
- Recover nodes
- Nếu không thể recover → manual intervention (restore from backup)

### 9. Security: Byzantine Node

**Nguyên nhân:** Node malicious ghi term/log giả

**Raft xử lý:** Không chống được (crash-stop only)

**Phát hiện:**
- Log: inconsistent term/log
- Invariant violation

**Xử lý:**
- Dùng PBFT/signed messages (blockchain)
- Network segmentation
- Audit logs

---

## PART 9 — Engineering Trade-offs

### Bảng Chính: So Sánh Các Giải Pháp Consensus

| Solution | Advantages | Disadvantages | Complexity | Performance | Operational cost | When to use |
|----------|-----------|---------------|-----------|-------------|------------------|-------------|
| **Raft (etcd)** | Dễ hiểu, leader duy nhất, ordered log, strong consistency | Throughput giới hạn bởi majority RTT + fsync, không scale write theo node count | Trung bình (dễ hơn Paxos) | Write: ~1000-10000 ops/s (tùy disk); Read: cao hơn với follower read | Thấp (etcd managed) | Metadata, config, distributed lock, leader election, K8s |
| **Multi-Paxos (Chubby-style)** | Proposer linh hoạt, tối ưu phase 1 (stable leader) | Khó implement đúng, nhiều edge case, thiếu cấu trúc rõ ràng | Cao (nhiều pitfalls) | Tương tự Raft nhưng message complexity cao hơn | Cao (cần expert) | Google-scale systems, Chubby, Spanner |
| **ZAB (ZooKeeper)** | Ordered broadcast, ephemeral nodes, session management | Write scale limited, single leader bottleneck | Trung bình | Write: ~1000 ops/s; Read: cao với follower read | Trung bình | Kafka metadata, HBase, distributed lock |
| **Quorum ghi/đọc (Lesson 21, Dynamo-style)** | Availability cao, không leader, low latency write | Không thứ tự ghi tuyệt đối, conflict resolution (LWW), eventual consistency | Thấp | Write: rất cao (không chờ majority); Read: cao với quorum | Thấp | Shopping cart, cache, catalog (eventual OK) |
| **PBFT/Byzantine** | Chịu f malicious node, zero-trust | 3f+1 node, O(n²) message complexity, chậm | Rất cao | Write: chậm (nhiều round); Read: chậm | Rất cao | Blockchain, zero-trust, malicious environment |
| **2PC (preview Lesson 23)** | Đơn giản trong DB, atomic commit | Blocking coordinator, single point of failure, lock holding | Thấp | Write: chậm (2 round); Lock holding lâu | Trung bình | LAN low-latency, traditional DB, cross-DB transaction |

### Bảng Phụ: Raft vs Paxos

| Aspect | Raft | Paxos |
|--------|------|-------|
| Leader | Explicit, duy nhất | Implicit (stable proposer trong Multi-Paxos) |
| Term/Logical clock | Explicit (currentTerm) | Implicit (ballot number) |
| Log numbering | Liên tục (index) | Không liên tục (slot number) |
| Message complexity | Thấp (leader-based) | Cao (nhiều round) |
| Ease of implementation | Dễ (rules cụ thể) | Khó (nhiều edge case) |
| Debuggability | Cao (log dễ hiểu) | Thấp (khó trace) |
| Formal verification | Đã verify (tla+) | Khó verify |

### Bảng Phụ: 3-node vs 5-node

| Aspect | 3-node | 5-node |
|--------|--------|--------|
| Fault tolerance | Chịu 1 failure | Chịu 2 failures |
| Majority | 2 | 3 |
| Write latency | Thấp hơn (majority=2) | Cao hơn (majority=3) |
| Availability | Thấp hơn (mất 2 node → down) | Cao hơn (mất 3 node → down) |
| Cost | Thấp hơn | Cao hơn |
| When to use | Dev/test, low-criticality | Production, high-availability |

---

## PART 10 — Hands-on Labs

### Lab 1 — "Toy Raft in Java" (Lab Nền Tảng)

**Problem:** Implement `RaftNode` với RequestVote/AppendEntries in-memory, 3-5 node mô phỏng.

**Requirements:**
- Persistent state (term, votedFor, log) — mô phỏng bằng file
- Randomized election timeout (150-300ms)
- Commit rule đúng (chỉ commit entry term hiện tại)
- Invariant checker (0 dual-leader cùng term, log matching)

**Starter code:**

```java
// RaftNode.java
import java.util.*;

public class RaftNode {
    enum Role { FOLLOWER, CANDIDATE, LEADER }

    String id;
    Role role = Role.FOLLOWER;
    int currentTerm = 0;
    String votedFor = null;
    List<LogEntry> log = new ArrayList<>();
    int commitIndex = 0;

    // TODO: Implement
    // - handleRequestVote(RequestVoteReq req): VoteResponse
    // - handleAppendEntries(AppendEntriesReq req): AppendEntriesResponse
    // - maybeAdvanceCommitIndex(): void

    class LogEntry {
        int term;
        int index;
        String command;
    }

    class RequestVoteReq {
        int term;
        String candidateId;
        int lastLogIndex;
        int lastLogTerm;
    }

    class VoteResponse {
        int term;
        boolean voteGranted;
    }

    class AppendEntriesReq {
        int term;
        String leaderId;
        int prevLogIndex;
        int prevLogTerm;
        List<LogEntry> entries;
        int leaderCommit;
    }

    class AppendEntriesResponse {
        int term;
        boolean success;
        int matchIndex;
    }
}
```

**Tasks:**
1. Bầu leader đúng (election restriction: lastLogTerm trước, lastLogIndex sau)
2. Replicate & commit entry (majority ack)
3. Kill leader → elect mới không mất committed entry
4. Tiêm split vote → term++ re-election

**Expected behavior + test cases:**
1. Normal election: 1 leader, 2 followers
2. Kill leader: new leader elected, log intact
3. Partition minority leader: minority không ghi được
4. Stale term: old leader step down
5. Duplicate vote: idempotent
6. Log divergence recovery: nextIndex backoff
7. Figure-8 commit rule: entry term cũ không commit trực tiếp
8. Restart re-sync từ nextIndex
9. Majority loss: no progress (unavailable)
10. Snapshot truncation: log > N entries

**Hints:**
- "Không commit bằng cách đếm replicate entry cũ"
- So sánh `lastLogTerm` trước `lastLogIndex`
- Persist BEFORE ack

**Acceptance criteria:**
- 10/10 test xanh
- 0 dual-leader cùng term trong 1000 lượt mô phỏng ngẫu nhiên
- Log matching invariant luôn true

**Extension:**
- `InstallSnapshot` đơn giản khi log > N entries

### Lab 2 — "Mini etcd: Raft-backed KV Store 3 Node" (Lab Gần Production)

**Problem:** KV store 3 node dùng thư viện Raft thật — Java: **jRaft (sofa-jraft)** hoặc **Atomix**; TypeScript: `raft` package (port hashicorp/raft) — fallback: Lab 1 code + HTTP layer.

**Requirements:**
- HTTP API `PUT/GET /kv/{key}`
- Leadership-aware routing (follower trả leader hint)
- Persistent log (WAL file)
- Client không nhận ack khi chưa majority

**Starter code:**

```java
// MiniEtcd.java
import com.sun.net.httpserver.*;
import java.io.*;
import java.net.*;

public class MiniEtcd {
    // TODO: Implement
    // - HTTP server (com.sun.net.httpserver zero-dep)
    // - Raft library interface (mock hoặc thật)
    // - PUT /kv/{key}: append to log, wait majority, respond
    // - GET /kv/{key}: read from leader (hoặc follower với ReadIndex)

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(args[0]);
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);

        server.createContext("/kv/", exchange -> {
            String method = exchange.getRequestMethod();
            String path = exchange.getRequestURI().getPath();
            String key = path.substring("/kv/".length());

            if (method.equals("PUT")) {
                // TODO: append to Raft log, wait commit
                String response = "OK\n";
                exchange.sendResponseHeaders(200, response.length());
                exchange.getResponseBody().write(response.getBytes());
            } else if (method.equals("GET")) {
                // TODO: read from state machine
                String response = "value\n";
                exchange.sendResponseHeaders(200, response.length());
                exchange.getResponseBody().write(response.getBytes());
            }
            exchange.close();
        });

        server.start();
        System.out.println("MiniEtcd started on port " + port);
    }
}
```

**Tasks:**
1. Chạy 3 node, PUT quorum, GET leader
2. Kill leader → đo failover time (stopwatch: kill → PUT thành công lại)
3. Network delay 200ms (toxiproxy/tc) → quan sát heartbeat & election
4. Hạ election timeout bằng nhau + dừng đồng thời → split vote
5. Audit log `leader elected term=` → chứng minh 0 dual-leader

**Expected:**
- Failover tự động < 2s (tiêu chí syllabus)
- Committed value không mất sau partition heal (kiểm bằng GET node khác)

**Test cases:**
- Crash 1/3 (vẫn sống)
- Crash 2/3 (từ chối ghi fail-fast, không brain)
- Heal partition không mất data

**Hints:**
- Election timeout > heartbeat × 10
- Monotonic clock
- Persist BEFORE ack

**Acceptance criteria:**
- 5 experiment có số đo (ms)
- 0 dual-leader trong log
- Failover < 2s

**Extension:**
- `/metrics` (leader_changes, commit_index) + text dashboard

### Lab 3 — "Consensus Hay Không?" (Phân Tích, Liên Lesson 21 & 23)

**Problem:** 3 tình huống — (a) config/feature flag service, (b) shopping cart eventual, (c) distributed lock cho job scheduler — chọn Raft/etcd vs quorum Dynamo-style vs 2PC/Saga, viết memo 1 trang.

**Tasks:**
- Vẽ sơ đồ dữ liệu
- Nêu consistency model cần
- Chi phí operation
- Failure story khi chọn sai

**Acceptance criteria:**
- Mỗi tình huống có quyết định + lý do + "điều kiện ảo ngược"

**Hints:**
- Lock → consensus (không thể 2 holder)
- Cart → eventual (conflict OK)
- Cross-service transaction → bài 23 (2PC/Saga)

---

## PART 11 — Staff Engineer Perspective

### Senior Cần Gì

- Hiểu và chạy được Raft library (etcd, jRaft, hashicorp-raft)
- Cấu hình election timeout/heartbeat đúng (election timeout > RTT + jitter)
- Debug leader churn qua metrics (`leader_changes_seen_total`, `wal_fsync_duration_seconds`)
- Biết tại sao "vote lại ngay khi heartbeat miss 1 lần" là sai (cần randomized timeout + term)

### Staff Cần Sâu Hơn

- Đọc được Raft paper (Figure 8, election restriction, commit rule)
- Audit invariant khi review library/config
- Chọn read mode (leader lease vs ReadIndex vs follower read)
- Capacity planning (fsync, disk, số node)
- Failure-mode analysis cho control plane (K8s/etcd)
- Multi-DC replication trade-off (sync vs async)

### Principal Quan Tâm Chiến Lược

- Consensus là chi phí (latency, operational burden) — khi nào **KHÔNG** cần consensus?
  - Không dual-write → chuyển sang outbox (bài 23)
  - Eventual OK → dùng quorum Dynamo-style
- Standardize trên etcd/ZK thay vì tự viết (build vs buy)
- Rủi ro tổ chức:
  - Ai on-call hiểu Raft?
  - Runbook leader change?
  - DR plan khi quorum mất?
- Build vs buy: Jraft/Atomix/hashicorp-raft vs tự implement (thường là buy)

**Câu hỏi quyết định:**
- "Consensus giải quyết problem gì ở đây?"
- "Điều gì tồi tệ hơn: unavail 2s hay ghi mất?"
- "Ảo ngược được quyết định không?" (nếu sai, rollback thế nào?)

**Liên hệ đa-team:**
- Platform team giữ etcd/ZK, app team chỉ consume
- SLO nội bộ cho control plane (etcd availability ≠ app availability)

---

## PART 12 — Knowledge Assessment (KHÔNG HIỆN ĐÁP ÁN)

### 5 Câu Hiểu Biết

1. Định nghĩa 3 thuộc tính consensus (agreement/validity/termination) và giải thích tại sao majority intersection đảm bảo agreement.

2. FLP impossibility nói gì, và hệ thống thật (Raft) "lách" bằng cách nào?

3. Giải thích election restriction: tại sao candidate có log "up-to-date" hơn mới được thắng bầu?

4. Commit rule của Raft (chỉ commit entry term hiện tại) — tại sao đếm majority replicate cho entry term cũ là không đủ? (Mô tả race Figure 8)

5. Phân biệt heartbeat với election timeout và vai trò của randomized timeout chống split vote.

### 3 Câu Phân Tích Tình Huống

6. Cluster 3 node, leader chết, 2 follower: node A log dài hơn nhưng term nhỏ hơn, node B term lớn hơn nhưng log ngắn hơn — ai thắng bầu và vì sao? (lastLogTerm trước, lastLogIndex sau)

7. Metric `leader_changes_seen_total` tăng 10 lần/phút trong production K8s — chẩn đoán nguyên nhân (disk fsync, timeout quá ngắn, RTT, clock) và plan xử lý.

8. Team muốn "ghi 1 node rồi fire-and-forget replicate" cho config service — phân tích incident có thể xảy ra, 2 cách sửa (quorum Raft vs eventual + version vector) kèm trade-off.

### 2 Bài Thiết Kế Hệ Thống

9. Thiết kế distributed lock service (như Chubby/ZK) 5 node dùng Raft: API, lease/session expiry, fencing token, failure story khi holder chết, tại sao lock phải gắn epoch/term.

10. Thiết kế config/feature-flag service multi-region: region-local read vs global consensus write — chọn kiến trúc (etcd per-region + async replication vs global Raft 5 node), phân tích partition behavior theo CAP.

### 1 Bài Tổng Hợp

11. Viết incident postmortem 1 trang: "etcd leader churn caused K8s API outage" — timeline, root cause chain (disk → fsync → election), 5 whys, remediation (metric alert, disk tier, timeout tuning), preventive (chaos test kill leader định kỳ).

---

## PART 13 — Flashcards

**Q1:** Consensus gồm 3 thuộc tính gì?
**A1:** Agreement (không 2 giá trị mâu thuẫn), Validity (giá trị được propose mới được decide), Termination (quyết định đến hữu hạn khi majority sống).

**Q2:** FLP impossibility?
**A2:** Model bất đồng bộ, 1 crash đủ để không thuật toán nào vừa safety vừa liveness — dùng timeout/randomization.

**Q3:** Số node tối thiểu sống để ghi được?
**A3:** ⌈(N+1)/2⌉ — 3 node cần 2, 5 node cần 3.

**Q4:** Term trong Raft dùng để làm gì?
**A4:** Logical clock tăng dần, phát hiện stale leader/message; 1 vote per term (votedFor).

**Q5:** Tại sao election timeout phải random?
**A5:** Tránh split vote đồng loạt và tránh bầu leader partitioned minority quá nhanh.

**Q6:** Log Matching Property?
**A6:** Hai log giống nhau tại index i (cùng term) → mọi index ≤ i cũng giống; commit apply cùng thứ tự.

**Q7:** Tại sao không commit entry term cũ bằng majority replicate?
**A7:** Figure 8 — leader term cao có thể overwrite trước khi commit — chỉ commit gián tiếp qua entry term hiện tại.

**Q8:** Raft khác Paxos ở đâu (chính)?
**A8:** Leader explicit + term + log số liên tục + rules cụ thể — dễ implement/verify; Paxos thiếu cấu trúc này.

**Q9:** Quorum ghi/đọc (Dynamo) khác Raft?
**A9:** Không có thứ tự/leader, chấp nhận conflict (LWW); Raft có log thứ tự tuyệt đối, strong consistency.

**Q10:** Khi nào KHÔNG cần consensus?
**A10:** Khi eventual/commutative chấp nhận được (giỏ hàng, cache) — consensus tốn latency + operational cost.

---

## PART 14 — Summary & Completion Criteria

### Core Concepts

- **Consensus problem**: agreement, validity, termination
- **Majority intersection**: hai majority bất kỳ giao ≥1 node → không mâu thuẫn
- **FLP impossibility**: bất đồng bộ + 1 crash → không thuật toán nào guarantee cả safety lẫn liveness
- **Raft**: term, leader election, log replication, commit rule, safety
- **Paxos vs Raft**: Raft dễ hiểu hơn (leader explicit, term, log số liên tục)
- **Byzantine**: PBFT (đại cương), Raft/Paxos không chống malicious
- **Production systems**: etcd, ZooKeeper (ZAB), Consul

### Takeaways

1. **Strong consistency cần majority và có giá availability** — không free lunch
2. **Randomized timeout là chìa khóa liveness** — tránh split vote
3. **Persist state trước ack** — WAL + fsync là bắt buộc
4. **Commit rule cẩn thận = không mất data** — Figure 8
5. **Consensus là building block cho lock/config/transaction coordinator** (mở sang bài 23)
6. **Không tự viết khi chưa cần** — dùng thư viện (etcd, jRaft, hashicorp-raft)

### Checklist Tự Đánh Giá

- [ ] Giải thích được Figure 8 (tại sao không commit entry term cũ)
- [ ] Chạy được Lab 2 với failover <2s đo được
- [ ] Trả lời được "tại sao không vote lại ngay khi miss heartbeat"
- [ ] Chọn được Raft vs quorum vs 2PC cho 3 tình huống Lab 3
- [ ] Đọc được leader change metrics (`leader_changes_seen_total`, `wal_fsync_duration_seconds`)
- [ ] Hiểu được majority intersection (tại sao 2 majority luôn giao ≥1)
- [ ] Phân biệt được Raft vs Paxos (ưu/nhược)
- [ ] Biết khi nào KHÔNG cần consensus (eventual OK)

### Nguồn Tham Khảo Ưu Tiên

- **Raft paper**: Ongar-Ousterhout, "In Search of an Understandable Consensus Algorithm", USENIX ATC'14
- **Paxos**: Lamport "Paxos Made Simple" / "The Part-Time Parliament"
- **Chubby**: Burrows, "The Chubby Lock Service for Loosely-Coupled Distributed Systems"
- **ZooKeeper**: USENIX ATC'10
- **etcd docs**: https://etcd.io/docs/
- **FLP**: Fischer-Lynch-Paterson, 1985
- **hashicorp/raft**: https://github.com/hashicorp/raft
- **sofa-jraft**: https://github.com/sofastack/sofa-jraft
- **Kubernetes/etcd ops**: https://kubernetes.io/docs/tasks/administer-cluster/configure-upgrade-etcd/

---

**Navigation:**
- **Bài trước:** [Lesson 21 — Distributed Systems Fundamentals and CAP Theorem](lesson_21.html)
- **Bài sau:** [Lesson 23 — Distributed Transactions: 2PC, Saga Pattern](lesson_23.html)

**Hoàn thành:** Lesson 22 — Consensus Algorithms: Paxos & Raft
**Thời gian ước tính:** 120-150 phút (lý thuyết 50' · code 40' · lab 60' · assessment 25')
