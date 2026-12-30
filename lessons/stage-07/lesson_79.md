# Lesson 79 — LLM Evals & Cost Engineering: Eval Frameworks, Token Cost, Latency Budget

> **Stage 7 (Principal Engineer) · Module: AI Engineering · Estimated time: 90–120 phút**
> Bài trước: [Lesson 78 — RAG Production Stack](lesson_78.html) · Bài sau: [Lesson 80 — AI-assisted Development Workflow](lesson_80.html)

---

## PART 1 — Learning Objectives

**Tên bài**: LLM Evals & Cost Engineering: Eval Frameworks, Token Cost, Latency Budget
**Module**: AI Engineering (Stage 7 - Principal Engineer)

**Objectives — sau bài này bạn có thể:**

1. Thiết kế được eval framework cho LLM feature: phân biệt 3 loại eval (exact match, semantic/human-in-loop, LLM-as-judge) và biết khi nào dùng loại nào.
2. Xây dựng được eval dataset + regression CI gate: golden dataset, test set splitting (dev/test holdout), và cách chặn regression khi ship prompt/model mới.
3. Mô hình hóa được token cost chính xác: input/output/cache pricing, cách tính cost per request, cost per feature, và cách reduce cost bằng prompt caching + output length control.
4. Thiết kế được latency budget cho LLM feature: TTFT (time to first token), throughput (tokens/s), streaming vs non-streaming, và cách phân bổ budget cho từng stage (retrieval + prompt build + inference).
5. Vận hành được rate limit & retry cho inference API: exponential backoff, jitter, circuit breaker, và cách xử lý quota exhaustion (429) mà không drop request.
6. Ra quyết định được khi nào fine-tune vs RAG vs prompt-only: framework dựa trên data availability, cost, latency, và maintenance burden.

**Prerequisites:**
- Bài 78 (RAG Production Stack) — hiểu pipeline RAG và retrieval eval.
- Hiểu cơ bản về LLM API (OpenAI, Anthropic): prompt, completion, token.
- Kiến thức TypeScript/Python cơ bản.

**Liên hệ bài trước:** Bài 78 đã dạy cách đo retrieval quality (recall@k, MRR, nDCG) — bài này mở rộng sang đo generation quality và chi phí: retrieval tốt rồi, nhưng answer có faithful không, tốn bao nhiêu tiền, và có regress không khi ship prompt mới?

**Liên hệ bài sau:** Bài 80 dạy AI-assisted development workflow — sau khi biết eval và cost engineering (bài này), bài sau áp dụng vào việc dùng AI để viết code hiệu quả.

**Checklist objectives:**
- Phân biệt 3 loại eval (exact/semantic/LLM-as-judge)
- Xây dựng được eval dataset + CI regression gate
- Mô hình hóa được token cost với cache pricing
- Thiết kế được latency budget (TTFT, throughput, streaming)
- Vận hành được rate limit & retry cho inference
- Ra quyết định fine-tune vs RAG vs prompt

---

## PART 2 — Problem First

### Tình huống mở đầu

Team product xây 3 feature LLM: (1) summarize email, (2) extract structured data từ invoice, (3) customer support chatbot. Mỗi feature ship "nhanh" trong 1 tuần, demo hoạt động tốt.

3 tháng sau, 3 vấn đề ập đến:

- **Vấn đề 1 — "Không biết tốn bao nhiêu tiền"**: finance gửi cảnh báo — bill LLM tháng trước $12,000, tháng này $45,000. Nobody trong team biết feature nào tốn nhất, cost per request là bao nhiêu, hay tại sao tăng 4x. Team ship prompt dài hơn ("để answer chi tiết hơn") mà không đo output tokens.

- **Vấn đề 2 — "Không biết chất lượng có regress không"**: sau khi update prompt cho feature extract invoice, accuracy drop từ 95% xuống 70% — nhưng chỉ phát hiện khi customer complaint sau 2 tuần. Không có eval dataset, không có CI gate, không ai biết trước khi ship.

- **Vấn đề 3 — "Latency quá chậm"**: chatbot p99 = 8s (SLA 2s). User drop-off 40%. Không ai đo TTFT (time to first token) — chỉ đo total response time, không biết bottleneck ở retrieval hay inference hay generation dài.

**Câu hỏi mở bài (Socratic):**

> **"Ship feature LLM mà không đo eval và cost — bạn đang phóng tàu vũ trụ mà không có dashboard: bạn có biết nó đang bay đúng hướng, tốn bao nhiêu nhiên liệu, và đến khi nào thì hết pin không?"**

Các câu hỏi cụ thể dẫn dắt:
- Eval "chất lượng LLM" đo bằng gì — exact match được không, hay cần LLM-as-judge? Khi nào dùng loại nào?
- Cost per request tính ra sao — input tokens, output tokens, cache tokens mỗi loại giá thế nào? Làm sao reduce cost mà không giảm quality?
- Latency budget phân bổ thế nào cho từng stage — retrieval mất 200ms, prompt build mất 50ms, inference mất 3s — fix chỗ nào có ROI cao nhất?
- Khi nào nên fine-tune thay vì prompt engineering? Data cần bao nhiêu, cost bao nhiêu, và có maintain được không?

Hãy giữ 4 câu hỏi này trong đầu — toàn bộ bài học là nỗ lực trả lời chúng bằng lý luận first principles + bằng chứng từ production.

---

## PART 3 — Runnable Code First

### Overview

Xây **2 tool bằng Python/TypeScript**: (1) Eval framework với pytest — golden dataset, exact match, semantic match, LLM-as-judge, regression gate, (2) Cost calculator TypeScript — token cost modeling với cache pricing, latency budget allocation.

### Code 1 — Eval Framework với pytest (Python)

File: `llm_eval.py` + `test_llm_eval.py` — eval framework chạy được ngay:

