# Real-LLM runs — status 2026-12-15

**Not done.** Every "real" run in this repository uses DSH's `@deepseek-ai/dsh-llm-mock-server` scripted completion (`real_llm=false`, cost $0). The harness, permissions, plugin loading, approval path and artifact retention are real; the model is not.

## Why it is blocked

- No `DEEPSEEK_API_KEY` was present in the launch environment.
- Reading the operator's live `~/.dsh` credentials or spending account budget was out of scope.
- The current runner always points the headless profile at the loopback mock server; it has no budget-gated real-provider switch yet.

## What a real run needs

1. An approved model endpoint and key (environment variable only; never commit it).
2. A runner mode that removes the mock-server base URL / provider override, uses the real DSH provider, and enforces a hard budget cap (max steps, tokens, USD, wall-clock).
3. A held-out task subset; record model id, temperature, seed, run count, and per-run cost.
4. Re-run the scorer unchanged; keep `real_llm=true` and retain raw native transcripts.

Until then, report this repo as: **harness reliability evidence (scripted model), not an LLM ability ranking.**
