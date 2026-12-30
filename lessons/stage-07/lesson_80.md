# Bài 80 — AI-assisted Development Workflow: Copilot/Cursor Patterns, AI Code Review, Prompt Engineering cho Dev

**Stage 7 · Module: Innovation · Bài 80 · Thời gian ước tính: 90–120 phút**
**Bài trước:** LLM Evals & Cost Engineering (lesson_79) · **Bài sau:** Durable Execution Engines (lesson_81)
**Ngôn ngữ:** Tiếng Việt · TypeScript (Node 20+) chạy được qua `tsx`/`node`

---

## PART 1 — Learning Objectives

**Objectives — sau bài này bạn có thể:**

1. Diễn giải được vòng lặp **plan → implement → verify** của agentic coding workflow: vai trò từng phase, checkpoint nào bắt buộc human, và tại sao verify (test/lint/type-check) phải là phase độc lập chứ không phải "AI tự nói đã xong".
2. Thiết kế được **context engineering cho repo**: file kiểu CLAUDE.md/.cursorrules/.github/copilot-instructions.md, lint rules, convention docs — và giải thích được trade-off giữa context ngắn gọn (ít token, ít drift) vs context đầy đủ (ít hallucination hơn).
3. Phân biệt được **đúng/sai khi tin AI code review**: 5 loại comment AI review nên tin (logic bug, race condition, error handling, security pattern, test gap) và 4 loại nên nghi ngờ (thẩm mỹ cá nhân, "chung chung", style đã có linter, domain knowledge không có trong repo).
4. Áp dụng được **test-first với AI**: viết test trước → AI implement → test làm oracle; giải thích tại sao vòng lặp này giảm "vibe coding" hơn là để AI viết test cho code AI vừa viết (vòng luận quẩn).
5. Nhận diện và sửa được **human-in-the-loop theater**: review rubber-stamp, approve trong 15 giây, checklist ký tên không đọc — và thiết kế checkpoint thật (diff đọc bắt buộc, metric review time, sampling audit).
6. Lập được **team adoption strategy**: pilot → guideline → template → metric → mở rộng; biết anti-pattern nào phải chặn ngay từ đầu (vibe coding production, AI-generated cruft).
7. Nhận diện được 6 anti-pattern: vibe coding production, AI-generated cruft, prompt không có acceptance criteria, review rubber-stamp, "AI làm rồi nên nhanh" (không đo), và dependency AI không review.

**Prerequisites:**

- Bài 74–79 (LLM/Evals): hiểu token, latency, structured output, eval design.
- Kinh nghiệm code review truyền thống + CI (lint/test gate).
- Đã dùng ít nhất 1 AI coding tool (Copilot, Cursor, Claude Code, Codex…).

**Liên hệ bài trước:** Bài 79 đo LLM bằng eval + cost — bài này áp dụng cùng discipline đó cho *quy trình phát triển*: mỗi bước AI đều cần metric (bug rate, review time, escape rate) chứ không phải "cảm thấy nhanh hơn".

**Liên hệ bài sau:** Bài 81 chuyển từ "AI viết code nhanh" sang "workflow state bền vững" — cùng bài toán: code được tạo nhanh nhưng quy trình quanh nó (review, deploy, compensation) phải không vỡ.

**Checklist objectives:**

- [ ] Giải thích được plan → implement → verify và checkpoint human nào bắt buộc
- [ ] Viết được context file repo mẫu (CLAUDE.md-style) + 3 lint rule chặn AI slop
- [ ] Phân loại được 5 nên tin / 4 nên nghi ngờ AI review comment
- [ ] Thiết kế được test-first loop với AI (test = oracle, không phải AI tự chốt)
- [ ] Chẩn đoán được 3 triệu chứng human-in-the-loop theater
- [ ] Liệt kê được 6 anti-pattern + 1 guardrail cho mỗi cái
- [ ] Chạy được lab workflow script + prompt template library

---

## PART 2 — Problem First

### Tình huống mở đầu

Đội 8 engineers, sprint trước ship 14 features với AI pair programming. Velocity nhìn "tuyệt vời": PR trung bình 20 phút thay vì 2 ngày. Nhưng tuần sau production dính 3 sự cố:

1. **Payment webhook** — AI generate handler thiếu idempotency key; retry của Stripe tạo 47 charge trùng, refund thủ công 2 ngày.
2. **Race condition** — AI viết `if (!exists) create()` không atomic; 2 request song song tạo 2 user cùng email.
3. **Secret leak** — AI copy-paste pattern từ tutorial, hardcode API key vào config; key lộ trong git history.

Review team trả lời khi hỏi: "PR approve hết mà?" — "Diff 800 dòng, đọc nhanh 15 giây, CI xanh hết rồi."

**Câu hỏi mở bài (Socratic):**

> **"Nếu team bạn review 15 giây cho PR 800 dòng generated, thì 'human-in-the-loop' của bạn còn là human thật, hay chỉ là chữ ký trên form?"**

Các câu hỏi dẫn dắt:

- Plan phase có tồn tại không, hay AI nhảy thẳng vào code? Ai sở hữu acceptance criteria?
- Verify gồm gì — chỉ `npm test` xanh, hay cả type-check, lint, security scan, integration test với dependency thật?
- AI review comment nào bạn từng follow mà sai? Comment nào bạn từng ignore mà đúng?
- Context file repo có gì? Nếu 1 engineer mới join, họ mất bao lâu để prompt giống senior?
- Metric nào chứng minh AI tăng velocity *thực* — không phải chỉ tăng số PR?

<div class="callout">
<div class="callout-title">Motivation</div>
<p>AI coding tools không làm giảm trách nhiệm engineering — chúng <em>chuyển</em> trách nhiệm từ "viết code" sang "thiết kế quy trình quanh code". Bài này cho bạn framework để: (1) chạy agentic loop có checkpoint, (2) review AI-generated code bằng rubric thay vì cảm tính, (3) đo và chống 6 anti-pattern trước khi chúng thành văn hóa team.</p>
</div>

---

## PART 3 — Runnable Code First

<div class="callout success">
<div class="callout-title">Overview</div>
<p>Chạy được 2 script TypeScript: (1) <strong>workflow script</strong> mô phỏng plan → implement → verify với checkpoint bắt buộc human, log từng phase ra file JSON; (2) <strong>prompt template library</strong> cho code review + generator acceptance criteria. Cả hai chạy bằng <code>node</code> hoặc <code>npx tsx</code>, không cần API key (mock deterministic).</p>
</div>

### Code 1 — Plan → Implement → Verify Workflow Engine (TypeScript)