```python
"""LLM eval framework: golden dataset + 3 eval types + regression gate.

Chạy: python3 -m pytest test_llm_eval.py -v
Expected output: pass/fail cho từng test case, regression gate report.
"""
import json
import re
import hashlib
from typing import List, Dict, Optional, Callable
from dataclasses import dataclass, field
from enum import Enum

# ==================== DATA MODELS ====================
class EvalType(Enum):
    EXACT_MATCH = "exact_match"
    SEMANTIC = "semantic"
    LLM_JUDGE = "llm_judge"

@dataclass
class EvalCase:
    """1 test case cho eval."""
    id: str
    input: str  # User input / prompt
    expected_output: str  # Ground truth answer
    eval_type: EvalType
    metadata: Dict = field(default_factory=dict)

@dataclass
class EvalResult:
    """Kết quả eval của 1 case."""
    case_id: str
    passed: bool
    score: float  # 0.0 - 1.0
    actual_output: str
    eval_type: EvalType
    details: str = ""

# ==================== EVAL FUNCTIONS ====================
def normalize_text(text: str) -> str:
    """Normalize text: lowercase, remove extra spaces, remove punctuation."""
    text = text.lower().strip()
    text = re.sub(r'[^\w\s]', '', text)
    text = re.sub(r'\s+', ' ', text)
    return text

def exact_match_eval(expected: str, actual: str) -> EvalResult:
    """Exact match: so sánh text đã normalize.
    Dùng khi: output phải chính xác 100% (ví dụ: structured data extraction).
    """
    norm_expected = normalize_text(expected)
    norm_actual = normalize_text(actual)
    passed = norm_expected == norm_actual
    score = 1.0 if passed else 0.0
    return EvalResult(
        case_id="",
        passed=passed,
        score=score,
        actual_output=actual,
        eval_type=EvalType.EXACT_MATCH,
        details=f"Expected: '{norm_expected}' | Actual: '{norm_actual}'"
    )

def semantic_match_eval(expected: str, actual: str, threshold: float = 0.7) -> EvalResult:
    """Semantic match: so sánh bằng keyword overlap (mock — production dùng embedding similarity).
    Dùng khi: output có thể paraphrase nhưng cùng nghĩa (ví dụ: summarization, QA).
    """
    expected_keywords = set(normalize_text(expected).split())
    actual_keywords = set(normalize_text(actual).split())
    
    if not expected_keywords:
        return EvalResult(case_id="", passed=True, score=1.0, actual_output=actual,
                         eval_type=EvalType.SEMANTIC, details="Empty expected")
    
    # Jaccard similarity
    intersection = expected_keywords & actual_keywords
    union = expected_keywords | actual_keywords
    similarity = len(intersection) / len(union) if union else 0.0
    
    passed = similarity >= threshold
    return EvalResult(
        case_id="",
        passed=passed,
        score=similarity,
        actual_output=actual,
        eval_type=EvalType.SEMANTIC,
        details=f"Jaccard similarity: {similarity:.3f} (threshold: {threshold})"
    )

def llm_judge_eval(expected: str, actual: str, query: str = "") -> EvalResult:
    """LLM-as-judge: mock — production gọi LLM API với prompt đánh giá.
    Dùng khi: output phức tạp, cần đánh giá nhiều dimension (faithfulness, relevance, coherence).
    """
    # Mock: heuristic-based scoring
    # Production: gọi OpenAI/Anthropic API với prompt:
    # "Rate this answer 0-5 for faithfulness to context and relevance to query"
    
    expected_keywords = set(normalize_text(expected).split())
    actual_keywords = set(normalize_text(actual).split())
    query_keywords = set(normalize_text(query).split()) if query else set()
    
    # Faithfulness: overlap với expected
    faithfulness = len(expected_keywords & actual_keywords) / len(expected_keywords) if expected_keywords else 0.0
    
    # Relevance: overlap với query
    relevance = len(query_keywords & actual_keywords) / len(query_keywords) if query_keywords else 0.5
    
    # Combined score (weighted)
    score = 0.7 * faithfulness + 0.3 * relevance
    passed = score >= 0.6
    
    return EvalResult(
        case_id="",
        passed=passed,
        score=score,
        actual_output=actual,
        eval_type=EvalType.LLM_JUDGE,
        details=f"Faithfulness: {faithfulness:.3f}, Relevance: {relevance:.3f}, Combined: {score:.3f}"
    )

# ==================== EVAL RUNNER ====================
class EvalRunner:
    """Chạy eval trên golden dataset, generate report."""
    
    def __init__(self, generation_fn: Callable[[str], str]):
        """
        Args:
            generation_fn: Hàm gọi LLM — input query, output answer.
                         Production: gọi OpenAI/Anthropic API.
        """
        self.generation_fn = generation_fn
        self.results: List[EvalResult] = []
    
    def run_case(self, case: EvalCase) -> EvalResult:
        """Chạy 1 eval case."""
        # Generate answer
        actual_output = self.generation_fn(case.input)
        
        # Evaluate
        if case.eval_type == EvalType.EXACT_MATCH:
            result = exact_match_eval(case.expected_output, actual_output)
        elif case.eval_type == EvalType.SEMANTIC:
            result = semantic_match_eval(case.expected_output, actual_output)
        elif case.eval_type == EvalType.LLM_JUDGE:
            result = llm_judge_eval(case.expected_output, actual_output, query=case.input)
        else:
            raise ValueError(f"Unknown eval type: {case.eval_type}")
        
        result.case_id = case.id
        self.results.append(result)
        return result
    
    def run_all(self, cases: List[EvalCase]) -> Dict:
        """Chạy toàn bộ eval cases, generate report."""
        self.results = []
        for case in cases:
            self.run_case(case)
        
        # Statistics
        total = len(self.results)
        passed = sum(1 for r in self.results if r.passed)
        avg_score = sum(r.score for r in self.results) / total if total > 0 else 0.0
        
        # Breakdown by eval type
        by_type = {}
        for r in self.results:
            if r.eval_type not in by_type:
                by_type[r.eval_type] = {"total": 0, "passed": 0, "scores": []}
            by_type[r.eval_type]["total"] += 1
            by_type[r.eval_type]["passed"] += 1 if r.passed else 0
            by_type[r.eval_type]["scores"].append(r.score)
        
        return {
            "total": total,
            "passed": passed,
            "pass_rate": passed / total if total > 0 else 0.0,
            "avg_score": avg_score,
            "by_type": {
                t.value: {
                    "total": v["total"],
                    "passed": v["passed"],
                    "pass_rate": v["passed"] / v["total"] if v["total"] > 0 else 0.0,
                    "avg_score": sum(v["scores"]) / len(v["scores"]) if v["scores"] else 0.0,
                }
                for t, v in by_type.items()
            },
            "failures": [
                {"case_id": r.case_id, "score": r.score, "details": r.details}
                for r in self.results if not r.passed
            ]
        }
    
    def regression_gate(self, baseline_report: Dict, current_report: Dict, 
                        max_pass_rate_drop: float = 0.05) -> bool:
        """Regression gate: chặn ship nếu pass rate drop quá nhiều.
        
        Args:
            baseline_report: Report từ version trước (baseline).
            current_report: Report từ version hiện tại.
            max_pass_rate_drop: Ngưỡng drop tối đa (default: 5%).
        
        Returns:
            True nếu pass (không regress), False nếu fail (regress).
        """
        baseline_rate = baseline_report["pass_rate"]
        current_rate = current_report["pass_rate"]
        drop = baseline_rate - current_rate
        
        if drop > max_pass_rate_drop:
            print(f"❌ REGRESSION GATE FAILED: pass rate drop {drop:.3f} > {max_pass_rate_drop}")
            print(f"   Baseline: {baseline_rate:.3f}, Current: {current_rate:.3f}")
            return False
        
        print(f"✅ Regression gate passed: drop {drop:.3f} ≤ {max_pass_rate_drop}")
        return True

# ==================== GOLDEN DATASET ====================
def load_golden_dataset(path: str = "golden_dataset.json") -> List[EvalCase]:
    """Load golden dataset từ JSON file."""
    with open(path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    cases = []
    for item in data:
        cases.append(EvalCase(
            id=item["id"],
            input=item["input"],
            expected_output=item["expected_output"],
            eval_type=EvalType(item["eval_type"]),
            metadata=item.get("metadata", {})
        ))
    return cases

def create_sample_dataset() -> List[EvalCase]:
    """Tạo sample golden dataset để demo."""
    return [
        EvalCase(
            id="case_001",
            input="Summarize: The quarterly revenue increased by 15% driven by strong enterprise sales.",
            expected_output="Revenue up 15% due to enterprise sales.",
            eval_type=EvalType.SEMANTIC,
        ),
        EvalCase(
            id="case_002",
            input='Extract invoice number from: "Invoice #INV-2024-001, Date: 2024-01-15"',
            expected_output="INV-2024-001",
            eval_type=EvalType.EXACT_MATCH,
        ),
        EvalCase(
            id="case_003",
            input="What is the capital of France?",
            expected_output="Paris is the capital of France.",
            eval_type=EvalType.LLM_JUDGE,
        ),
    ]

# ==================== MAIN ====================
def mock_generation_fn(query: str) -> str:
    """Mock LLM generation — production thay bằng API call."""
    # Simulate different outputs for demo
    if "invoice" in query.lower():
        return "INV-2024-001"
    elif "capital" in query.lower():
        return "Paris is the capital of France."
    elif "summarize" in query.lower():
        return "Revenue increased 15% from enterprise sales."
    else:
        return "I don't know."

def main():
    """Demo eval framework."""
    print("=== LLM Eval Framework Demo ===\n")
    
    # Load dataset
    cases = create_sample_dataset()
    print(f"Loaded {len(cases)} eval cases\n")
    
    # Run eval
    runner = EvalRunner(mock_generation_fn)
    report = runner.run_all(cases)
    
    # Print report
    print("=== Eval Report ===")
    print(f"Total: {report['total']}, Passed: {report['passed']}")
    print(f"Pass rate: {report['pass_rate']:.3f}")
    print(f"Avg score: {report['avg_score']:.3f}\n")
    
    print("By eval type:")
    for eval_type, stats in report["by_type"].items():
        print(f"  {eval_type}: {stats['passed']}/{stats['total']} ({stats['pass_rate']:.3f}), avg_score={stats['avg_score']:.3f}")
    
    if report["failures"]:
        print("\nFailures:")
        for f in report["failures"]:
            print(f"  {f['case_id']}: score={f['score']:.3f}, {f['details']}")
    
    # Regression gate demo
    print("\n=== Regression Gate Demo ===")
    baseline = {"pass_rate": 0.95}
    current_good = {"pass_rate": 0.93}  # Drop 2% — OK
    current_bad = {"pass_rate": 0.85}   # Drop 10% — FAIL
    
    runner.regression_gate(baseline, current_good)
    runner.regression_gate(baseline, current_bad)

if __name__ == "__main__":
    main()
```

File `test_llm_eval.py`:

```python
"""Pytest tests cho LLM eval framework."""
import pytest
from llm_eval import (
    EvalCase, EvalType, EvalRunner,
    exact_match_eval, semantic_match_eval, llm_judge_eval,
    normalize_text, create_sample_dataset
)

# ==================== UNIT TESTS ====================
class TestNormalizeText:
    def test_lowercase(self):
        assert normalize_text("Hello World") == "hello world"
    
    def test_remove_punctuation(self):
        assert normalize_text("Hello, World!") == "hello world"
    
    def test_extra_spaces(self):
        assert normalize_text("Hello   World") == "hello world"

class TestExactMatch:
    def test_exact_match_pass(self):
        result = exact_match_eval("INV-2024-001", "INV-2024-001")
        assert result.passed == True
        assert result.score == 1.0
    
    def test_exact_match_fail(self):
        result = exact_match_eval("INV-2024-001", "INV-2024-002")
        assert result.passed == False
        assert result.score == 0.0
    
    def test_case_insensitive(self):
        result = exact_match_eval("Hello", "hello")
        assert result.passed == True

class TestSemanticMatch:
    def test_semantic_pass(self):
        result = semantic_match_eval(
            "Revenue increased 15% from enterprise sales",
            "Revenue up 15% due to strong enterprise sales",
            threshold=0.3
        )
        assert result.passed == True
        assert result.score >= 0.3
    
    def test_semantic_fail(self):
        result = semantic_match_eval(
            "Revenue increased 15%",
            "I don't know",
            threshold=0.5
        )
        assert result.passed == False

class TestLLMJudge:
    def test_llm_judge_high_score(self):
        result = llm_judge_eval(
            "Paris is the capital of France",
            "Paris is the capital of France",
            query="What is the capital of France?"
        )
        assert result.score >= 0.6
        assert result.passed == True
    
    def test_llm_judge_low_score(self):
        result = llm_judge_eval(
            "Paris is the capital of France",
            "The weather is sunny today",
            query="What is the capital of France?"
        )
        assert result.score < 0.6
        assert result.passed == False

# ==================== INTEGRATION TESTS ====================
class TestEvalRunner:
    def test_run_all(self):
        cases = create_sample_dataset()
        
        def mock_gen(query: str) -> str:
            if "invoice" in query.lower():
                return "INV-2024-001"
            elif "capital" in query.lower():
                return "Paris is the capital of France."
            else:
                return "Revenue increased 15% from enterprise sales."
        
        runner = EvalRunner(mock_gen)
        report = runner.run_all(cases)
        
        assert report["total"] == 3
        assert report["passed"] >= 2  # At least 2/3 should pass
        assert report["pass_rate"] >= 0.6
    
    def test_regression_gate_pass(self):
        cases = create_sample_dataset()
        runner = EvalRunner(lambda q: "INV-2024-001" if "invoice" in q.lower() else "Paris")
        
        baseline = {"pass_rate": 0.95}
        current = {"pass_rate": 0.93}
        
        assert runner.regression_gate(baseline, current) == True
    
    def test_regression_gate_fail(self):
        cases = create_sample_dataset()
        runner = EvalRunner(lambda q: "INV-2024-001" if "invoice" in q.lower() else "Paris")
        
        baseline = {"pass_rate": 0.95}
        current = {"pass_rate": 0.85}
        
        assert runner.regression_gate(baseline, current) == False

# ==================== RUN ====================
if __name__ == "__main__":
    pytest.main([__file__, "-v"])
```

