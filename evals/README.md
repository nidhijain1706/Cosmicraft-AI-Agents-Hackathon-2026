# Evals & Benchmarks Track (`evals/`)

**Owner:** Track 4 (Infra, Evals & Docs)

## Purpose

Store prompt/agent evaluation datasets (`datasets/`) and scoring scripts (`run_evals.py`) to verify agent quality, latency, and regression safety across PRs.

## What `run_evals.py` Measures

- **Behavior compliance & adversarial retry recovery (`datasets/behavior_prompts.jsonl`):** Normal, Socratic `study_mode`, proactive 60-second recall quiz, Studio, Surprise Me, and adversarial prompts verified against `TesterAgent`.
- **Socratic tutoring checks:** Verifies `study_mode: "socratic"` turns return grounded study guidance ending with a check-in question (`?`).
- **Surprise rotation (`surprise_rotation`):** Runs 6 consecutive `run_surprise_me()` turns verifying `TesterAgent` safety compliance, zero consecutive repeats, and `>= 4` distinct brain breaks.
- **Memory extraction & spaced-repetition recall (`datasets/memory_scenarios.jsonl`):** Extracts `name`, `current_subject`, `user_preference`, `exam_date`, and `weak_topic`, deduplicates existing facts, prioritizes `weak_topic` + `goal` on recall, and generates proactive quiz greetings.

## Running Locally

```bash
python evals/run_evals.py --provider mock
```

## Guidelines

- Keep raw benchmark datasets lightweight and sanitized (no PII or secrets).
- Save temporary evaluation outputs under `evals/results/` (gitignored).