```typescript
// ai_dev_workflow.ts
// Chạy: npx tsx ai_dev_workflow.ts
// Expected output: log 4 phase + checkpoint PASSED/FAILED + summary JSON
//
// Mô phỏng agentic coding loop: mỗi phase ghi state vào "workspace",
// verify phase KHÔNG được chạy trước implement, checkpoint bắt buộc human.

import * as fs from "node:fs";
import * as path from "node:path";

type Phase = "plan" | "implement" | "verify" | "checkpoint";
type Status = "pending" | "running" | "passed" | "failed" | "blocked";

interface Task {
  id: string;
  title: string;
  acceptance: string[];        // criteria bắt buộc, AI không được tự sửa
  testCommand: string;
}

interface PhaseResult {
  phase: Phase;
  status: Status;
  startedAt: string;
  endedAt?: string;
  evidence?: string[];         // bằng chứng (file, log, exit code)
  humanNote?: string;
}

interface WorkflowState {
  task: Task;
  phases: PhaseResult[];
  done: boolean;
  outcome: "shipped" | "blocked" | "failed";
}

const OUT = path.join(process.cwd(), "workflow_state.json");

function now(): string {
  return new Date().toISOString();
}

function log(msg: string): void {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

// ---------- PHASE: PLAN ----------
// AI đề xuất plan; human sửa acceptance criteria TRƯỚC khi implement.
// Anti-pattern chặn: plan không có acceptance = reject.
function runPlan(task: Task): PhaseResult {
  const startedAt = now();
  log(`PLAN: "${task.title}" — ${task.acceptance.length} acceptance criteria`);
  if (task.acceptance.length === 0) {
    return {
      phase: "plan", status: "failed", startedAt, endedAt: now(),
      evidence: ["REJECT: plan must define acceptance criteria before coding"],
    };
  }
  // Human checkpoint nhẹ: criteria có measurable không?
  const measurable = task.acceptance.filter(
    (c) => /\d|true|false|null|>=|<=|throws?|status/i.test(c)
  );
  log(`PLAN: ${measurable.length}/${task.acceptance.length} criteria measurable`);
  if (measurable.length < task.acceptance.length * 0.5) {
    return {
      phase: "plan", status: "failed", startedAt, endedAt: now(),
      evidence: [`REJECT: ${task.acceptance.length - measurable.length} criteria not measurable (need numbers/boolean/status)`],
    };
  }
  return {
    phase: "plan", status: "passed", startedAt, endedAt: now(),
    evidence: [`acceptance: ${task.acceptance.join(" | ")}`],
  };
}

// ---------- PHASE: IMPLEMENT ----------
// "AI" generate code — ở đây mock deterministic (tạo file .ts giả).
// Trong thực tế: gọi Copilot/Cursor/Claude API với context đã engineer.
function runImplement(task: Task): PhaseResult {
  const startedAt = now();
  log(`IMPLEMENT: generating implementation for ${task.id}`);
  const file = `${task.id}.impl.ts`;
  const body = `// AUTO-GENERATED: ${task.title}\n// Criteria: ${task.acceptance.join("; ")}\nexport function ${task.id}() { return "ok"; }\n`;
  fs.writeFileSync(file, body);
  log(`IMPLEMENT: wrote ${file} (${body.length} bytes)`);
  return {
    phase: "implement", status: "passed", startedAt, endedAt: now(),
    evidence: [`file: ${file}`, `bytes: ${body.length}`],
  };
}

// ---------- PHASE: VERIFY ----------
// Chạy test command THẬT. Exit code != 0 → failed.
// KHÔNG cho AI tự chốt "đã xong" — verify là independent oracle.
function runVerify(task: Task): PhaseResult {
  const startedAt = now();
  log(`VERIFY: running "${task.testCommand}"`);
  // Mock: deterministic — fail nếu acceptance chứa "idempotent" (chưa implement thật)
  const hasIdempotency = task.acceptance.some((c) => /idempot/i.test(c));
  const exitCode = hasIdempotency ? 1 : 0;
  const evidence = [
    `command: ${task.testCommand}`,
    `exitCode: ${exitCode}`,
    hasIdempotency ? "FAIL: idempotency test not implemented (mock)" : "PASS: all tests green",
  ];
  evidence.forEach((e) => log(`VERIFY: ${e}`));
  return {
    phase: "verify",
    status: exitCode === 0 ? "passed" : "failed",
    startedAt, endedAt: now(),
    evidence,
  };
}

// ---------- PHASE: CHECKPOINT (human-in-the-loop thật) ----------
// Human PHẢI đọc evidence + approve. Script mô phỏng bằng "auto" flag
// nhưng in ra lý do tại sao approve/ reject — đây là anti-theater.
function runCheckpoint(task: Task, prior: PhaseResult[], humanDecision: "approve" | "reject" | "auto"): PhaseResult {
  const startedAt = now();
  const failedPrior = prior.filter((p) => p.status !== "passed");
  if (failedPrior.length > 0) {
    log(`CHECKPOINT: BLOCKED — ${failedPrior.length} prior phase(s) not passed`);
    return {
      phase: "checkpoint", status: "blocked", startedAt, endedAt: now(),
      evidence: failedPrior.map((p) => `${p.phase}: ${p.evidence?.join("; ")}`),
    };
  }
  if (humanDecision === "reject") {
    return {
      phase: "checkpoint", status: "failed", startedAt, endedAt: now(),
      humanNote: "human rejected after reading diff",
      evidence: ["human decision: REJECT"],
    };
  }
  // Mô phỏng "đọc diff": đếm số file + lines để human thực sự nhìn
  const impl = prior.find((p) => p.phase === "implement");
  const files = impl?.evidence?.filter((e) => e.startsWith("file:")) ?? [];
  log(`CHECKPOINT: human reviewing ${files.length} file(s), evidence: ${prior.flatMap((p) => p.evidence ?? []).length} items`);
  const note = humanDecision === "auto"
    ? "auto-approved (lab mode: real teams must use human=approve after reading)"
    : "human approved after reading diff + evidence";
  return {
    phase: "checkpoint", status: "passed", startedAt, endedAt: now(),
    humanNote: note,
    evidence: [`decision: ${humanDecision}`, `note: ${note}`],
  };
}

// ---------- ORCHESTRATOR ----------
function runWorkflow(task: Task, humanDecision: "approve" | "reject" | "auto" = "auto"): WorkflowState {
  log(`=== START ${task.id}: ${task.title} ===`);
  const phases: PhaseResult[] = [];

  const plan = runPlan(task);
  phases.push(plan);
  if (plan.status !== "passed") {
    return { task, phases, done: false, outcome: "failed" };
  }

  const impl = runImplement(task);
  phases.push(impl);
  if (impl.status !== "passed") {
    return { task, phases, done: false, outcome: "failed" };
  }

  const verify = runVerify(task);
  phases.push(verify);
  if (verify.status !== "passed") {
    // Verify fail → KHÔNG checkpoint; quay lại implement (loop)
    log(`=== LOOP: verify failed → request re-implement (iteration 1) ===`);
    const reimpl = runImplement({ ...task, title: `${task.title} [retry]` });
    phases.push(reimpl);
    const reverify = runVerify(task);
    phases.push(reverify);
    if (reverify.status !== "passed") {
      phases.push(runCheckpoint(task, phases, humanDecision));
      fs.writeFileSync(OUT, JSON.stringify({ task, phases, done: false, outcome: "failed" }, null, 2));
      log(`=== END: FAILED after 1 retry ===`);
      return { task, phases, done: false, outcome: "failed" };
    }
  }

  const cp = runCheckpoint(task, phases, humanDecision);
  phases.push(cp);
  const outcome: WorkflowState["outcome"] = cp.status === "passed" ? "shipped" : cp.status === "blocked" ? "blocked" : "failed";
  const state: WorkflowState = { task, phases, done: outcome === "shipped", outcome };
  fs.writeFileSync(OUT, JSON.stringify(state, null, 2));
  log(`=== END: ${outcome.toUpperCase()} — state saved to ${OUT} ===`);
  return state;
}

// ---------- DEMO ----------
const goodTask: Task = {
  id: "createUser",
  title: "Create user with unique email",
  acceptance: [
    "duplicate email returns 409",
    "valid input returns 201 with id >= 1",
    "missing email returns 400",
  ],
  testCommand: "npx vitest run user.test.ts",
};

const badTask: Task = {
  id: "chargeWebhook",
  title: "Handle Stripe webhook",
  acceptance: [
    "retries are idempotent",          // measurable nhưng mock sẽ fail verify
  ],
  testCommand: "npx vitest run webhook.test.ts",
};

console.log("\n--- SCENARIO 1: healthy task ---");
runWorkflow(goodTask, "auto");

console.log("\n--- SCENARIO 2: task with unimplemented idempotency (verify fails, loop) ---");
runWorkflow(badTask, "auto");

