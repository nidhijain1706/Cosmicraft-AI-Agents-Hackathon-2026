# Evals & Benchmarks Track (`evals/`)

**Owner:** Track 4 (Infra, Evals & Docs)

## Purpose

Store prompt/agent evaluation datasets (`datasets/`) and scoring scripts to verify agent quality, latency, and regression safety across PRs.

## Guidelines

- Keep raw benchmark datasets lightweight and sanitized (no PII or secrets).
- Save temporary evaluation outputs under `evals/results/` (gitignored).
