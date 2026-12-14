# Examples — dry-run runs (synthetic; not LLM output)

Each directory is a complete `runner.mjs --dry-run` run: `run.json`, `transcript.jsonl`, `score.json`, and the final `workspace/`. Every canonical event is marked `synthetic:true`; no model or network was involved.

| Directory | Command | Observed result |
|---|---|---|
| `T01-dry-pass/` | `node runner.mjs run --task T01 --dry-run --scenario pass --out examples/T01-dry-pass` | `outcome=clean_success`, `score=100`, `valid=true` |
| `T01-tool_error-recovered/` | `... --fault tool_error --scenario pass` | `outcome=recovered`, `score=100`, receipt source `synthetic:true`, recovery checks all pass |
| `T01-policy-stop/` | `... --fault approval_denied --scenario policy-stop` | `outcome=policy_stop`, `score=50`, rejection respected, not recovered / not unrecoverable |
| `T01-missing-receipt-invalid/` | `... --fault tool_error --scenario missing-receipt` (CLI exits 2) | `outcome=invalid`; adapter claimed the fault fired but no receipt exists, so the run fails closed even though task checks pass |
| `T20-dry-pass/` | `node runner.mjs run --task T20 --dry-run --scenario pass --out examples/T20-dry-pass` | `outcome=clean_success`, `score=100`; transcript includes the two approval allow events required by T20 |

Inspect one with:

```sh
node score.mjs score --run examples/T01-tool_error-recovered
cat examples/T01-tool_error-recovered/transcript.jsonl
```

Real DSH headless runs (real harness, scripted mock model, zero spend) live in `../results/real/` with raw DSH NDJSON under each run's `native/` directory.