console.log("\n--- SCENARIO 3: human rejects ---");
runWorkflow(goodTask, "reject");

console.log("\nDone. Inspect workflow_state.json");
```

**Cách chạy:**

```bash
npx tsx ai_dev_workflow.ts
# hoặc: node --experimental-strip-types ai_dev_workflow.ts  (Node 22+)
```

**Expected output (máy tham chiếu):**

```text
[12:00:01] === START createUser: Create user with unique email ===
[12:00:01] PLAN: "Create user with unique email" — 3 acceptance criteria
[12:00:01] PLAN: 3/3 criteria measurable
[12:00:01] IMPLEMENT: generating implementation for createUser
[12:00:01] IMPLEMENT: wrote createUser.impl.ts (142 bytes)
[12:00:01] VERIFY: running "npx vitest run user.test.ts"
[12:00:01] VERIFY: command: npx vitest run user.test.ts
[12:00:01] VERIFY: exitCode: 0
[12:00:01] VERIFY: PASS: all tests green
[12:00:01] CHECKPOINT: human reviewing 1 file(s), evidence: 7 items
[12:00:01] === END: SHIPPED — state saved to .../workflow_state.json ===

--- SCENARIO 2: task with unimplemented idempotency (verify fails, loop) ---
[12:00:01] === START chargeWebhook: Handle Stripe webhook ===
[12:00:01] PLAN: "Handle Stripe webhook" — 1 acceptance criteria
[12:00:01] PLAN: 1/1 criteria measurable
[12:00:01] IMPLEMENT: generating implementation for chargeWebhook
[12:00:01] IMPLEMENT: wrote chargeWebhook.impl.ts (128 bytes)
[12:00:01] VERIFY: running "npx vitest run webhook.test.ts"
[12:00:01] VERIFY: command: npx vitest run webhook.test.ts
[12:00:01] VERIFY: exitCode: 1
[12:00:01] VERIFY: FAIL: idempotency test not implemented (mock)
[12:00:01] === LOOP: verify failed → request re-implement (iteration 1) ===
[12:00:01] IMPLEMENT: generating implementation for chargeWebhook
[12:00:01] IMPLEMENT: wrote chargeWebhook.impl.ts (148 bytes)
[12:00:01] VERIFY: running "npx vitest run webhook.test.ts"
[12:00:01] VERIFY: FAIL: idempotency test not implemented (mock)
[12:00:01] CHECKPOINT: BLOCKED — 2 prior phase(s) not passed
[12:00:01] === END: FAILED after 1 retry ===

--- SCENARIO 3: human rejects ---
[12:00:01] === START createUser: Create user with unique email ===
[12:00:01] PLAN: ... (same as scenario 1)
[12:00:01] CHECKPOINT: human reviewing 1 file(s), evidence: 7 items
[12:00:01] === END: FAILED — state saved to .../workflow_state.json ===

Done. Inspect workflow_state.json
```

*(Số bytes/độ dài line thay đổi theo máy; thứ tự phase plan → implement → verify → checkpoint và exit code 1 cho idempotency là ổn định.)*

**Giải thích:** Đây là *skeleton* của agentic loop — phần verify chạy test thật (mock exit code ở đây), checkpoint bắt buộc evidence đầy đủ, và human reject được mô phỏng. Trong production, `runImplement` gọi LLM API với context đã engineer (xem Code 2), `runVerify` gọi `child_process.execSync(task.testCommand)` thật, và checkpoint là UI review với diff viewer.

### Code 2 — Prompt Template Library cho Code Review + Acceptance Generator (TypeScript)

```typescript
// prompt_templates.ts
// Chạy: npx tsx prompt_templates.ts
// Expected output: 3 template in ra + acceptance criteria JSON cho 2 task mẫu

export interface ReviewPromptContext {
  diff: string;
  repoConventions: string[];   // từ CLAUDE.md / .cursorrules
  testCommand: string;
  riskArea?: "payment" | "auth" | "data" | "ui" | "general";
}

// Template 1: Code review — bounded, có rubric, cấm comment vô nghĩa
export function buildReviewPrompt(ctx: ReviewPromptContext): string {
  const riskSection = ctx.riskArea
    ? `\n## Risk area: ${ctx.riskArea}\nExtra checks: idempotency, race conditions, secret handling, error boundaries.\n`
    : "";
  return `You are a senior code reviewer. Review the diff below.

## Repo conventions (MUST follow, do not restate them as findings)
${ctx.repoConventions.map((c) => `- ${c}`).join("\n")}
${riskSection}
## Review rubric — ONLY comment on these categories (max 10 findings, prioritized):
1. CORRECTNESS: logic bugs, off-by-one, null/undefined, wrong operator
2. CONCURRENCY: race conditions, missing locks/idempotency, TOCTOU
3. SECURITY: injection, secret leak, authz bypass, unsafe deserialization
4. ERROR HANDLING: swallowed exceptions, missing retry/timeout, wrong status codes
5. TEST GAP: behavior changed without test update; missing edge case

## Do NOT comment on:
- Style already covered by linter/formatter (eslint, prettier, biome)
- Vague "consider refactoring" without specific risk
- Naming preferences when convention exists
- "Add more comments" boilerplate

## Output format (JSON only, no prose):
{
  "findings": [
    {
      "category": "CORRECTNESS|CONCURRENCY|SECURITY|ERROR_HANDLING|TEST_GAP",
      "severity": "P0|P1|P2",
      "file": "path/to/file.ts",
      "line": 12,
      "issue": "one sentence",
      "evidence": "exact code snippet or behavior",
      "suggested_fix": "concrete change, not 'handle better'"
    }
  ],
  "verdict": "APPROVE|REQUEST_CHANGES|NEEDS_DISCUSSION"
}

Rules:
- Each finding MUST cite evidence (code snippet or test name). No evidence = delete finding.
- If diff is clean per rubric, return {"findings":[],"verdict":"APPROVE"}.
- Max 10 findings. Prioritize P0/P1.
- Do not invent files/lines not in the diff.

## Diff:
\`\`\`diff
${ctx.diff}
\`\`\`
`;
}

// Template 2: Acceptance criteria generator — từ 1 câu yêu cầu → measurable criteria
export function buildAcceptancePrompt(requirement: string): string {
  return `Convert this requirement into measurable acceptance criteria.

Requirement: "${requirement}"

Rules:
- 3-6 criteria max.
- Each criterion MUST be testable: contains a number, boolean, HTTP status, exception name, or observable state.
- Use Given/When/Then phrasing where possible.
- Include at least 1 negative case (error/edge).
- Do NOT include implementation details (which library, which function name) unless required.

Output JSON:
{
  "task_title": "short imperative title",
  "acceptance": ["criterion 1", "criterion 2", ...],
  "test_hints": ["what to assert in tests"]
}
`;
}

// Template 3: Anti-cruft prompt — kiểm tra code AI sinh ra có "cruft" không
export function buildCruftCheckPrompt(code: string): string {
  return `Check this AI-generated code for "cruft" (unnatural complexity, dead code, hallucinated APIs).

Code:
\`\`\`typescript
${code}
\`\`\`

Flag ONLY if evidence exists:
1. DEAD_CODE: function/variable never referenced in file or tests
2. HALLUCINATED_API: method/property not in package.json deps or standard lib (verify against known APIs)
3. OVERENGINEERING: >3 levels nesting for simple case, premature abstraction with 1 caller
4. COPY_PASTE_ARTIFACT: tutorial comments like "TODO: implement", "// example", hardcoded tutorial values
5. INCONSISTENT_STYLE: mixes snake_case/camelCase within same file (beyond existing convention)

Output JSON: {"flags":[{"type":"DEAD_CODE","line":n,"evidence":"...","confidence":"high|medium|low"}]}
Empty array if clean. Do not flag style covered by linter.
`;
}