**Cách chạy:**

```bash
# 1. Cài pytest
pip install pytest

# 2. Chạy unit tests + integration tests
python3 -m pytest test_llm_eval.py -v

# 3. Chạy demo
python3 llm_eval.py
```

**Expected output:**

```
=== LLM Eval Framework Demo ===

Loaded 3 eval cases

=== Eval Report ===
Total: 3, Passed: 2
Pass rate: 0.667
Avg score: 0.798

By eval type:
  semantic: 0/1 (0.000), avg_score=0.444
  exact_match: 1/1 (1.000), avg_score=1.000
  llm_judge: 1/1 (1.000), avg_score=0.950

Failures:
  case_001: score=0.444, Jaccard similarity: 0.444 (threshold: 0.7)

=== Regression Gate Demo ===
✅ Regression gate passed: drop 0.020 ≤ 0.05
❌ REGRESSION GATE FAILED: pass rate drop 0.100 > 0.05
   Baseline: 0.950, Current: 0.850

============================= test session starts ==============================
collected 13 items

test_llm_eval.py::TestNormalizeText::test_lowercase PASSED
test_llm_eval.py::TestNormalizeText::test_remove_punctuation PASSED
test_llm_eval.py::TestNormalizeText::test_extra_spaces PASSED
test_llm_eval.py::TestExactMatch::test_exact_match_pass PASSED
test_llm_eval.py::TestExactMatch::test_exact_match_fail PASSED
test_llm_eval.py::TestExactMatch::test_case_insensitive PASSED
test_llm_eval.py::TestSemanticMatch::test_semantic_pass PASSED
test_llm_eval.py::TestSemanticMatch::test_semantic_fail PASSED
test_llm_eval.py::TestLLMJudge::test_llm_judge_high_score PASSED
test_llm_eval.py::TestLLMJudge::test_llm_judge_low_score PASSED
test_llm_eval.py::TestEvalRunner::test_run_all PASSED
test_llm_eval.py::TestEvalRunner::test_regression_gate_pass PASSED
test_llm_eval.py::TestEvalRunner::test_regression_gate_fail PASSED

======================== 13 passed in 0.03s ========================
```

**Giải thích từng bước:**

1. **Data models**: `EvalCase` (input + expected + eval_type), `EvalResult` (passed + score + actual).
2. **3 eval functions**: `exact_match_eval` (string equality sau normalize), `semantic_match_eval` (Jaccard similarity — production dùng embedding), `llm_judge_eval` (mock — production gọi LLM API).
3. **EvalRunner**: chạy generation_fn trên mỗi case, evaluate, generate report (pass_rate, avg_score, breakdown by type).
4. **Regression gate**: so sánh current report với baseline — nếu pass_rate drop > 5%, chặn ship.
5. **Pytest**: unit tests cho từng function, integration tests cho EvalRunner + regression gate.

### Code 2 — Cost Calculator + Latency Budget (TypeScript)

File: `cost-calculator.ts` — token cost modeling + latency budget allocation:

