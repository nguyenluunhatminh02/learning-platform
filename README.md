# AIBook Learning Platform

**Ultimate Software Engineering Mastery** — a free, self-paced, project-based
curriculum that takes you from mathematical foundations to shipping production
machine-learning systems: **7 stages · 81 lessons**.

## Quick start

No build step, no dependencies — it is a static site:

```bash
# Option A: open directly
open learning-platform/index.html

# Option B: serve locally (recommended, so lesson links resolve cleanly)
cd learning-platform
python3 -m http.server 8080
# then visit http://localhost:8080
```

## Curriculum

| Stage | Name | Lessons |
| ----- | ---- | ------- |
| 01 | CS Fundamentals | 5 |
| 02 | Java & TypeScript Mastery | 5 |
| 03 | API, Database, Caching & Messaging | 10 |
| 04 | Distributed Systems & Scalability | 9 |
| 05 | Microservices, Security & Patterns | 13 |
| 06 | Architecture & System Design | 7 |
| 07 | Principal: Leadership & Strategy | 4 |
| 08 | Infrastructure & DevOps (Bổ sung) | 12 |
| 08+ | Database Internals — PostgreSQL (B63-65, chain 63→64→65) | 3 |
| 08++ | InnoDB Internals (B66-68, chain 65→66→67→68) | 3 |
| 08+++ | Distributed Storage Internals (B69-71, chain 68→69→70→71) | 3 |
| 08++++ | Advanced Backend/Performance & Progressive Delivery/Multi-tenancy/FinOps/Search (B72-77, chain 71→72→73→74→75→76→77) | 6 |
| 08+++++ | AI Engineering & Durable Execution (B78-81, chain 77→78→79→80→81) | 4 |
| | **Total** | **81** |

**Note:** Stage 8 (B51-62) bổ sung các bài Infrastructure & DevOps (Docker, Kubernetes, CI/CD, Terraform, Secrets Management, Stream Processing, SRE) và các module mở rộng (OS/Linux, gRPC, TCP/TLS/DNS, Testing Strategies, Data Engineering) để lấp đầy gap giữa lý thuyết distributed systems và thực tế vận hành production. Module **Database Internals — PostgreSQL (B63-65)** đi sâu storage engine PostgreSQL: heap page/TOAST/vacuum → MVCC/concurrency/lock → WAL & recovery/replication, prerequisite chain **63→64→65**. Module **InnoDB Internals (B66-68)** đi sâu storage engine MySQL: Buffer Pool/page structure → MVCC/concurrency/lock → crash recovery/replication, prerequisite chain **65→66→67→68** (65 = PostgreSQL WAL & Recovery). Module **Distributed Storage Internals (B69-71)** đi sâu storage engine phân tán: LSM-tree/compaction/bloom filter → consistent hashing/replication/quorum → query engine/planner/executor, prerequisite chain **68→69→70→71** (68 = InnoDB Crash Recovery). Module **Advanced Backend/Performance & Progressive Delivery/Multi-tenancy/FinOps/Search (B72-77)** đi sâu advanced concurrency, performance engineering, progressive delivery (canary/feature flags/A/B testing), multi-tenancy & SaaS (isolation models, tenant fairness), FinOps & capacity planning (cost attribution, right-sizing), search systems internals (inverted index, ranking, relevance), prerequisite chain **71→72→73→74→75→76→77** (71 = Query Engine Internals). Module **AI Engineering & Durable Execution (B78-81)** đi sâu RAG production stack (ingestion, retrieval, ranking, evaluation), LLM evals & cost engineering (golden set, LLM-as-judge, token budget), AI-assisted development workflow (agent-driven coding, review gates, guardrails), durable execution engines (workflow orchestration, replay, exactly-once side effects), prerequisite chain **77→78→79→80→81** (77 = Search Systems Internals).

Every lesson follows three modules:

1. **Theory** — why it works, explained from first principles.
2. **Implementation** — build the algorithm from scratch before using the
   library version.
3. **Experiment** — every number in the text comes from a runnable script you
   can reproduce.

## Project structure

```
learning-platform/
├── index.html                  # Home: overview, progress dashboard,
│                               #   7-stage map, 81-lesson table (embedded JSON)
├── README.md                   # This file
├── CURRICULUM_AUDIT.md         # Audit report: gaps, mismatches, recommendations
├── curriculum/
│   ├── syllabus.md             # Detailed syllabus for all 81 lessons
│   ├── curriculum-map.md       # Prerequisite graph, timeline, tracks
│   └── curriculum.json         # Machine-readable curriculum (81 lessons)
├── lessons/
│   ├── stage-01/ … stage-08/   # One folder per stage, lesson HTML/MD goes here
│       └── lesson_NN.md        # Lesson content (Markdown source)
├── answers/
│   └── lesson_NN.md            # Answer keys for all 81 lessons (labs + assessments)
└── assets/
    ├── css/style.css           # Design system: tokens, dark mode, print, …
    └── js/main.js              # Theme, progress, copy buttons, TOC, nav
```

**Answer keys:** Thư mục `answers/` chứa đáp án chi tiết cho tất cả lab và assessment của 81 bài. Self-learner có thể tự chấm và hiểu trade-off bằng cách đọc answer key sau khi làm bài.

## Features

- **Dark mode** — follows `prefers-color-scheme` on first visit, toggle in the
  header, choice persisted in `localStorage` (`aibook:theme`). A CSS media-query
  fallback keeps dark mode working even with JavaScript disabled.
- **Progress tracking** — tick the checkbox next to any lesson; completion is
  stored per lesson in `localStorage` (`aibook:progress`) and shown in the
  dashboard as overall and per-stage bars. "Reset progress" clears it. No
  account required.
- **Copy-code buttons** — every `<pre><code>` block automatically gets a
  language label and a copy button.
- **Table of contents** — smooth scrolling with sticky-header offset, plus a
  scroll spy that highlights the active section.
- **Responsive, mobile-first** — single column on phones, grids from 640px up,
  collapsible navigation drawer.
- **Print-friendly** — navigation, buttons and chrome are stripped when
  printing; code blocks wrap instead of clipping.
- **Lesson navigation** — on lesson pages, `Alt+←` / `Alt+→` (or `[` / `]`)
  move between prev/next lessons.

## Adding a lesson

1. Create the HTML file in the matching stage folder, e.g.
   `lessons/stage-02/lesson-09-boosting.html`.
2. Add the lesson object to **both** the embedded JSON in `index.html`
   (`#curriculum-data`) and `curriculum/curriculum.json`:

   ```json
   {
     "id": "stage-02:lesson-09",
     "stage": "stage-02",
     "num": "2.9",
     "title": "Your Lesson Title",
     "href": "lessons/stage-02/lesson-09-boosting.html",
     "time": "50 min"
   }
   ```

3. Use the standard lesson skeleton (header, breadcrumbs, `.content-layout`
   with `.prose` + `.toc`, `.lesson-nav` prev/next) and load
   `assets/css/style.css` + `assets/js/main.js`.

The home page renders the stage cards, filter chips, progress-by-stage rows and
the full lesson table from that JSON — no other edits needed.

## Browser support

Modern evergreen browsers (Chrome, Firefox, Safari, Edge). Uses CSS custom
properties, `color-mix()`, `IntersectionObserver` and `localStorage`; graceful
degradation when any of these are unavailable.