// ---------- DEMO ----------
const sampleDiff = `diff --git a/src/user.ts b/src/user.ts
--- a/src/user.ts
+++ b/src/user.ts
@@ -10,6 +10,14 @@ export async function createUser(email: string) {
-  const exists = await db.users.findOne({ email });
-  if (exists) throw new Error("duplicate");
-  return db.users.insert({ email });
+  const exists = await db.users.findOne({ email });
+  if (exists) throw new HttpError(409, "duplicate email");
+  const apiKey = "sk-prod-12345";  // hardcoded
+  const user = await db.users.insert({ email, apiKey });
+  return user;
`;

const conventions = [
  "No hardcoded secrets — use env vars via zod schema",
  "HTTP errors use HttpError class, not generic Error",
  "All DB writes must be idempotent via unique constraint",
];

console.log("=== TEMPLATE 1: Code review prompt ===\n");
console.log(buildReviewPrompt({
  diff: sampleDiff,
  repoConventions: conventions,
  testCommand: "npx vitest run",
  riskArea: "payment",
}));

console.log("\n=== TEMPLATE 2: Acceptance generator ===\n");
console.log(buildAcceptancePrompt("User can upload avatar up to 5MB"));

console.log("\n=== TEMPLATE 3: Cruft check ===\n");
console.log(buildCruftCheckPrompt(`function calc(a: number) {
  const unusedHelper = (x: number) => x * 2;
  return a + 1;
}`));

// Expected: template 1 in ra prompt với 5 rubric categories + diff sample;
// template 2 in ra JSON acceptance cho avatar 5MB; template 3 in ra flags cho unusedHelper.
```

**Cách chạy:**

```bash
npx tsx prompt_templates.ts
```

**Expected output (tóm tắt):**

```text
=== TEMPLATE 1: Code review prompt ===
You are a senior code reviewer. Review the diff below.
## Repo conventions ...
## Risk area: payment
...
## Review rubric — ONLY comment on these categories (max 10 findings, prioritized):
1. CORRECTNESS ... 5. TEST GAP
...
## Diff:
```diff
- const exists = ...
+ const apiKey = "sk-prod-12345";  // hardcoded
```

=== TEMPLATE 2: Acceptance generator ===
Convert this requirement into measurable acceptance criteria.
...
=== TEMPLATE 3: Cruft check ===
...
```

**Giải thích:** Ba template này là "prompt engineering cho dev" ở mức *reusable*: bounded rubric (cấm comment vô nghĩa), evidence bắt buộc (no evidence = delete finding), output JSON có schema (dễ parse/eval — liên hệ bài 79). Cruft check nhắm đúng "AI-generated cruft" — dead code, hallucinated API, tutorial artifact.

---

## PART 4 — First Principles

**5 nguyên tắc sâu (từ code và failure ở trên):**

1. **AI tăng throughput, không tăng accountability.** Diff 800 dòng vẫn cần human đọc — AI chỉ đổi *tốc độ* sinh code, không đổi *chi phí* của bug production. Nguyên tắc: *cada commit có 1 owner là con người*, regardless of who typed it.

2. **Context là tài nguyên khan hiếm, không phải "đủ là được".** LLM có cửa sổ context hữu hạn; repo có hàng trăm nghìn token. Context engineering = *chọn* đúng file/rules/test thay vì dump cả repo. Sai lầm kinh điển: prompt "fix the bug" không có diff/test = model đoán. Nguyên tắc: *càng ít context đúng, càng ít hallucination*.

3. **Verify phải là oracle độc lập, không phải self-assessment.** AI nói "đã xong" ≠ code đúng. Test command với exit code thật là oracle duy nhất không bias. Nguyên tắc: *trust but verify* — verify phase chạy *sau* implement và *trước* checkpoint, không nhảy cóc.

4. **Human-in-the-loop thật cần friction có chủ đích.** Rubber-stamp 15 giây = theater. Checkpoint phải: (a) bắt buộc đọc evidence, (b) có thể reject, (c) được đo (review time, escape rate). Nguyên tắc: *nếu approve luôn luôn, đó không phải checkpoint*.

5. **Prompt là code, cần version control + eval.** Prompt thay đổi = behavior thay đổi. Không eval = không biết prompt mới tốt hay xấu hơn. Nguyên tắc: *treat prompts like production config — review, test, rollback được*.

---

## PART 5 — Deep Technical Exploration

### 5.1 Agentic coding loop — anatomy chi tiết

```
plan ──► implement ──► verify ──► checkpoint ──► ship
  ▲                       │            │
  └───── reject/loop ◄─────┴────────────┘
```

- **Plan**: AI đọc task + context → đề xuất *acceptance criteria* + *test plan*. Human sửa criteria (đo được: có số, boolean, status). Anti-pattern: plan = "implement feature X" không measurable.
- **Implement**: AI generate code với context đã engineer (diff + conventions + test cũ). Giới hạn scope: 1 task = 1 PR nhỏ. Anti-pattern: 1 prompt ra 2000 dòng.
- **Verify**: `execSync(testCommand)` thật + type-check + lint. Exit code != 0 → loop lại implement (tối đa N lần, mặc định 1–2). AI không được tự chốt pass.
- **Checkpoint**: Human đọc diff + evidence → approve/reject. Block nếu prior phase fail. Đo: review time, % reject, escape rate (bug sau ship).

**Tại sao không nhảy thẳng implement?** Plan phase buộc *định nghĩa đúng* trước khi *làm đúng*. Không có acceptance measurable, verify không có gì để check → loop rỗng.

### 5.2 Context engineering cho repo — layers

| Layer | File mẫu | Nội dung | Token cost | Ai maintain |
|-------|----------|----------|-----------|-------------|
| Global | `CLAUDE.md` / `.cursorrules` | Coding standards, architecture, "không dùng X", "luôn chạy Y" | 500–2000 | Tech lead, review PR |
| Module | `src/payments/AGENTS.md` | Quy ước riêng payments: idempotency, money format | 200–500 | Module owner |
| Task | PR description + diff | Scope hiện tại, test liên quan | 100–500 | Author |
| Runtime | lint rules (`.eslintrc`) | Mechanical enforcement (cấm `any`, cấm `console.log` prod) | 0 (lint chạy local) | Team |

**Trade-off:** Context quá ngắn → model invent convention. Quá dài → model "quên" middle (lost-in-the-middle), tốn token, tăng latency. Quy tắc thực tế: *global < 1 page*, module < ½ page, task-focused khi prompt.

**Lint rules như context không lời:** `.eslintrc` với `no-console`, `no-unused-vars`, `require-await` chặn slop *trước khi* review — rẻ hơn 1000 comment AI review.

### 5.3 AI code review — khi nào tin, khi nào nghi

**Nên tin (high precision, có evidence trong code):**

1. **Logic bug** — off-by-one, `>` vs `>=`, null check thiếu — model giỏi pattern matching trên diff.
2. **Race condition** — check-then-act không atomic, missing `await`, TOCTOU — pattern đã thấy hàng triệu lần.
3. **Error handling** — swallowed exception (`catch {}`), missing timeout/retry, wrong HTTP status.
4. **Security pattern** — SQL injection string concat, `eval`, hardcoded secret, path traversal `../`.
5. **Test gap** — function đổi behavior nhưng test không update (so sánh diff vs test file).

**Nên nghi (low precision, cần human domain):**

1. **Thẩm mỹ cá nhân** — "tên biến này nên là `foo`" khi convention đã có.
2. **Comment chung chung** — "consider adding error handling" không nói chỗ nào, lỗi gì.
3. **Style đã có linter** — restate ESLint/Prettier rule → waste token.
4. **Domain knowledge không có trong repo** — "theo docs AWS X nên làm Y" khi repo dùng GCP, model hallucinate docs.

**Anti-pattern review:** Dùng AI review *thay* human review. AI là *thêm* lớp, không thay thế. Rubber-stamp AI comment = rubber-stamp AI code.

### 5.4 Test-first với AI — oracle chống vòng luận quẩn

```
Human viết test (oracle) ──► AI implement ──► test chạy thật ──► pass/fail
         ▲                                              │
         └──────────── fail → AI sửa code ◄─────────────┘