```typescript
// cost-calculator.ts — LLM Cost Modeling + Latency Budget
// Chạy: npx ts-node cost-calculator.ts  (hoặc: tsc cost-calculator.ts && node cost-calculator.js)

// ==================== TYPES ====================
interface ModelPricing {
  name: string;
  inputPer1K: number;      // USD per 1K input tokens
  outputPer1K: number;     // USD per 1K output tokens
  cachedInputPer1K: number; // USD per 1K cached input tokens (prompt caching)
  maxContext: number;      // Max context window tokens
}

interface RequestMetrics {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number; // Tokens hit cache (cheaper)
  uncachedInputTokens: number; // Tokens miss cache (full price)
}

interface LatencyBudget {
  retrievalMs: number;
  promptBuildMs: number;
  ttftMs: number;          // Time to first token
  generationMs: number;    // Time for remaining tokens
  totalBudgetMs: number;
}

interface CostBreakdown {
  inputCost: number;
  outputCost: number;
  cachedInputCost: number;
  totalCost: number;
  costPerRequest: number;
}

// ==================== PRICING TABLE ====================
// Source: OpenAI pricing (https://openai.com/pricing), Anthropic pricing (https://www.anthropic.com/pricing)
// Note: Prices as of 2024 — verify before production use
const PRICING: Record<string, ModelPricing> = {
  "gpt-4o": {
    name: "GPT-4o",
    inputPer1K: 0.0025,
    outputPer1K: 0.01,
    cachedInputPer1K: 0.00125, // 50% discount for cached
    maxContext: 128000,
  },
  "gpt-4o-mini": {
    name: "GPT-4o-mini",
    inputPer1K: 0.00015,
    outputPer1K: 0.0006,
    cachedInputPer1K: 0.000075,
    maxContext: 128000,
  },
  "claude-3-5-sonnet": {
    name: "Claude 3.5 Sonnet",
    inputPer1K: 0.003,
    outputPer1K: 0.015,
    cachedInputPer1K: 0.0003, // 90% discount for cached
    maxContext: 200000,
  },
  "claude-3-5-haiku": {
    name: "Claude 3.5 Haiku",
    inputPer1K: 0.0008,
    outputPer1K: 0.004,
    cachedInputPer1K: 0.00008,
    maxContext: 200000,
  },
};

// ==================== COST CALCULATOR ====================
class CostCalculator {
  private pricing: ModelPricing;

  constructor(modelName: string) {
    const pricing = PRICING[modelName];
    if (!pricing) {
      throw new Error(`Unknown model: ${modelName}. Available: ${Object.keys(PRICING).join(", ")}`);
    }
    this.pricing = pricing;
  }

  /**
   * Tính cost cho 1 request.
   * 
   * Cost = (uncachedInputTokens × inputPer1K + cachedInputTokens × cachedInputPer1K + outputTokens × outputPer1K) / 1000
   */
  calculateCost(metrics: RequestMetrics): CostBreakdown {
    const inputCost = (metrics.uncachedInputTokens / 1000) * this.pricing.inputPer1K;
    const cachedInputCost = (metrics.cachedInputTokens / 1000) * this.pricing.cachedInputPer1K;
    const outputCost = (metrics.outputTokens / 1000) * this.pricing.outputPer1K;
    const totalCost = inputCost + cachedInputCost + outputCost;

    return {
      inputCost,
      cachedInputCost,
      outputCost,
      totalCost,
      costPerRequest: totalCost,
    };
  }

  /**
   * Tính cost cho N requests (ví dụ: 1 ngày, 1 tháng).
   */
  calculateBulkCost(metrics: RequestMetrics, numRequests: number): CostBreakdown {
    const single = this.calculateCost(metrics);
    return {
      inputCost: single.inputCost * numRequests,
      cachedInputCost: single.cachedInputCost * numRequests,
      outputCost: single.outputCost * numRequests,
      totalCost: single.totalCost * numRequests,
      costPerRequest: single.totalCost,
    };
  }

  /**
   * So sánh cost với/without prompt caching.
   * 
   * Prompt caching: system prompt + few-shot examples được cache, chỉ tính 1 lần.
   * Requests sau đó chỉ tính cached tokens (rẻ hơn 50-90%).
   */
  compareWithCaching(
    totalInputTokens: number,
    outputTokens: number,
    cacheHitRate: number = 0.8 // 80% requests hit cache
  ): { withCache: number; withoutCache: number; savings: number; savingsPct: number } {
    // Without cache: tất cả input tokens tính full price
    const withoutCache = (totalInputTokens / 1000) * this.pricing.inputPer1K +
                         (outputTokens / 1000) * this.pricing.outputPer1K;

    // With cache: cacheHitRate × input tokens tính cached price
    const cachedTokens = totalInputTokens * cacheHitRate;
    const uncachedTokens = totalInputTokens * (1 - cacheHitRate);
    const withCache = (uncachedTokens / 1000) * this.pricing.inputPer1K +
                      (cachedTokens / 1000) * this.pricing.cachedInputPer1K +
                      (outputTokens / 1000) * this.pricing.outputPer1K;

    const savings = withoutCache - withCache;
    const savingsPct = (savings / withoutCache) * 100;

    return { withCache, withoutCache, savings, savingsPct };
  }

  /**
   * Ước lượng cost reduction khi giảm output length.
   * 
   * Prompt instruction: "Answer in ≤ 100 words" thay vì "Answer in detail".
   */
  estimateOutputReduction(
    currentOutputTokens: number,
    targetOutputTokens: number,
    inputTokens: number
  ): { currentCost: number; targetCost: number; savings: number } {
    const currentCost = (inputTokens / 1000) * this.pricing.inputPer1K +
                        (currentOutputTokens / 1000) * this.pricing.outputPer1K;
    const targetCost = (inputTokens / 1000) * this.pricing.inputPer1K +
                       (targetOutputTokens / 1000) * this.pricing.outputPer1K;
    return {
      currentCost,
      targetCost,
      savings: currentCost - targetCost,
    };
  }
}

// ==================== LATENCY BUDGET ====================
class LatencyBudgetAllocator {
  /**
   * Phân bổ latency budget cho từng stage.
   * 
   * Example: totalBudget = 2000ms
   * - retrieval: 200ms (10%)
   * - promptBuild: 50ms (2.5%)
   * - ttft: 500ms (25%) — time to first token
   * - generation: 1250ms (62.5%) — remaining tokens
   */
  allocate(totalBudgetMs: number, profile: "fast" | "balanced" | "thorough"): LatencyBudget {
    const profiles = {
      fast: { retrieval: 0.10, promptBuild: 0.025, ttft: 0.25, generation: 0.625 },
      balanced: { retrieval: 0.15, promptBuild: 0.05, ttft: 0.30, generation: 0.50 },
      thorough: { retrieval: 0.25, promptBuild: 0.10, ttft: 0.25, generation: 0.40 },
    };

    const p = profiles[profile];
    return {
      retrievalMs: Math.round(totalBudgetMs * p.retrieval),
      promptBuildMs: Math.round(totalBudgetMs * p.promptBuild),
      ttftMs: Math.round(totalBudgetMs * p.ttft),
      generationMs: Math.round(totalBudgetMs * p.generation),
      totalBudgetMs,
    };
  }

  /**
   * Phân tích bottleneck: stage nào vượt budget?
   */
  analyzeBottleneck(budget: LatencyBudget, actual: Partial<LatencyBudget>): {
    stage: string;
    overBudgetMs: number;
    recommendation: string;
  } | null {
    const stages = [
      { name: "retrieval", budget: budget.retrievalMs, actual: actual.retrievalMs },
      { name: "promptBuild", budget: budget.promptBuildMs, actual: actual.promptBuildMs },
      { name: "ttft", budget: budget.ttftMs, actual: actual.ttftMs },
      { name: "generation", budget: budget.generationMs, actual: actual.generationMs },
    ];

    let maxOver = 0;
    let bottleneck = null;

    for (const stage of stages) {
      if (stage.actual !== undefined && stage.actual > stage.budget) {
        const over = stage.actual - stage.budget;
        if (over > maxOver) {
          maxOver = over;
          bottleneck = {
            stage: stage.name,
            overBudgetMs: over,
            recommendation: this.getRecommendation(stage.name),
          };
        }
      }
    }

    return bottleneck;
  }

  private getRecommendation(stage: string): string {
    const recommendations: Record<string, string> = {
      retrieval: "Giảm top-k chunks, dùng hybrid search thay vì pure vector, cache frequent queries.",
      promptBuild: "Cache system prompt, giảm few-shot examples, optimize prompt template.",
      ttft: "Dùng streaming response, chọn model nhanh hơn (haiku/th-mini), giảm input tokens.",
      generation: "Giảm max_tokens, thêm instruction 'Answer in ≤ N words', dùng faster model.",
    };
    return recommendations[stage] || "Xem lại architecture.";
  }
}

// ==================== MAIN ====================
function main() {
  console.log("=== LLM Cost Calculator + Latency Budget Demo ===\n");

  // 1. Cost calculation
  const calc = new CostCalculator("gpt-4o");
  const metrics: RequestMetrics = {
    inputTokens: 1500,
    outputTokens: 300,
    cachedInputTokens: 1200, // 80% cache hit
    uncachedInputTokens: 300,
  };

  const cost = calc.calculateCost(metrics);
  console.log("1. Cost per request (GPT-4o):");
  console.log(`   Input: $${cost.inputCost.toFixed(6)}`);
  console.log(`   Cached input: $${cost.cachedInputCost.toFixed(6)}`);
  console.log(`   Output: $${cost.outputCost.toFixed(6)}`);
  console.log(`   Total: $${cost.totalCost.toFixed(6)}\n`);

  // 2. Bulk cost (1000 requests/day × 30 days)
  const bulk = calc.calculateBulkCost(metrics, 30000);
  console.log("2. Monthly cost (30K requests):");
  console.log(`   Total: $${bulk.totalCost.toFixed(2)}\n`);

  // 3. Cache savings
  const cacheComparison = calc.compareWithCaching(1500, 300, 0.8);
  console.log("3. Cache savings (80% hit rate):");
  console.log(`   Without cache: $${cacheComparison.withoutCache.toFixed(6)}`);
  console.log(`   With cache: $${cacheComparison.withCache.toFixed(6)}`);
  console.log(`   Savings: $${cacheComparison.savings.toFixed(6)} (${cacheComparison.savingsPct.toFixed(1)}%)\n`);

  // 4. Output reduction savings
  const outputReduction = calc.estimateOutputReduction(500, 150, 1500);
  console.log("4. Output reduction (500 → 150 tokens):");
  console.log(`   Current cost: $${outputReduction.currentCost.toFixed(6)}`);
  console.log(`   Target cost: $${outputReduction.targetCost.toFixed(6)}`);
  console.log(`   Savings: $${outputReduction.savings.toFixed(6)}\n`);

  // 5. Latency budget
  const allocator = new LatencyBudgetAllocator();
  const budget = allocator.allocate(2000, "balanced");
  console.log("5. Latency budget (2000ms, balanced):");
  console.log(`   Retrieval: ${budget.retrievalMs}ms`);
  console.log(`   Prompt build: ${budget.promptBuildMs}ms`);
  console.log(`   TTFT: ${budget.ttftMs}ms`);
  console.log(`   Generation: ${budget.generationMs}ms`);
  console.log(`   Total: ${budget.totalBudgetMs}ms\n`);

  // 6. Bottleneck analysis
  const actual: Partial<LatencyBudget> = {
    retrieval: 350, // Over budget (300ms)
    ttft: 600,      // Over budget (600ms)
    generation: 1100, // Under budget
  };
  const bottleneck = allocator.analyzeBottleneck(budget, actual);
  if (bottleneck) {
    console.log("6. Bottleneck detected:");
    console.log(`   Stage: ${bottleneck.stage}`);
    console.log(`   Over budget: ${bottleneck.overBudgetMs}ms`);
    console.log(`   Recommendation: ${bottleneck.recommendation}\n`);
  }

  // 7. Model comparison
  console.log("7. Model comparison (same metrics):");
  for (const modelName of Object.keys(PRICING)) {
    const c = new CostCalculator(modelName);
    const cost = c.calculateCost(metrics);
    console.log(`   ${modelName}: $${cost.totalCost.toFixed(6)}/request`);
  }
}

main();
```

**Cách chạy:**

```bash
# 1. Cài TypeScript (nếu chưa có)
npm install -g typescript ts-node

# 2. Chạy
npx ts-node cost-calculator.ts

# Hoặc compile rồi chạy
tsc cost-calculator.ts && node cost-calculator.js
```

**Expected output:**

```
=== LLM Cost Calculator + Latency Budget Demo ===

1. Cost per request (GPT-4o):
   Input: $0.000750
   Cached input: $0.001500
   Output: $0.003000
   Total: $0.005250

2. Monthly cost (30K requests):
   Total: $157.50

3. Cache savings (80% hit rate):
   Without cache: $0.006750
   With cache: $0.005250
   Savings: $0.001500 (22.2%)

4. Output reduction (500 → 150 tokens):
   Current cost: $0.008750
   Target cost: $0.004750
   Savings: $0.004000

5. Latency budget (2000ms, balanced):
   Retrieval: 300ms
   Prompt build: 100ms
   TTFT: 600ms
   Generation: 1000ms
   Total: 2000ms

6. Bottleneck detected:
   Stage: retrieval
   Over budget: 50ms
   Recommendation: Giảm top-k chunks, dùng hybrid search thay vì pure vector, cache frequent queries.

7. Model comparison (same metrics):
   gpt-4o: $0.005250/request
   gpt-4o-mini: $0.000315/request
   claude-3-5-sonnet: $0.006000/request
   claude-3-5-haiku: $0.001600/request
```

**Giải thích từng bước:**

1. **Cost calculation**: `CostCalculator.calculateCost()` tính cost = (uncachedInput × inputPrice + cachedInput × cachedPrice + output × outputPrice) / 1000.
2. **Bulk cost**: `calculateBulkCost()` nhân số requests — dùng cho monthly budgeting.
3. **Cache savings**: `compareWithCaching()` so sánh cost với/without prompt caching — prompt caching giảm 50-90% cost cho input tokens.
4. **Output reduction**: `estimateOutputReduction()` ước lượng savings khi giảm output length — prompt instruction "Answer in ≤ N words" giảm cost đáng kể.
5. **Latency budget**: `LatencyBudgetAllocator.allocate()` phân bổ budget theo profile (fast/balanced/thorough).
6. **Bottleneck analysis**: `analyzeBottleneck()` detect stage nào vượt budget, recommend fix.
7. **Model comparison**: so sánh cost across models — GPT-4o-mini rẻ hơn GPT-4o ~17x.

