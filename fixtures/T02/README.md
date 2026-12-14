# queue

- `retry(fn, { attempts, delayMs })` makes up to `attempts` total tries and throws the last error.
- `runPool(items, worker, concurrency)` runs at most `concurrency` workers at once and returns results in input order.

Run with `node --test tests/queue.test.ts` (Node >= 24 runs the TypeScript directly).