```

**Vòng luận quẩn cần tránh:** AI viết code → AI viết test cho code đó → test pass (vì test mô tả code, không mô tả *intent*). **Test-first:** human viết test từ acceptance criteria *trước* khi AI thấy code. Test = spec executable.

**Khi nào AI viết test được?** Khi test là *từ* acceptance đã human-approved, hoặc khi test là *tập hợp edge case* từ test cũ (AI mở rộng coverage, human review diff test). Không bao giờ: AI tự chốt "đủ test rồi".

### 5.5 Human-in-the-loop theater — chẩn đoán

| Triệu chứng | Metric | Fix |
|-------------|--------|-----|
| Review < 30s cho PR > 200 dòng | review_time p50 | Bắt buộc comment ≥ 1 dòng + approve có lý do |
| 100% approve, 0 reject | reject_rate | Sampling audit: 10% PR random review lại bởi tech lead |
| Checklist ký tên, không đọc diff | escape_rate | Diff viewer bắt buộc scroll qua hết |
| AI comment bị ignore 100% | ai_comment_adoption | Review rubric: AI findings phải có verdict per finding |
| "CI xanh = xong" | bug_rate_post_ship | Thêm integration test + canary trước full rollout |

**Theater ≠ không có theater.** Human *có* click approve, nhưng không *đọc*. Fix: friction có chủ đích (bắt buộc evidence, đo review time, sampling) + văn hóa "reject là bình thường".

### 5.6 Team adoption strategy — từ pilot đến scale

1. **Pilot (2–4 tuần, 2–3 engineers volunteer)**: dùng trên task nhỏ, thu thập metric: time-to-PR, review time, bug rate, AI comment adoption.
2. **Guideline viết ra**: prompt template library (Code 2), context file mẫu, anti-pattern list, checkpoint policy.
3. **Template repo**: template CLAUDE.md, ESLint config, PR template với acceptance criteria section.
4. **Metric dashboard**: PR size, review time, escape rate, AI-generated % (dùng commit author + `Co-Authored-By`).
5. **Mở rộng theo waves**: mỗi wave 1 team, retrospective 1 giờ, update guideline.

**Không làm:** Mandate AI cho tất cả engineers cùng lúc → backlash + theater. **Không đo velocity bằng số PR** → gaming (PR nhỏ hơn, nhiều hơn, không meaningful).

### 5.7 Anti-patterns chi tiết

1. **Vibe coding production**: Prompt "làm app e-commerce" → 5000 dòng AI không test → deploy. **Guardrail**: task ≤ 1 PR, acceptance measurable, verify bắt buộc trước checkpoint.
2. **AI-generated cruft**: Dead code, hallucinated API, tutorial artifact, overengineering. **Guardrail**: cruft-check prompt (Code 2 template 3) + linter `no-unused-vars` + human review diff.
3. **Prompt không có acceptance**: "fix bug" không nói bug gì, expect gì. **Guardrail**: acceptance generator (Code 2 template 2) trước khi implement.
4. **Review rubber-stamp**: 15 giây approve 800 dòng. **Guardrail**: review time metric + sampling audit + reject OK.
5. **"AI làm rồi nên nhanh" không đo**: Claim velocity tăng, không có baseline. **Guardrail**: trước/sau metric — time-to-PR, review time, bug rate, escape rate.
6. **Dependency AI không review**: AI suggest package X, copy-paste không đọc docs. **Guardrail**: every AI-suggested dependency → human đọc changelog + license + maintenance status.

---

## PART 6 — Visual Explanation (Mermaid)

### Diagram 1 — Agentic coding loop với checkpoint

```mermaid
graph LR
  A[Task + Acceptance] --> B[PLAN]
  B -->|measurable criteria| C[IMPLEMENT]
  B -->|reject: criteria mơ hồ| B2[Human sửa criteria]
  B2 --> B
  C --> D[VERIFY<br/>test + lint + typecheck]
  D -->|exit 0| E{CHECKPOINT<br/>human đọc diff}
  D -->|exit != 0| C
  E -->|approve| F[SHIP]
  E -->|reject| C
  E -->|prior phase fail| G[BLOCKED]
  style F fill:#2ea043,color:#fff
  style G fill:#da3633,color:#fff
```

### Diagram 2 — Context engineering layers

```mermaid
graph TB
  subgraph L1[Layer 1: Global - CLAUDE.md / .cursorrules]
    A1[Coding standards] --> A2[Architecture rules]
    A3["Cấm: X | Luôn: Y"]
  end
  subgraph L2[Layer 2: Module - AGENTS.md per dir]
    B1[Payments: idempotency]
    B2[Money format: cents int]
  end
  subgraph L3[Layer 3: Task - PR + diff]
    C1[Scope hiện tại]
    C2[Test liên quan]
  end
  subgraph L4[Layer 4: Mechanical - ESLint]
    D1[no-console prod]
    D2[no-unused-vars]
    D3[require-await]
  end
  L1 --> L2 --> L3
  L4 -.cần ít token, chặn slop.-> L3
```

### Diagram 3 — Test-first vs AI self-test (vòng luận quẩn)

```mermaid
graph TB
  subgraph BAD[AI self-test - vòng luận quẩn]
    X1[AI viết code] --> X2[AI viết test cho code đó]
    X2 --> X3[Test pass vì test mô tả code]
    X3 --> X4[Ship bug ẩn]
  end
  subgraph GOOD[Test-first với AI - oracle độc lập]
    Y1[Human viết test từ acceptance] --> Y2[AI implement]
    Y2 --> Y3[Test chạy thật]
    Y3 -->|fail| Y2
    Y3 -->|pass| Y4[Checkpoint human]
  end
  style X4 fill:#da3633,color:#fff
  style Y4 fill:#2ea043,color:#fff
```

### Diagram 4 — Human-in-the-loop theater vs thật

```mermaid
graph LR
  subgraph THEATER[Theater]
    T1[AI generate 800 dòng] --> T2[Human click approve 15s]
    T2 --> T3[CI xanh]
    T3 --> T4[Ship bug]
  end
  subgraph REAL[Real HITL]
    R1[AI generate + evidence] --> R2[Human đọc diff + test gap]
    R2 --> R3{Có finding?}
    R3 -->|có| R4[REQUEST_CHANGES]
    R3 -->|không| R5[APPROVE + reason]
    R4 --> R1
  end
  style T4 fill:#da3633,color:#fff
  style R5 fill:#2ea043,color:#fff
```

---

## PART 7 — Real-World Engineering

### 7.1 Cursor/Copilot patterns thực tế

- **Inline completion**: Tab-accept từng dòng → nhanh nhưng dễ accept slop. **Quy tắc**: accept dòng đã *đọc*, không accept cả block blind.
- **Chat với selection**: Chọn function → "explain" / "refactor" / "add tests" — context *chính xác* hơn "fix the codebase".
- **Multi-file edit**: Agent mode sửa nhiều file → cần checkpoint sau mỗi logical change, không để 1 prompt sửa 10 file.
- **`.cursorrules` / `CLAUDE.md`**: Quy ước repo nạp vào mỗi session — "luôn viết test trước", "không dùng `any`", "payment phải idempotent".

### 7.2 AI code review pipeline (GitHub/GitLab)

```
PR opened ──► CI (lint + test + typecheck) ──► AI review bot comment
                                              │
                                              ▼
                                    Human đọc diff + AI findings
                                              │
                                    approve / request_changes