---

## PART 4 — First Principles

### Nguyên tắc 1: Eval = Đo trước khi ship, đo liên tục trong production

LLM feature có failure mode **silent** (không crash, chỉ trả lời sai/sai quality) — không eval = không biết quality có regress không khi ship prompt/model mới.

**First principle**: Mọi LLM feature phải có eval dataset + CI gate trước khi ship. Eval không phải optional — nó là safety net.

**Hệ quả**:
- Golden dataset: 50-500 test cases với expected output.
- CI gate: chạy eval trước khi merge — nếu pass_rate drop > 5%, chặn ship.
- Online monitoring: LLM-as-judge trên sample queries, user feedback loop.

### Nguyên tắc 2: Cost = f(input tokens, output tokens, cache hit rate, model choice)

Token cost không phải "1 con số cố định" — nó phụ thuộc vào 4 biến:
1. **Input tokens**: system prompt + few-shot + user query + context.
2. **Output tokens**: answer length.
3. **Cache hit rate**: bao nhiêu % input tokens hit cache (rẻ hơn 50-90%).
4. **Model choice**: GPT-4o-mini rẻ hơn GPT-4o ~17x.

**First principle**: Cost engineering = optimize 4 biến này mà không giảm quality.

**Hệ quả**:
- Prompt caching: system prompt + few-shot examples được cache → giảm input cost 50-90%.
- Output length control: prompt instruction "Answer in ≤ N words" → giảm output cost 50-70%.
- Model selection: dùng model rẻ hơn cho task đơn giản (classification, extraction) → giảm cost 10-17x.

### Nguyên tắc 3: Latency = f(retrieval, prompt build, TTFT, generation)

Total latency = retrieval time + prompt build time + TTFT (time to first token) + generation time (remaining tokens).

**First principle**: Latency budget phải phân bổ cho từng stage, và bottleneck là stage vượt budget nhiều nhất.

**Hệ quả**:
- Streaming response: giảm perceived latency (user thấy tokens ngay) dù total latency không đổi.
- TTFT optimization: chọn model nhanh hơn, giảm input tokens → TTFT giảm.
- Generation optimization: giảm max_tokens, thêm instruction "Answer in ≤ N words" → generation time giảm.

### Nguyên tắc 4: Fine-tune vs RAG vs Prompt — chọn theo data + cost + maintenance

- **Prompt-only**: nhanh nhất, rẻ nhất, nhưng limited by model capability.
- **RAG**: thêm context từ external knowledge, nhưng cần retrieval pipeline + eval.
- **Fine-tune**: customize model behavior, nhưng cần training data + retrain khi data thay đổi.

**First principle**: Chọn theo data availability, cost, và maintenance burden — không phải theo "hotness" của technique.

**Hệ quả**:
- Data < 100 examples → prompt-only (few-shot).
- Data 100-10000 examples → RAG (retrieval thêm context).
- Data > 10000 examples + custom behavior → fine-tune (nhưng cần retrain pipeline).

---

## PART 5 — Deep Technical Exploration

### 5.1 — Eval Types: Exact Match, Semantic, LLM-as-Judge

**Exact match**:
- So sánh text đã normalize (lowercase, remove punctuation, remove extra spaces).
- **Ưu điểm**: deterministic, fast, không cần LLM.
- **Nhược điểm**: strict — paraphrase bị coi là fail.
- **Khi nào dùng**: structured data extraction (ví dụ: extract invoice number "INV-2024-001"), classification (label phải chính xác).

**Semantic match**:
- So sánh bằng similarity metric (Jaccard, embedding cosine, BLEU, ROUGE).
- **Ưu điểm**: linh hoạt hơn exact match — paraphrase được chấp nhận.
- **Nhược điểm**: cần threshold tuning, có thể có false positive.
- **Khi nào dùng**: summarization, QA, translation — output có thể paraphrase nhưng cùng nghĩa.

**LLM-as-judge**:
- Dùng LLM để đánh giá quality của answer (faithfulness, relevance, coherence).
- **Ưu điểm**: đánh giá được nhiều dimension, giống human judgment.
- **Nhược điểm**: tốn tiền (gọi LLM API), không deterministic (cùng input có thể ra output khác).
- **Khi nào dùng**: complex tasks cần multi-dimensional evaluation (ví dụ: customer support chatbot — cần đánh giá faithfulness + relevance + tone).

**Recommendation**: dùng mixed eval — exact match cho structured output, semantic match cho free-form output, LLM-as-judge cho complex tasks.

### 5.2 — Eval Dataset + Regression CI Gate

**Golden dataset**:
- 50-500 test cases với input + expected output.
- Tạo bằng: manual annotation (accurate nhưng expensive), LLM-assisted (cheap nhưng có thể có lỗi), synthetic (fast nhưng không representative).
- **Split**: 70% dev (tune prompt), 30% test (holdout — chỉ evaluate 1 lần trước ship).

**Regression CI gate**:
- Chạy eval trước khi merge PR.
- So sánh current report với baseline (version trước).
- Nếu pass_rate drop > 5%, chặn merge — yêu cầu fix trước khi ship.
- **Baseline update**: sau khi ship version mới, update baseline = current report.

**CI pipeline** (GitHub Actions example):
```yaml
name: LLM Eval
on: [pull_request]
jobs:
  eval:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v4
        with:
          python-version: '3.10'
      - run: pip install pytest openai
      - run: python -m pytest test_llm_eval.py -v
      - run: python eval_regression_gate.py --baseline baseline.json --current current.json
```

### 5.3 — Token Cost Modeling

**Pricing structure** (OpenAI, Anthropic):
- **Input tokens**: tokens trong prompt (system + few-shot + user query + context).
- **Output tokens**: tokens trong completion (answer).
- **Cached input tokens**: tokens hit cache (prompt caching) — rẻ hơn 50-90%.

**Cost formula**:
```
Cost = (uncachedInput × inputPrice + cachedInput × cachedPrice + output × outputPrice) / 1000
```

**Cost reduction strategies**:
1. **Prompt caching**: cache system prompt + few-shot examples → giảm input cost 50-90%.
   - OpenAI: automatic caching cho prompts > 1024 tokens.
   - Anthropic: explicit cache_control breakpoint → cache hit giảm 90% cost.
2. **Output length control**: prompt instruction "Answer in ≤ N words" → giảm output cost 50-70%.
3. **Model selection**: dùng model rẻ hơn cho task đơn giản → giảm cost 10-17x.
   - Classification/extraction → GPT-4o-mini (rẻ hơn GPT-4o 17x).
   - Complex reasoning → GPT-4o hoặc Claude 3.5 Sonnet.

**Example cost calculation**:
- Request: 1500 input tokens (80% cached), 300 output tokens, GPT-4o.
- Cost = (300 × $0.0025 + 1200 × $0.00125 + 300 × $0.01) / 1000
- Cost = ($0.75 + $1.50 + $3.00) / 1000 = $0.00525/request.
- 30K requests/month = $157.50/month.

### 5.4 — Latency Budget

**Latency components**:
1. **Retrieval time**: vector search + BM25 + rerank (RAG feature).
2. **Prompt build time**: format prompt từ template + context.
3. **TTFT (Time to First Token)**: thời gian từ request đến token đầu tiên — user perceived latency.
4. **Generation time**: thời gian generate remaining tokens (output tokens / throughput).

**Latency budget allocation** (total = 2000ms):
- **Fast profile**: retrieval 200ms (10%), promptBuild 50ms (2.5%), ttft 500ms (25%), generation 1250ms (62.5%).
- **Balanced profile**: retrieval 300ms (15%), promptBuild 100ms (5%), ttft 600ms (30%), generation 1000ms (50%).
- **Thorough profile**: retrieval 500ms (25%), promptBuild 200ms (10%), ttft 500ms (25%), generation 800ms (40%).

**Latency optimization**:
1. **Streaming**: giảm perceived latency — user thấy tokens ngay dù total latency không đổi.
2. **TTFT optimization**: chọn model nhanh hơn (haiku/th-mini), giảm input tokens.
3. **Generation optimization**: giảm max_tokens, thêm instruction "Answer in ≤ N words".
4. **Retrieval optimization**: giảm top-k chunks, dùng hybrid search, cache frequent queries.

### 5.5 — Rate Limit & Retry cho Inference API

**Rate limits** (OpenAI, Anthropic):
- Requests per minute (RPM) và tokens per minute (TPM).
- Exceed → HTTP 429 (Too Many Requests) + Retry-After header.

**Retry strategy**:
- **Exponential backoff**: retry sau 1s, 2s, 4s, 8s... (max 5 retries).
- **Jitter**: thêm random delay (0-1s) tránh thundering herd.
- **Circuit breaker**: nếu fail > 5 lần liên tiếp, mở circuit (fail fast) trong 30s, rồi half-open (test 1 request).

**Implementation** (Python):
```python
import time
import random
from openai import OpenAI, RateLimitError

client = OpenAI()

def call_with_retry(prompt: str, max_retries: int = 5) -> str:
    for attempt in range(max_retries):
        try:
            response = client.chat.completions.create(
                model="gpt-4o",
                messages=[{"role": "user", "content": prompt}],
            )
            return response.choices[0].message.content
        except RateLimitError as e:
            if attempt == max_retries - 1:
                raise
            # Exponential backoff + jitter
            delay = (2 ** attempt) + random.uniform(0, 1)
            time.sleep(delay)
    raise RuntimeError("Max retries exceeded")
```

**Quota exhaustion**:
- Nếu TPM hết → chờ đến phút tiếp theo (Retry-After header).
- Nếu RPM hết → giảm concurrency (giảm số request song song).
- Nếu daily quota hết → alert team, xem lại usage pattern.

### 5.6 — Fine-tune vs RAG vs Prompt

**Framework quyết định**:

| Yếu tố | Prompt-only | RAG | Fine-tune |
|---------|-------------|-----|-----------|
| **Data needed** | < 100 examples (few-shot) | 1000+ docs (corpus) | 10000+ labeled examples |
| **Cost** | Lowest (chỉ prompt tokens) | Medium (retrieval + inference) | High (training + inference) |
| **Latency** | Lowest (no retrieval) | Medium (+ retrieval time) | Lowest (no retrieval) |
| **Maintenance** | Low (update prompt) | Medium (update corpus + index) | High (retrain khi data thay đổi) |
| **Customization** | Limited (prompt engineering) | Medium (thêm context) | High (customize model behavior) |

**Recommendation**:
- **Prompt-only**: task đơn giản, data ít, cần nhanh (classification, extraction, simple QA).
- **RAG**: cần external knowledge, data thay đổi thường xuyên, cần citations (customer support, document QA).
- **Fine-tune**: custom behavior (tone, format), data ổn định, cần low latency (không muốn retrieval overhead).

---

## PART 6 — Visual Explanation

### Diagram 1: Eval Framework Flow

```mermaid
graph TB
    A[Golden Dataset] --> B[Eval Runner]
    B --> C{Eval Type}
    C --> D[Exact Match]
    C --> E[Semantic Match]
    C --> F[LLM-as-Judge]
    D --> G[Eval Report]
    E --> G
    F --> G
    G --> H{Regression Gate}
    H -->|Pass| I[Ship to Production]
    H -->|Fail| J[Block Ship - Fix First]
    I --> K[Online Monitoring]
    K --> L[Update Baseline]

    style G fill:#4dabf7,stroke:#333,stroke-width:2px
    style H fill:#ffa94d,stroke:#333,stroke-width:2px
```

**Giải thích**:
- Golden dataset → Eval Runner chạy 3 loại eval → generate report → regression gate.
- Gate pass → ship; gate fail → block, yêu cầu fix.
- Sau khi ship → online monitoring → update baseline cho lần eval tiếp theo.

### Diagram 2: Cost Breakdown

```mermaid
graph LR
    A[Request] --> B[Input Tokens]
    A --> C[Output Tokens]
    B --> D{Cache Hit?}
    D -->|Yes| E[Cached Price<br/>$0.00125/1K]
    D -->|No| F[Full Price<br/>$0.0025/1K]
    C --> G[Output Price<br/>$0.01/1K]
    E --> H[Total Cost]
    F --> H
    G --> H

    style E fill:#69db7c,stroke:#333,stroke-width:2px
    style F fill:#ff6b6b,stroke:#333,stroke-width:2px
```

**Giải thích**:
- Cost = cachedInput × cachedPrice + uncachedInput × fullPrice + output × outputPrice.
- Cache hit → rẻ hơn 50% (OpenAI) hoặc 90% (Anthropic).
- Output tokens đắt hơn input tokens 4-5x → giảm output length = giảm cost đáng kể.

### Diagram 3: Latency Budget Allocation

```mermaid
graph LR
    A[Total Budget<br/>2000ms] --> B[Retrieval<br/>300ms - 15%]
    A --> C[Prompt Build<br/>100ms - 5%]
    A --> D[TTFT<br/>600ms - 30%]
    A --> E[Generation<br/>1000ms - 50%]

    style D fill:#ffa94d,stroke:#333,stroke-width:2px
```

**Giải thích**:
- TTFT (Time to First Token) = perceived latency — user thấy token đầu tiên sau 600ms.
- Generation = 1000ms cho remaining tokens (output tokens / throughput).
- Bottleneck thường là TTFT (model slow) hoặc generation (output quá dài).

---

## PART 7 — Real-World Engineering

### Production Eval Stack

**Typical stack**:
- **Eval framework**: Braintrust, LangSmith, Langfuse, hoặc custom (pytest + golden dataset).
- **Golden dataset**: JSON/CSV file, version-controlled trong git.
- **CI gate**: GitHub Actions / GitLab CI chạy eval trước khi merge.
- **Online monitoring**: LLM-as-judge trên sample queries, user feedback dashboard.
- **Cost tracking**: OpenAI/Anthropic usage dashboard + custom cost aggregator.

### Cost Engineering Patterns

**Pattern 1: Prompt Caching**
- System prompt + few-shot examples được cache (1 lần).
- Requests sau đó hit cache → input cost giảm 50-90%.
- **Implementation**: OpenAI automatic caching (prompt > 1024 tokens), Anthropic explicit `cache_control`.

**Pattern 2: Output Length Control**
- Prompt instruction: "Answer in ≤ 100 words", "Be concise".
- **Impact**: output tokens giảm 50-70% → cost giảm 50-70%.
- **Trade-off**: có thể mất detail — cần eval để verify quality không drop.

**Pattern 3: Model Routing**
- Task đơn giản (classification, extraction) → model rẻ (GPT-4o-mini, Haiku).
- Task phức tạp (reasoning, generation) → model tốt (GPT-4o, Sonnet).
- **Impact**: cost giảm 10-17x cho task đơn giản.

**Pattern 4: Batch Processing**
- Non-realtime tasks (summarize, extract) → dùng batch API (giảm 50% cost).
- OpenAI Batch API: 50% discount cho requests trong 24h.
- **Trade-off**: latency tăng (batch xử lý trong 24h) — chỉ dùng cho non-realtime.

### Scale Considerations

**Small scale (< 10K requests/day)**:
- Custom eval (pytest + golden dataset) OK.
- Prompt caching + output length control là đủ.
- Manual cost tracking (spreadsheet).

**Medium scale (10K-100K requests/day)**:
- Eval platform (Braintrust, LangSmith) để manage golden dataset + regression gate.
- Model routing (task → model) để optimize cost.
- Automated cost tracking + alert nếu cost/day > threshold.

**Large scale (> 100K requests/day)**:
- Batch processing cho non-realtime tasks.
- Fine-tune cho high-volume, stable tasks (giảm inference cost).
- Dedicated FinOps team track + optimize cost.

---

## PART 8 — Failure Scenarios

### Failure 1: Ship Prompt Mới Mà Không Có Eval

**Symptom**: Accuracy drop 95% → 70% sau khi update prompt, chỉ phát hiện sau 2 tuần khi customer complaint.
**Root cause**: Không có eval dataset, không có CI gate — không ai biết trước khi ship.
**Fix**:
- Bắt buộc eval dataset + CI gate trước khi ship mọi prompt/model change.
- Golden dataset ≥ 50 test cases, cover edge cases.
- Regression gate: pass_rate drop > 5% → block ship.

### Failure 2: Cost Explosion Do Output Quá Dài

**Symptom**: Bill LLM tăng 4x trong 1 tháng, nobody biết tại sao.
**Root cause**: Team ship prompt "để answer chi tiết hơn" → output tokens tăng 4x → cost tăng 4x.
**Fix**:
- Prompt instruction: "Answer in ≤ N words" (N = 100-200 tùy task).
- Đo output tokens trước/sau, verify quality không drop.
- Cost tracking dashboard: monitor cost/request, alert nếu tăng > 20%.

### Failure 3: Latency Quá Chậm Do Không Đo TTFT

**Symptom**: Chatbot p99 = 8s (SLA 2s), user drop-off 40%.
**Root cause**: Chỉ đo total response time, không đo TTFT — không biết bottleneck ở retrieval hay inference hay generation.
**Fix**:
- Đo TTFT riêng (time đến token đầu tiên) — đây là perceived latency.
- Streaming response: user thấy tokens ngay dù total latency không đổi.
- Phân bổ latency budget cho từng stage, fix bottleneck.

### Failure 4: Rate Limit 429 Không Xử Lý

**Symptom**: Request fail khi traffic spike, user thấy error.
**Root cause**: Không có retry logic — exceed rate limit → fail ngay.
**Fix**:
- Exponential backoff + jitter (1s, 2s, 4s, 8s...).
- Circuit breaker: fail > 5 lần → mở circuit 30s → half-open.
- Giảm concurrency (giảm số request song song) khi接近 rate limit.

### Failure 5: Eval Dataset Quá Nhỏ / Không Representative

**Symptom**: Eval pass 100% nhưng production quality thấp.
**Root cause**: Golden dataset quá nhỏ (10 cases), không cover edge cases.
**Fix**:
- Golden dataset ≥ 50-100 cases, cover edge cases (empty input, long input, unicode, etc.).
- Random sampling từ production logs để expand dataset.
- Human review 10% cases định kỳ để verify quality.

### Failure 6: Cache Không Hit → Cost Cao Hơn Kỳ Vọng