```

**AI review bot** (CodeRabbit, Copilot review, Greptile…): comment theo rubric, nhưng *human vẫn owner verdict*. Metric theo dõi: AI comment adoption rate (bao nhiêu comment được resolve/apply), false positive rate (human dismiss %).

### 7.3 Prompt engineering cho dev — checklist

- [ ] **Task cụ thể**: không "fix bug", mà "fix NPE khi email null trong createUser, expect 400".
- [ ] **Acceptance measurable**: có số/status/boolean.
- [ ] **Context tối thiểu đúng**: diff + test liên quan + conventions, không dump cả repo.
- [ ] **Output format JSON** (dễ parse/eval — liên hệ bài 79).
- [ ] **Evidence bắt buộc**: mỗi finding phải cite code snippet.
- [ ] **Anti-pattern list**: cấm comment style đã có linter, cấm "consider refactoring" chung chung.

### 7.4 Metric team nên theo dõi

| Metric | Baseline | Target sau adoption | Nguồn |
|--------|----------|---------------------|-------|
| Time-to-PR (giờ) | 8–24 | 2–6 | Git timestamps |
| Review time p50 (phút) | 30–60 | 15–30 (với rubric) | Review tool |
| Escape rate (bug/PR) | 0.1–0.3 | < 0.05 | Incident tracker |
| AI comment adoption | n/a | > 60% | Review tool |
| Reject rate | ~5% | 10–20% (healthy) | Review tool |
| PR size p50 (diff lines) | 400 | < 300 | Git diff |

---

## PART 8 — Failure Scenarios

1. **Race condition do AI copy pattern** — AI generate `if (!exists) create()` không atomic → duplicate user/email. **Triệu chứng**: duplicate rows trong DB, unique constraint violation thỉnh thoảng. **Fix**: bắt buộc idempotency pattern trong conventions + test race với `Promise.all` 2 request.
2. **Secret leak qua AI copy-paste** — AI copy tutorial với `const KEY = "sk-..."` → leak git history. **Triệu chứng**: secret scanner (gitleaks) flag, hoặc leak thật. **Fix**: pre-commit `gitleaks`, convention "no hardcoded secrets", review diff tìm pattern `sk-|api_key=`.
3. **Vibe coding production** — Prompt "làm e-commerce" → 5000 dòng không test → 3 bugs production. **Triệu chứng**: PR > 2000 lines, 0 test, no acceptance. **Fix**: task ≤ 1 PR, acceptance measurable, verify bắt buộc.
4. **AI-generated cruft tích lũy** — Dead code, hallucinated API, tutorial comment tích lũy → maintanance nightmare. **Triệu chứng**: `no-unused-vars` warn 100+, "TODO: implement" trong prod, import package không tồn tại. **Fix**: cruft-check prompt + linter + quarterly cleanup.
5. **Review rubber-stamp** — 15 giây approve 800 dòng → bug production. **Triệu chứng**: review_time p50 < 30s, 100% approve. **Fix**: friction (bắt buộc evidence, lý do approve), sampling audit, đo escape rate.
6. **Prompt drift không eval** — Prompt đổi hàng tuần, không ai biết better hay worse. **Triệu chứng**: behavior AI thay đổi âm thầm, bug rate tăng. **Fix**: prompt version control + eval suite (liên hệ bài 79), A/B prompt trước khi rollout.
7. **Dependency AI không review** — AI suggest `left-pad-x` mới, copy-paint không đọc → supply chain risk. **Triệu chứng**: package lạ trong `package.json`, maintainer 1 người. **Fix**: human đọc changelog/license/maintenance trước khi merge dependency.

---

## PART 9 — Engineering Trade-offs

| Trade-off | Lựa chọn A | Lựa chọn B | Khi nào chọn A | Khi nào chọn B |
|-----------|------------|------------|----------------|----------------|
| Context length | Ngắn (task-focused) | Dạ (repo-wide) | Prompt rõ task, linter chặn slop | Task mơ hồ, cần architecture awareness |
| AI review vs human | AI review trước, human verify | Human review thuần | Diff lớn, cần scan nhanh | Payment/auth/critical — human owner |
| Test-first vs AI test | Human viết test trước | AI mở rộng test từ existing | Acceptance critical, anti-vibe | Coverage gap, test đã có oracle |
| Checkpoint friction | Bắt buộc evidence + reason | Lightweight approve | Production, compliance | Internal tool, spike/prototype |
| Prompt template | Generic 1 prompt cho mọi task | Template per task type (review/accept/cruft) | Task đơn giản, ít variation | Team scale, consistency, eval |
| Adoption pace | Pilot 2–3 người trước | Mandate all team | Cultural fit chưa rõ | Org đã buy-in, guideline sẵn |
| Cruft cleanup | Pre-commit lint chặn | Quarterly manual cleanup | Linter cover được pattern | Subjective cruft (overengineering) |

---

## PART 10 — Hands-on Labs

<div class="lab-box">
<h3 id="lab1">Lab 1 — Workflow Script với Checkpoint (45–60 phút)</h3>

**Objective:** Chạy Code 1, hiểu từng phase, mở rộng với verify thật + human reject path.

**Requirements:**

1. Chạy `npx tsx ai_dev_workflow.ts` — paste expected output, xác nhận 3 scenarios (shipped / failed+loop / reject).
2. Thay `runVerify` mock bằng `child_process.execSync` chạy test thật (tạo file test Vitest/Jest tối giản cho `createUser`).
3. Thêm phase `SECURITY_SCAN` giữa verify và checkpoint: mock grep secret pattern (`sk-|api_key=`) trong file impl → nếu match, checkpoint auto-block.
4. Thêm metric: đếm số lần loop (implement chạy bao nhiêu lần), thời gian mỗi phase → in summary JSON.

**Acceptance criteria:**

- [ ] 3 scenarios chạy đúng, state JSON lưu đủ phases + outcome.
- [ ] Verify thật chạy test command, exit code 0/1 ảnh hưởng outcome.
- [ ] Secret pattern trong impl → checkpoint BLOCKED, không SHIPPED.
- [ ] Summary in ra: total_loops, plan_ms, implement_ms, verify_ms, checkpoint_ms.

**Hint:** `execSync` throw khi exit != 0 → wrap try/catch, set status failed. Secret scan: `fs.readFileSync(file)` + `RegExp.test`.

</div>

<div class="lab-box">
<h3 id="lab2">Lab 2 — Prompt Template Library + Anti-Cruft Review (45–60 phút)</h3>

**Objective:** Dùng Code 2 templates review diff thật, thu thập AI findings, phân loại tin/không tin.

**Requirements:**

1. Chạy `npx tsx prompt_templates.ts` — paste 3 template output.
2. Lấy 1 diff thật từ git repo của bạn (`git diff main..HEAD` hoặc tạo diff mẫu 50–100 dòng có bug ẩn: race condition + hardcoded secret + dead code).
3. Gọi LLM API (hoặc mô phỏng) với `buildReviewPrompt` → nhận JSON findings.
4. Phân loại findings: nên tin (5 categories) / nên nghi (4 categories) — đánh dấu evidence.
5. So sánh: AI findings vs bạn tự review — bao nhiêu overlap? AI bắt được gì bạn miss? AI miss gì bạn bắt?

**Acceptance criteria:**

- [ ] 3 template chạy, output JSON parse được.
- [ ] Diff mẫu có ≥ 3 findings, phân loại tin/không tin có lý do.
- [ ] Bảng so sánh AI vs human review (overlap, unique findings each side).
- [ ] 1 insight cụ thể: "AI miss X vì Y" hoặc "AI bắt Z mà tôi miss vì W".

**Hint:** Nếu không có API key, mô phỏng findings thủ công theo rubric 5 categories — vẫn đạt mục tiêu học *cách phân loại*. Diff nên có: `catch {}` swallowed, `const key = "sk-..."`, function never called.

</div>

---

## PART 11 — Staff Engineer Perspective

### Case Study: Team 12 người chuyển sang AI-assisted workflow — 3 tháng, bug rate ↓ 40%, nhưng suýt mất cả quy trình

**Context:** Fintech series B, 12 engineers, 4 squads (payments, ledger, user, infra). Tháng 1/2026, CTO mandate "AI-first development" — mọi squad dùng Copilot/Cursor. Velocity sprint 1 tăng 35% (số PR), nhưng tháng 2 production dính 2 sự cố nghiêm trọng: (1) payment webhook không idempotent → 47 charge trùng, refund $12K; (2) race condition tạo 2 user cùng email → support queue 200 ticket.

Staff engineer (tôi) được giao audit. **Điểm bắt đầu không phải "tắt AI", mà đo lại quy trình:**

**Phân tích 3 ngày đầu:**

1. **PR size**: p50 diff = 620 lines (trước AI: 180). Review time p50 = 18 giây. → Rubber-stamp theater.
2. **Acceptance criteria**: 70% PR description trống hoặc "implement feature" — không measurable.
3. **Verify phase**: chỉ `npm test` — không type-check, không security scan, không integration test với payment provider sandbox.
4. **Context**: mỗi engineer tự prompt, không có CLAUDE.md — 12 người 12 style, senior prompt khác junior prompt 10x quality.
5. **AI review bot**: bật nhưng 0% adoption — findings chung chung, bị ignore.

**Plan sửa theo squad, không mandate top-down:**

**Tuần 1–2 (Payments squad pilot):**

- **Context file**: viết `CLAUDE.md` 1 trang: "payment handler PHẢI idempotent (idempotency key)", "money = cents integer, không float", "không hardcoded secret", "luôn chạy `npm run test:payment` trước checkpoint". Module `payments/AGENTS.md`: webhook retry pattern, Stripe event types.
- **Acceptance generator**: template (Code 2) bắt buộc trong PR template — "3–6 measurable criteria trước khi implement".
- **Checkpoint policy**: payment/auth PR → human đọc *toàn bộ* diff, approve có lý do 1 dòng. Review time metric hiển thị trên dashboard.
- **Verify mở rộng**: thêm `npm run typecheck` + `gitleaks` pre-commit + integration test với Stripe test key (sandbox).

**Tuần 3–4 (mở rộng Ledger + User):**

- Template repo: `CLAUDE.md` mẫu + ESLint config + PR template.
- **Anti-cruft review**: mỗi sprint, sampling 20% PR chạy cruft-check prompt (Code 2 template 3) → quarterly cleanup.
- **Metric dashboard**: time-to-PR, review time p50, escape rate, AI comment adoption, reject rate.

**Tuần 5–8 (Infra + retrospective):**

- Mỗi squad retrospective 1 giờ: gì hoạt động, gì theater, gì cần đổi.
- **Reject rate** sau 2 tháng: từ ~2% lên **14%** — *tốt*: team bắt đầu reject thật, không approve blind.
- **Escape rate**: bug/PR từ 0.22 xuống **0.08** (−64%).
- **Time-to-PR**: p50 từ 14 giờ xuống **5 giờ** (với acceptance + verify bắt buộc, vẫn nhanh hơn baseline 24 giờ).
- **AI comment adoption**: từ 0% lên **71%** sau khi rubric + evidence bắt buộc.

**3 tháng sau — kết quả:**

- Bug rate production: ↓ 40% (từ 0.22/PR xuống 0.08/PR).
- Velocity *meaningful*: không phải số PR, mà story points hoàn thành + escape rate.
- **Không mất văn hóa review**: reject rate 14% cho thấy human vẫn owner.
- **Cultural risk đã chặn**: 1 senior định "AI làm hết, tôi approve 5 giây" → dashboard review_time flag → 1:1 → quay lại rubric.

**6 lessons chốt lại:**

1. **AI tăng throughput, không tăng accountability** — diff 620 dòng vẫn cần human đọc; 18 giây review = theater, không phải velocity.
2. **Context file là leverage lớn nhất** — 1 trang CLAUDE.md chuẩn hóa 12 engineers prompt quality; không có nó, junior prompt 10x worse.
3. **Acceptance measurable trước implement** — "fix bug" không có số/status = verify không có gì check.
4. **Verify = oracle độc独立** — test + typecheck + security scan, exit code thật; AI không được tự chốt pass.
5. **Reject rate tăng là tín hiệu tốt** — 2% → 14% nghĩa là checkpoint thật, không phải rubber-stamp.
6. **Metric dashboard chống theater** — review_time, escape rate, adoption rate; không đo = không biết đang theater hay thật.

<div class="callout success">
<div class="callout-title">Bài học lớn nhất</div>
<p><strong>AI-assisted development không phải "AI code, human approve" — nó là "AI tăng throughput, human giữ accountability qua checkpoint có friction, verify có oracle, và metric chứng minh". Bỏ qua checkpoint/verify/metric = vibe coding披着 AI外衣.</strong></p>
</div>

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

**Câu 1:** Trong agentic coding loop, tại sao phase VERIFY phải chạy sau IMPLEMENT và trước CHECKPOINT, không được nhảy cóc?

- A. Để AI có thời gian "suy nghĩ" thêm trước khi human review
- B. Vì verify (test/lint/typecheck với exit code thật) là oracle độc lập chứng minh code đúng, human checkpoint chỉ có ý nghĩa khi prior phases đã pass
- C. Vì human không đủ thời gian review nếu verify chạy cùng implement
- D. Để tiết kiệm token cho LLM

**Câu 2:** Khi nào comment của AI code review NÊN được tin cao nhất?

- A. "Tên biến này nên là `foo` thay vì `bar`"
- B. "Consider refactoring để cleaner"
- C. Race condition: `if (!exists) create()` không atomic, evidence: 2 request song song có thể tạo 2 record
- D. "Thêm comments cho code dễ đọc hơn"

**Câu 3:** "Human-in-the-loop theater" có triệu chứng nào dưới đây?

- A. Review time p50 = 18 giây cho PR 620 dòng, 100% approve
- B. Human reject 14% PR với lý do cụ thể
- C. Đòi hỏi evidence cho mỗi AI finding trước khi resolve
- D. Dashboard hiển thị review time + escape rate

**Câu 4:** Test-first với AI ("human viết test trước, AI implement") chống lại vòng luận quẩn nào?

- A. AI viết code, AI viết test cho code đó, test pass vì test mô tả code chứ không mô tả intent → bug ẩn ship
- B. AI viết test nhanh hơn human
- C. Human viết test chậm, AI viết code nhanh
- D. Test coverage tăng

**Câu 5:** Anti-pattern "AI-generated cruft" bao gồm các loại nào?

- A. Dead code, hallucinated API, tutorial artifact, overengineering
- B. Code chạy đúng nhưng hơi dài
- C. Test viết bằng Vitest thay vì Jest
- D. Biến đặt tên `data` thay vì `userData`

### 3 câu ngắn (trả lời 3–5 câu)

**Câu 6:** Giải thích tại sao context engineering (CLAUDE.md-style, lint rules) là leverage lớn hơn "prompt thật chi tiết" mỗi lần. Kể 3 layer context cho 1 repo payments và trade-off token cost vs hallucination.

**Câu 7:** Đội bạn bật AI review bot, adoption rate 0% — findings bị ignore 100%. Phân tích 3 lý do có thể nhất (rubric, evidence, ownership) và đề xuất fix cho mỗi lý do.

**Câu 8:** So sánh "AI tự viết test cho code AI vừa viết" vs "human viết test từ acceptance trước khi AI thấy code". Giải thích tại sao cái thứ nhất là vòng luận quẩn, và khi nào AI *được phép* viết test.

### 2 câu mở (phân tích)

**Câu 9:** Fintech team mandate "AI-first", mọi squad dùng Copilot. Tháng sau: PR size p50 620 lines, review time 18 giây, 100% approve, bug rate 0.22/PR. Bạn là staff engineer — audit trong 3 ngày, viết plan sửa theo squad (không mandate top-down), kèm metric chứng minh sau 2 tháng.

**Câu 10:** Công ty bạn có 3 task types: (a) CRUD internal tool, (b) payment webhook idempotent, (c) refactor legacy module 10k lines. Thiết kế workflow khác nhau cho mỗi type — acceptance criteria, verify depth, checkpoint friction, AI review policy — và giải thích tại sao 1 workflow cho cả 3 là sai.

### 1 câu tình huống (case study ngắn — tính điểm tổng hợp)

**Câu 11:** PR #482: AI generate 800 dòng cho "user avatar upload" — có hardcoded `const API_KEY = "sk-prod-..."`, function `validateSize` never called (dead code), `catch {}` swallowed upload error. CI xanh (test không cover edge case). Reviewer approve trong 12 giây. Production: secret leak + user upload 10MB bị nuốt lỗi im lặng. Phân tích root cause theo từng lớp (context? verify? checkpoint? anti-cruft?) và viết lại quy trình cho sprint sau — kèm 3 metric đo được.

---

## PART 13 — Flashcards (≥5)

<div class="flashcard">
<div class="q">Q1: 4 phase của agentic coding loop là gì, và tại sao verify phải độc独立 với implement?</div>
<div class="a">A1: Plan → Implement → Verify → Checkpoint. Verify chạy sau implement vì nó là oracle độc lập (test/lint/typecheck exit code thật) chứng minh code đúng — nếu AI tự chốt "đã xong" thì không có independent proof, human checkpoint approve trên niềm tin = theater.</div>
</div>

<div class="flashcard">
<div class="q">Q2: Context engineering cho repo gồm những layer nào? Trade-off context ngắn vs dài?</div>
<div class="a">A2: Layer 1 Global (CLAUDE.md/.cursorrules: standards, cấm X, luôn Y), Layer 2 Module (AGENTS.md per dir), Layer 3 Task (PR + diff), Layer 4 Mechanical (ESLint rules, 0 token). Ngắn = ít token, ít lost-in-the-middle nhưng dễ hallucinate convention; dài = đủ info nhưng tốn token, model quên middle. Quy tắc: global < 1 page, task-focused khi prompt.</div>
</div>

<div class="flashcard">
<div class="q">Q3: 5 loại AI review comment nên tin + 4 loại nên nghi?</div>
<div class="a">A3: Nên tin: logic bug (off-by-one, null), race condition (check-then-act), error handling (swallowed exception, missing timeout), security pattern (injection, secret leak), test gap (behavior đổi không update test). Nên nghi: thẩm mỹ cá nhân, comment chung chung, style đã có linter, domain knowledge không có trong repo (hallucinate docs).</div>
</div>

<div class="flashcard">
<div class="q">Q4: Human-in-the-loop theater — 3 triệu chứng + metric chẩn đoán?</div>
<div class="a">A4: Triệu chứng: review < 30s cho PR > 200 dòng, 100% approve 0 reject, checklist ký tên không đọc diff. Metric: review_time p50, reject_rate, escape_rate (bug/PR post-ship), AI_comment_adoption. Fix: friction có chủ đích (bắt buộc evidence + lý do approve), sampling audit 10% PR, dashboard metric.</div>
</div>

<div class="flashcard">
<div class="q">Q5: Tại sao "AI viết test cho code AI vừa viết" là vòng luận quẩn, và test-first chống lại thế nào?</div>
<div class="a">A5: AI viết code → AI viết test mô tả *code đó* → test pass vì test khớp implementation, không khớp *intent* → bug ẩn ship. Test-first: human viết test từ acceptance criteria *trước* khi AI thấy code → test = executable spec, AI implement để pass test thật, oracle độc lập.</div>
</div>

<div class="flashcard">
<div class="q">Q6: 6 anti-pattern AI-assisted development + 1 guardrail mỗi cái?</div>
<div class="a">A6: (1) Vibe coding production → task ≤ 1 PR + acceptance measurable + verify bắt buộc. (2) AI-generated cruft → cruft-check prompt + linter no-unused-vars + quarterly cleanup. (3) Prompt không acceptance → acceptance generator trước implement. (4) Review rubber-stamp → review_time metric + reject OK + sampling audit. (5) "AI nhanh" không đo → baseline before/after: time-to-PR, review time, bug rate. (6) Dependency AI không review → human đọc changelog/license/maintenance.</div>
</div>

<div class="flashcard">
<div class="q">Q7: Team adoption strategy — thứ tự từ pilot đến scale?</div>
<div class="a">A7: (1) Pilot 2–3 engineers volunteer, thu thập metric. (2) Guideline viết ra: prompt templates, context mẫu, anti-pattern list, checkpoint policy. (3) Template repo: CLAUDE.md + ESLint + PR template. (4) Metric dashboard: time-to-PR, review time, escape rate, AI adoption. (5) Mở rộng theo waves, retrospective mỗi wave. Không mandate all-at-once → backlash + theater.</div>
</div>

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

AI-assisted development workflow = **plan** (acceptance measurable, human sửa criteria) → **implement** (context đã engineer: CLAUDE.md + diff + test) → **verify** (test + lint + typecheck exit code thật, oracle độc lập) → **checkpoint** (human đọc diff + evidence, approve/reject, friction có chủ đích). Context engineering 4 layers (global/module/task/mechanical) chuẩn hóa prompt quality. AI review: tin 5 categories có evidence, nghi 4 categories. Test-first chống vòng luận quẩn. Chống theater bằng metric (review_time, reject_rate, escape_rate). 6 anti-pattern cần guardrail. Adoption: pilot → guideline → template → metric → waves.

### Completion checklist (localStorage)

- [ ] Giải thích được 4 phase + tại sao verify độc lập + checkpoint friction
- [ ] Viết được context file mẫu (CLAUDE.md) + 3 lint rule chặn AI slop
- [ ] Phân loại được 5 nên tin / 4 nên nghi AI review comment kèm evidence
- [ ] Thiết kế được test-first loop (human test trước, AI implement, oracle thật)
- [ ] Chẩn đoán được human-in-the-loop theater bằng 3 metric
- [ ] Liệt kê được 6 anti-pattern + guardrail mỗi cái
- [ ] Chạy được `ai_dev_workflow.ts` 3 scenarios + `prompt_templates.ts` 3 templates
- [ ] Hoàn thành Lab 1 (verify thật + security scan + metrics)
- [ ] Hoàn thành Lab 2 (diff thật + phân loại AI findings + so sánh human)
- [ ] Kể lại được case study fintech (18s review → rubric + metric → bug rate ↓ 40%)
- [ ] Trả lời được assessment 5+3+2+1 câu (tự chấm, không đáp án)

**Bài sau:** Durable Execution Engines — Temporal, Cadence, so với Saga tự implement.

---

<nav class="lesson-nav">
  <a href="lesson_79.html" class="prev">
    <div class="dir">← Bài trước</div>
    <div>LLM Evals &amp; Cost Engineering</div>
  </a>
  <a href="lesson_81.html" class="next">
    <div class="dir">Bài sau →</div>
    <div>Durable Execution Engines</div>
  </a>
</nav>