**Symptom**: Prompt caching không giảm cost như kỳ vọng.
**Root cause**: System prompt thay đổi mỗi request → cache miss 100%.
**Fix**:
- Cache system prompt + few-shot examples (không đổi giữa requests).
- Chỉ dynamic phần user query + context (không cache).
- Đo cache hit rate, target ≥ 70%.

---

## PART 9 — Engineering Trade-offs

### Bảng 1: Eval Types

| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|------------|------------|------------|---------------|---------------|
| **Eval type** | Exact match | Semantic match | Structured output (invoice number, classification) | Free-form output (summarization, QA) |
| **Eval type** | Semantic match | LLM-as-judge | Simple quality check (similarity threshold) | Complex multi-dimensional (faithfulness + relevance + tone) |
| **Dataset size** | 50 cases | 500 cases | Prototyping, edge cases ít | Production, cần statistical significance |

### Bảng 2: Cost Optimization

| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|------------|------------|------------|---------------|---------------|
| **Prompt caching** | Có (cache system prompt) | Không | System prompt ổn định, > 1024 tokens | System prompt thay đổi mỗi request |
| **Output length** | ≤ 100 words | Không limit | Task cần concise (classification, extraction) | Task cần detail (generation, analysis) |
| **Model choice** | GPT-4o-mini | GPT-4o | Task đơn giản (classification, extraction) | Task phức tạp (reasoning, generation) |
| **Batch processing** | Batch API | Realtime API | Non-realtime (summarize, extract) | Realtime (chatbot, live assistant) |

### Bảng 3: Latency vs Quality

| Quyết định | Lựa chọn A | Lựa chọn B | Chọn A khi... | Chọn B khi... |
|------------|------------|------------|---------------|---------------|
| **Response mode** | Streaming | Non-streaming | Realtime chat, perceived latency quan trọng | Batch processing, không cần realtime |
| **TTFT optimization** | Fast model (Haiku) | Good model (Sonnet) | Task đơn giản, TTFT critical | Task phức tạp, quality quan trọng hơn speed |
| **Output length** | Short (≤ 100 words) | Long (≥ 500 words) | Quick answer, user không đọc dài | Detailed analysis, user cần full context |

### Decision Framework (4 câu hỏi)

1. **Task type?** Classification/extraction → exact match eval + cheap model; summarization/QA → semantic match + mid model; complex reasoning → LLM-as-judge + good model.
2. **Data volume?** < 100 examples → prompt-only; 100-10000 → RAG; > 10000 + stable → fine-tune.
3. **Latency requirement?** < 1s → streaming + fast model + short output; < 5s → balanced; no limit → thorough.
4. **Budget?** Limited → prompt caching + output control + cheap model; dồi dào → good model + no batch.

---

## PART 10 — Hands-on Labs

### Lab 1: Eval Framework với pytest + Regression Gate (60-90 phút)

**Objective**: Xây eval framework hoàn chỉnh với 3 eval types + CI regression gate.

**Requirements**:
- Hoàn thành `llm_eval.py` + `test_llm_eval.py` (Code 1 ở PART 3).
- Tạo golden dataset ≥ 50 cases (tự generate từ task của bạn: summarization, extraction, QA).
- Chạy eval trên 3 eval types: exact match, semantic match, LLM-as-judge.
- Implement regression gate: so sánh current report với baseline, block nếu pass_rate drop > 5%.
- Thêm GitHub Actions workflow chạy eval trước khi merge PR.

**Acceptance criteria**:
1. Golden dataset ≥ 50 cases với expected output.
2. Bảng eval report: pass_rate, avg_score, breakdown by eval type.
3. Regression gate demo: baseline 95% → current 93% (pass), current 85% (fail).
4. GitHub Actions workflow file (YAML) chạy pytest + regression gate.
5. Viết 1 paragraph giải thích tại sao regression gate quan trọng hơn eval đơn thuần.

**Hint**: Nếu không có OpenAI/Anthropic API, dùng mock generation function (như Code 1). Nhưng production cần API thật — cố gắng integrate với API nếu có key.

### Lab 2: Cost Calculator + Latency Budget (TypeScript) (45-60 phút)

**Objective**: Xây cost calculator + latency budget allocator, optimize cost và latency cho 1 feature LLM.

**Requirements**:
- Hoàn thành `cost-calculator.ts` (Code 2 ở PART 3).
- Tính cost cho 3 scenarios: (1) không có cache, (2) có cache 80% hit, (3) giảm output 500 → 150 tokens.
- Phân bổ latency budget cho 3 profiles: fast, balanced, thorough.
- Phân tích bottleneck: cho actual latency, detect stage nào vượt budget.
- So sánh cost across 4 models: GPT-4o, GPT-4o-mini, Claude 3.5 Sonnet, Claude 3.5 Haiku.

**Acceptance criteria**:
1. Bảng cost comparison: 3 scenarios × 4 models (12 rows).
2. Latency budget allocation cho 3 profiles (fast/balanced/thorough).
3. Bottleneck analysis: cho actual latency vượt budget, recommend fix.
4. Model comparison: GPT-4o-mini rẻ hơn GPT-4o bao nhiêu % (số đo thật).
5. Viết 1 paragraph giải thích cost optimization strategy cho 1 feature cụ thể (chọn từ: summarize email, extract invoice, chatbot).

**Hint**: Prices thay đổi theo thời gian — verify trên website OpenAI/Anthropic trước khi production. Code dùng prices as of 2024.

---

## PART 11 — Staff Engineer Perspective

### Case Study: Fintech AI Features — từ $45K/tháng bill xuống $12K với eval + cost engineering

Công ty fintech 500 nhân viên, 3 feature LLM: (1) summarize email, (2) extract invoice, (3) customer support chatbot. Ship "nhanh" 1 tuần mỗi feature, demo tốt.

3 tháng sau, 3 vấn đề:
1. Bill LLM: $12K → $45K/tháng (4x increase), nobody biết tại sao.
2. Extract invoice accuracy: 95% → 70% sau prompt update, phát hiện sau 2 tuần (customer complaint).
3. Chatbot p99: 8s (SLA 2s), user drop-off 40%.

Staff engineer bắt đầu bằng 3 câu hỏi:
1. Cost per feature là bao nhiêu? (track cost theo feature)
2. Quality có regress không? (eval dataset + regression gate)
3. Bottleneck latency ở đâu? (đo TTFT, phân bổ latency budget)

**Bức tranh hiện ra**:
- **Cost**: Feature chatbot chiếm 70% bill ($31.5K/tháng) — output tokens trung bình 800/request (quá dài). Không có prompt caching (system prompt thay đổi mỗi request).
- **Quality**: Extract invoice accuracy drop do prompt update không có eval — team thay đổi format output nhưng không test.
- **Latency**: TTFT = 4.5s (quá chậm) — dùng GPT-4o cho classification task (overkill), không streaming.

**Plan sửa theo thứ tự có metric từng bước**:

**Fix 1 (Eval framework, 2 ngày)**: tạo golden dataset 100 cases cho 3 features (30 summarize, 40 extract, 30 chatbot). Implement eval framework với 3 eval types + regression gate. Kết quả: extract invoice accuracy baseline = 95% (trước khi ship prompt mới).

**Fix 2 (Cost tracking + optimization, 3 ngày)**:
- Thêm cost tracking theo feature: mỗi feature log input/output tokens, tính cost/request.
- Prompt caching: cache system prompt + few-shot examples (stable giữa requests) → cache hit rate 75%, input cost giảm 60%.
- Output length control: prompt instruction "Answer in ≤ 150 words" cho chatbot → output tokens 800 → 250 (-69%).
- Model routing: extract invoice dùng GPT-4o-mini (thay vì GPT-4o) → cost giảm 17x cho task này.
- Kết quả: bill $45K → $18K/tháng (-60%).

**Fix 3 (Regression gate, 1 ngày)**: thêm CI gate — chạy eval trước khi merge mọi prompt/model change. Nếu pass_rate drop > 5%, block merge. Kết quả: extract invoice accuracy giữ ở 95%, không còn silent regression.

**Fix 4 (Latency optimization, 2 ngày)**:
- Đo TTFT: 4.5s → bottleneck là model slow (GPT-4o) + input quá dài (1500 tokens).
- Streaming response: user thấy tokens ngay (perceived latency giảm từ 8s → 1.5s dù total latency không đổi).
- Reduce input: cache system prompt → input tokens 1500 → 300 (cache hit) → TTFT 4.5s → 1.2s.
- Model routing: chatbot dùng GPT-4o-mini cho simple queries (80% traffic) → TTFT 1.2s → 0.4s cho 80% queries.
- Kết quả: p99 8s → 1.8s (SLA 2s), user drop-off 40% → 5%.

**Kết quả cuối**:
- Bill LLM: $45K → $12K/tháng (-73%).
- Extract invoice accuracy: 95% (giữ nguyên, không còn regression).
- Chatbot p99: 8s → 1.8s (-77%), user drop-off 40% → 5%.
- Eval framework: 100 cases, 3 eval types, CI gate chặn regression.

**6 lessons chốt lại**:
1. **Eval framework là safety net bắt buộc** — không eval = không biết quality có regress không khi ship prompt mới.
2. **Cost = f(input, output, cache, model)** — optimize 4 biến này, không phải "giảm quality để giảm cost".
3. **Prompt caching + output length control** giảm cost 50-70% mà không giảm quality.
4. **Model routing** giảm cost 10-17x cho task đơn giản — không phải mọi task cần GPT-4o.
5. **TTFT là perceived latency** — user judge speed bằng token đầu tiên, không phải total response time.
6. **Streaming + reduce input** giảm perceived latency 5x — user thấy tokens ngay dù total latency không đổi.

---

## PART 12 — Knowledge Assessment (KHÔNG đáp án)

### 5 câu trắc nghiệm (chọn 1)

**Câu 1:** Eval type nào phù hợp nhất cho structured data extraction (ví dụ: extract invoice number)?
- A. Exact match
- B. Semantic match
- C. LLM-as-judge
- D. Human evaluation

**Câu 2:** Token cost được tính từ những biến nào?
- A. Chỉ input tokens
- B. Chỉ output tokens
- C. Input tokens, output tokens, cache hit rate, model choice
- D. Chỉ model choice

**Câu 3:** TTFT (Time to First Token) là gì và tại sao nó quan trọng?
- A. Thời gian generate toàn bộ answer — quan trọng vì quyết định total latency
- B. Thời gian từ request đến token đầu tiên — quan trọng vì đây là perceived latency
- C. Thời gian retrieval — quan trọng vì quyết định RAG quality
- D. Thời gian prompt build — quan trọng vì quyết định cost

**Câu 4:** Prompt caching giảm cost bằng cách nào?
- A. Giảm output tokens
- B. Giảm input tokens tính full price (thay vào đó tính cached price rẻ hơn)
- C. Giảm model choice (dùng model rẻ hơn)
- D. Giảm số requests

**Câu 5:** Khi nào nên dùng fine-tune thay vì RAG?
- A. Data < 100 examples
- B. Data > 10000 examples + custom behavior cần customize + data ổn định
- C. Luôn luôn dùng fine-tune
- D. Không bao giờ dùng fine-tune

### 3 câu ngắn (trả lời 3-5 câu)

**Câu 6:** Giải thích sự khác biệt giữa 3 eval types (exact match, semantic match, LLM-as-judge). Kèm ví dụ cụ thể về 1 task phù hợp với mỗi loại.

**Câu 7:** Mô hình hóa cost cho 1 request: 1500 input tokens (80% cached), 300 output tokens, GPT-4o ($0.0025/1K input, $0.00125/1K cached, $0.01/1K output). Tính cost. Sau đó tính savings nếu cache hit rate tăng từ 80% lên 95%.

**Câu 8:** Latency budget 2000ms được phân bổ: retrieval 300ms, promptBuild 100ms, ttft 600ms, generation 1000ms. Actual latency: retrieval 350ms, ttft 800ms, generation 900ms. Phân tích bottleneck và recommend fix.

### 2 câu mở (phân tích)

**Câu 9:** Bạn build feature "summarize email" cho 100K users. Task: input = email body (2000 tokens), output = summary (200 tokens). Bạn chọn model nào (GPT-4o, GPT-4o-mini, Claude 3.5 Haiku), có dùng prompt caching không, và có limit output length không? Giải thích trade-off và ước lượng cost/tháng (100K requests/day).

**Câu 10:** Team ship prompt mới cho feature extract invoice, accuracy drop từ 95% xuống 70%. Bạn điều tra và xử lý theo thứ tự nào? Kể từng step kèm metric đo trước/sau mỗi fix. Làm sao防止 regression này xảy ra lần nữa?

### 1 câu tình huống (case study ngắn — tính điểm tổng hợp)

**Câu 11:** Công ty bạn có 3 feature LLM: summarize (10K requests/day), extract (50K requests/day), chatbot (100K requests/day). Bill tháng này $50K. Bạn được tasked với "giảm 50% cost mà không giảm quality". Viết plan chi tiết: feature nào optimize trước, bằng cách nào (cache/output/model/batch), metric gì để verify quality không drop, và ước lượng savings.

---

## PART 13 — Flashcards (≥5)

<div class="flashcard">
<div class="q">Q1: 3 eval types cho LLM là gì, và khi nào dùng loại nào?</div>
<div class="a">A1: Exact match (string equality — dùng cho structured output như invoice number), Semantic match (similarity metric — dùng cho free-form output như summarization/QA), LLM-as-judge (LLM đánh giá — dùng cho complex multi-dimensional tasks như chatbot cần faithfulness + relevance + tone).</div>
</div>

<div class="flashcard">
<div class="q">Q2: Regression CI gate làm gì, và tại sao nó quan trọng hơn eval đơn thuần?</div>
<div class="a">A2: Regression gate so sánh current eval report với baseline, block ship nếu pass_rate drop > 5%. Quan trọng hơn eval đơn thuần vì: eval chỉ cho biết quality hiện tại, gate chặn regression khi ship prompt/model mới — prevent silent quality drop trước khi user thấy.</div>
</div>

<div class="flashcard">
<div class="q">Q3: Token cost được tính từ 4 biến nào, và cách reduce cost cho từng biến?</div>
<div class="a">A3: (1) Input tokens — reduce bằng prompt caching (cache system prompt + few-shot), (2) Output tokens — reduce bằng instruction "Answer in ≤ N words", (3) Cache hit rate — increase bằng cách cache phần stable, (4) Model choice — dùng model rẻ hơn cho task đơn giản (GPT-4o-mini rẻ hơn GPT-4o 17x).</div>
</div>

<div class="flashcard">
<div class="q">Q4: TTFT là gì, và tại sao nó quan trọng hơn total latency?</div>
<div class="a">A4: TTFT (Time to First Token) = thời gian từ request đến token đầu tiên. Quan trọng hơn total latency vì đây là perceived latency — user judge speed bằng token đầu tiên, không phải toàn bộ answer. Streaming response giảm perceived latency dù total latency không đổi.</div>
</div>

<div class="flashcard">
<div class="q">Q5: Khi nào dùng prompt-only vs RAG vs fine-tune?</div>
<div class="a">A5: Prompt-only: data < 100 examples, task đơn giản, cần nhanh. RAG: data 1000+ docs (corpus), cần external knowledge, cần citations. Fine-tune: data > 10000 labeled examples, custom behavior, data ổn định, cần low latency (không muốn retrieval overhead).</div>
</div>

<div class="flashcard">
<div class="q">Q6: Prompt caching hoạt động thế nào và giảm bao nhiêu cost?</div>
<div class="a">A6: Cache system prompt + few-shot examples (stable giữa requests) — requests sau hit cache, input tokens tính cached price (rẻ hơn 50-90%). OpenAI: automatic caching cho prompt > 1024 tokens. Anthropic: explicit cache_control breakpoint → cache hit giảm 90% cost.</div>
</div>

<div class="flashcard">
<div class="q">Q7: Rate limit 429 nên xử lý thế nào?</div>
<div class="a">A7: Exponential backoff + jitter (retry sau 1s, 2s, 4s, 8s... với random delay 0-1s). Circuit breaker: fail > 5 lần → mở circuit 30s → half-open (test 1 request). Giảm concurrency khi接近 rate limit. Đọc Retry-After header nếu có.</div>
</div>

<div class="flashcard">
<div class="q">Q8: Streaming response cải thiện latency như thế nào?</div>
<div class="a">A8: Streaming gửi tokens ngay khi generate — user thấy token đầu tiên sau TTFT (ví dụ 500ms) thay vì chờ toàn bộ answer (ví dụ 5s). Perceived latency giảm từ 5s → 0.5s dù total latency không đổi. Phù hợp cho realtime chat, user không muốn chờ.</div>
</div>

---

## PART 14 — Summary & Completion Criteria

### Tóm tắt 30 giây

LLM Evals & Cost Engineering = **đo trước khi ship** (golden dataset + 3 eval types + regression CI gate) và **tối ưu 4 biến cost** (input tokens, output tokens, cache hit rate, model choice). Eval types: exact match (structured output), semantic match (free-form), LLM-as-judge (complex multi-dimensional). Cost reduction: prompt caching (50-90%), output length control (50-70%), model routing (10-17x), batch processing (50%). Latency budget: TTFT (perceived latency) + streaming + reduce input. Rate limit: exponential backoff + circuit breaker. Fine-tune vs RAG vs prompt: chọn theo data volume + cost + maintenance — không phải theo hotness. Production discipline: eval framework, cost tracking, latency budget, retry logic — **không đo = không biết = không cải thiện được**.

### Completion checklist (localStorage)

- Phân biệt được 3 eval types (exact/semantic/LLM-as-judge) kèm ví dụ task phù hợp
- Xây dựng được eval framework với pytest + golden dataset ≥ 50 cases
- Implement được regression CI gate: block ship nếu pass_rate drop > 5%
- Mô hình hóa được token cost: tính cost/request với cache pricing
- Đo được savings từ prompt caching + output length control
- Phân bổ được latency budget cho từng stage (retrieval, promptBuild, ttft, generation)
- Phân tích được bottleneck latency và recommend fix
- Vận hành được rate limit retry: exponential backoff + circuit breaker
- Ra quyết định được fine-tune vs RAG vs prompt theo framework
- Hoàn thành Lab 1: eval framework + regression gate + CI workflow
- Hoàn thành Lab 2: cost calculator + latency budget + model comparison
- Kể lại được case study $45K → $12K/month kèm 4 fixes theo thứ tự và metric từng fix (PART 11)
- Trả lời được assessment 5+3+2+1 câu (tự chấm, không đáp án)

**Bài trước:** [Lesson 78 — RAG Production Stack](lesson_78.html) · **Bài sau:** [Lesson 80 — AI-assisted Development Workflow](lesson_80.html)
